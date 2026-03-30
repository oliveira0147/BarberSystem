import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CashSessionRow = RowDataPacket & {
  id: number;
  status: "open" | "closed";
  opening_balance_cents: number;
  closing_balance_cents: number | null;
  opened_at: Date;
  closed_at: Date | null;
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

    const s = await queryOne<CashSessionRow>(
      conn,
      `
        SELECT id, status, opening_balance_cents, closing_balance_cents, opened_at, closed_at
        FROM cash_sessions
        WHERE tenant_id = ? AND status = 'open'
        ORDER BY id DESC
        LIMIT 1
      `,
      [tenantId],
    );

    return {
      ok: true as const,
      session: s
        ? {
            id: Number(s.id),
            status: s.status,
            openingBalanceCents: Number(s.opening_balance_cents),
            closingBalanceCents: s.closing_balance_cents === null ? null : Number(s.closing_balance_cents),
            openedAt: s.opened_at,
            closedAt: s.closed_at,
          }
        : null,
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

  return jsonOk({ session: result.session });
}

