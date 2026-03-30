import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type SumCountRow = RowDataPacket & { c: number; s: number | null };
type DayAggRow = RowDataPacket & { d: string; c: number; s: number | null };
type ByCategoryRow = RowDataPacket & {
  category_id: number | null;
  category_name: string | null;
  c: number;
  s: number | null;
};

function parseDateTime(value: string): Date | null {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
}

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
  const startRaw = url.searchParams.get("start");
  const endRaw = url.searchParams.get("end");

  const endParsed = endRaw ? parseDateTime(endRaw) : new Date();
  if (!endParsed) return jsonError(400, "end inválido.");
  const end = endParsed;

  const startParsed = startRaw
    ? parseDateTime(startRaw)
    : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  if (!startParsed) return jsonError(400, "start inválido.");
  const start = startParsed;

  if (start.getTime() > end.getTime()) return jsonError(400, "Intervalo inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const [[ordersRow]] = await conn.query<SumCountRow[]>(
      `
        SELECT COUNT(*) AS c, SUM(total_cents) AS s
        FROM orders
        WHERE tenant_id = ?
          AND status = 'paid'
          AND created_at >= ?
          AND created_at <= ?
      `,
      [tenantId, start, end],
    );

    const [[expensesRow]] = await conn.query<SumCountRow[]>(
      `
        SELECT COUNT(*) AS c, SUM(amount_cents) AS s
        FROM expenses
        WHERE tenant_id = ?
          AND occurred_at >= ?
          AND occurred_at <= ?
      `,
      [tenantId, start, end],
    );

    const [ordersByDay] = await conn.query<DayAggRow[]>(
      `
        SELECT DATE(created_at) AS d, COUNT(*) AS c, SUM(total_cents) AS s
        FROM orders
        WHERE tenant_id = ?
          AND status = 'paid'
          AND created_at >= ?
          AND created_at <= ?
        GROUP BY DATE(created_at)
        ORDER BY d ASC
      `,
      [tenantId, start, end],
    );

    const [expensesByDay] = await conn.query<DayAggRow[]>(
      `
        SELECT DATE(occurred_at) AS d, COUNT(*) AS c, SUM(amount_cents) AS s
        FROM expenses
        WHERE tenant_id = ?
          AND occurred_at >= ?
          AND occurred_at <= ?
        GROUP BY DATE(occurred_at)
        ORDER BY d ASC
      `,
      [tenantId, start, end],
    );

    const [expensesByCategory] = await conn.query<ByCategoryRow[]>(
      `
        SELECT
          e.category_id AS category_id,
          c.name AS category_name,
          COUNT(*) AS c,
          SUM(e.amount_cents) AS s
        FROM expenses e
        LEFT JOIN expense_categories c ON c.id = e.category_id
        WHERE e.tenant_id = ?
          AND e.occurred_at >= ?
          AND e.occurred_at <= ?
        GROUP BY e.category_id, c.name
        ORDER BY s DESC
      `,
      [tenantId, start, end],
    );

    const revenueTotalCents = Number(ordersRow?.s ?? 0);
    const expensesTotalCents = Number(expensesRow?.s ?? 0);

    const byDate = new Map<
      string,
      { date: string; revenueCents: number; expensesCents: number; netCents: number }
    >();

    for (const r of ordersByDay) {
      const date = String(r.d);
      const revenueCents = Number(r.s ?? 0);
      const prev = byDate.get(date) ?? {
        date,
        revenueCents: 0,
        expensesCents: 0,
        netCents: 0,
      };
      prev.revenueCents = revenueCents;
      byDate.set(date, prev);
    }

    for (const e of expensesByDay) {
      const date = String(e.d);
      const expensesCents2 = Number(e.s ?? 0);
      const prev = byDate.get(date) ?? {
        date,
        revenueCents: 0,
        expensesCents: 0,
        netCents: 0,
      };
      prev.expensesCents = expensesCents2;
      byDate.set(date, prev);
    }

    const cashflow = Array.from(byDate.values())
      .map((x) => ({ ...x, netCents: x.revenueCents - x.expensesCents }))
      .sort((a, b) => a.date.localeCompare(b.date));

    return {
      ok: true as const,
      report: {
        range: { start, end },
        totals: {
          revenueCents: revenueTotalCents,
          revenueOrdersCount: Number(ordersRow?.c ?? 0),
          expensesCents: expensesTotalCents,
          expensesCount: Number(expensesRow?.c ?? 0),
          netCents: revenueTotalCents - expensesTotalCents,
        },
        revenueByDay: ordersByDay.map((r) => ({
          date: String(r.d),
          ordersCount: Number(r.c ?? 0),
          totalCents: Number(r.s ?? 0),
        })),
        expensesByDay: expensesByDay.map((r) => ({
          date: String(r.d),
          expensesCount: Number(r.c ?? 0),
          totalCents: Number(r.s ?? 0),
        })),
        expensesByCategory: expensesByCategory.map((r) => ({
          categoryId: r.category_id === null ? null : Number(r.category_id),
          categoryName: r.category_name === null ? null : String(r.category_name),
          expensesCount: Number(r.c ?? 0),
          totalCents: Number(r.s ?? 0),
        })),
        cashflowByDay: cashflow,
      },
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ report: result.report });
}
