import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { ensureTenantSubscriptionAllowed } from "@/lib/billing";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CountRow = RowDataPacket & { c: number };
type SumRow = RowDataPacket & { s: number | null };
type CriticalRow = RowDataPacket & {
  id: number;
  name: string;
  sku: string | null;
  stock_qty: number;
  stock_min_qty: number | null;
};
type MovementRow = RowDataPacket & {
  id: number;
  product_id: number;
  product_name: string;
  sku: string | null;
  action: "in" | "out" | "set";
  reason: string | null;
  qty_delta: number;
  previous_stock_qty: number;
  resulting_stock_qty: number;
  occurred_at: Date;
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

    const activeProductsRow = await queryOne<CountRow>(
      conn,
      "SELECT COUNT(*) AS c FROM products WHERE tenant_id = ? AND active = 1",
      [tenantId],
    );
    const inactiveProductsRow = await queryOne<CountRow>(
      conn,
      "SELECT COUNT(*) AS c FROM products WHERE tenant_id = ? AND active = 0",
      [tenantId],
    );
    const belowMinRow = await queryOne<CountRow>(
      conn,
      `
        SELECT COUNT(*) AS c
        FROM products
        WHERE tenant_id = ?
          AND active = 1
          AND stock_min_qty IS NOT NULL
          AND stock_qty <= stock_min_qty
      `,
      [tenantId],
    );
    const inventoryValueRow = await queryOne<SumRow>(
      conn,
      `
        SELECT SUM(price_cents * stock_qty) AS s
        FROM products
        WHERE tenant_id = ? AND active = 1
      `,
      [tenantId],
    );

    const [criticalRows] = await conn.query<CriticalRow[]>(
      `
        SELECT id, name, sku, stock_qty, stock_min_qty
        FROM products
        WHERE tenant_id = ?
          AND active = 1
          AND stock_min_qty IS NOT NULL
          AND stock_qty <= stock_min_qty
        ORDER BY (stock_min_qty - stock_qty) DESC, id ASC
        LIMIT 10
      `,
      [tenantId],
    );

    const [movementRows] = await conn.query<MovementRow[]>(
      `
        SELECT
          m.id, m.product_id, p.name AS product_name, p.sku,
          m.action, m.reason, m.qty_delta, m.previous_stock_qty, m.resulting_stock_qty,
          m.occurred_at
        FROM stock_movements m
        INNER JOIN products p ON p.id = m.product_id AND p.tenant_id = m.tenant_id
        WHERE m.tenant_id = ?
        ORDER BY m.occurred_at DESC, m.id DESC
        LIMIT 10
      `,
      [tenantId],
    );

    return {
      ok: true as const,
      overview: {
        totals: {
          productsActive: Number(activeProductsRow?.c ?? 0),
          productsInactive: Number(inactiveProductsRow?.c ?? 0),
          alertsBelowMin: Number(belowMinRow?.c ?? 0),
          inventoryValueCents: Number(inventoryValueRow?.s ?? 0),
        },
        topCritical: criticalRows.map((r) => {
          const min = r.stock_min_qty === null ? null : Number(r.stock_min_qty);
          const qty = Number(r.stock_qty);
          return {
            productId: Number(r.id),
            name: String(r.name),
            sku: r.sku,
            stockQty: qty,
            stockMinQty: min,
            missingQty: min === null ? null : Math.max(0, min - qty),
          };
        }),
        lastMovements: movementRows.map((m) => ({
          id: Number(m.id),
          productId: Number(m.product_id),
          productName: String(m.product_name),
          sku: m.sku,
          action: m.action,
          reason: m.reason,
          qtyDelta: Number(m.qty_delta),
          previousStockQty: Number(m.previous_stock_qty),
          resultingStockQty: Number(m.resulting_stock_qty),
          occurredAt: m.occurred_at,
        })),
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
