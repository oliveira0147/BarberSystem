import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { ensureTenantSubscriptionAllowed, getAllowedActiveBarbers } from "@/lib/billing";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CountRow = RowDataPacket & { c: number };
type SumRow = RowDataPacket & { s: number | null };

type LowStockRow = RowDataPacket & {
  id: number;
  name: string;
  stock_qty: number;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const url = new URL(req.url);
  const lowStockThresholdRaw = url.searchParams.get("lowStockThreshold");
  let lowStockThreshold = Number(lowStockThresholdRaw ?? "5");
  if (!Number.isFinite(lowStockThreshold) || lowStockThreshold < 0 || lowStockThreshold > 9999) {
    lowStockThreshold = 5;
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const sub = await ensureTenantSubscriptionAllowed(conn, tenantId);
    if (!sub.ok) return { ok: false as const, error: "Assinatura expirada." };

    const allowedActiveBarbers = await getAllowedActiveBarbers(conn, tenantId);

    const activeBarbersRow = await queryOne<CountRow>(
      conn,
      "SELECT COUNT(*) AS c FROM barbers WHERE tenant_id = ? AND active = 1",
      [tenantId],
    );

    const customersRow = await queryOne<CountRow>(
      conn,
      "SELECT COUNT(*) AS c FROM customers WHERE tenant_id = ?",
      [tenantId],
    );

    const todayAppointmentsRow = await queryOne<CountRow>(
      conn,
      `
        SELECT COUNT(*) AS c
        FROM appointments
        WHERE tenant_id = ?
          AND status IN ('scheduled','confirmed')
          AND start_at >= DATE_FORMAT(NOW(), '%Y-%m-%d 00:00:00')
          AND start_at <  DATE_FORMAT(DATE_ADD(NOW(), INTERVAL 1 DAY), '%Y-%m-%d 00:00:00')
      `,
      [tenantId],
    );

    const next7AppointmentsRow = await queryOne<CountRow>(
      conn,
      `
        SELECT COUNT(*) AS c
        FROM appointments
        WHERE tenant_id = ?
          AND status IN ('scheduled','confirmed')
          AND start_at >= NOW()
          AND start_at < DATE_ADD(NOW(), INTERVAL 7 DAY)
      `,
      [tenantId],
    );

    const openOrdersRow = await queryOne<CountRow>(
      conn,
      "SELECT COUNT(*) AS c FROM orders WHERE tenant_id = ? AND status = 'open'",
      [tenantId],
    );

    const paid30SumRow = await queryOne<SumRow>(
      conn,
      `
        SELECT SUM(total_cents) AS s
        FROM orders
        WHERE tenant_id = ?
          AND status = 'paid'
          AND created_at >= DATE_ADD(NOW(), INTERVAL -30 DAY)
      `,
      [tenantId],
    );

    const [lowStockRows] = await conn.query<LowStockRow[]>(
      `
        SELECT id, name, stock_qty
        FROM products
        WHERE tenant_id = ?
          AND active = 1
          AND stock_qty <= ?
        ORDER BY stock_qty ASC, id ASC
        LIMIT 10
      `,
      [tenantId, lowStockThreshold],
    );

    return {
      ok: true as const,
      overview: {
        barbers: {
          active: Number(activeBarbersRow?.c ?? 0),
          allowed: allowedActiveBarbers,
        },
        customers: { total: Number(customersRow?.c ?? 0) },
        appointments: {
          today: Number(todayAppointmentsRow?.c ?? 0),
          next7Days: Number(next7AppointmentsRow?.c ?? 0),
        },
        orders: {
          open: Number(openOrdersRow?.c ?? 0),
          paidLast30DaysTotalCents: Number(paid30SumRow?.s ?? 0),
        },
        inventory: {
          lowStockThreshold,
          lowStock: lowStockRows.map((r) => ({
            id: Number(r.id),
            name: String(r.name),
            stockQty: Number(r.stock_qty),
          })),
        },
      },
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Assinatura expirada."
            ? 402
            : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ overview: result.overview });
}
