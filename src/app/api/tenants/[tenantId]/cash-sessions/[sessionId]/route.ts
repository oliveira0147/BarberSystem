import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import type { SqlConnection } from "@/lib/sql";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CashSessionRow = RowDataPacket & {
  id: number;
  status: "open" | "closed";
  opening_balance_cents: number;
  closing_balance_cents: number | null;
  notes: string | null;
  opened_at: Date;
  closed_at: Date | null;
  opened_by_user_id: number | null;
  closed_by_user_id: number | null;
};

type MovementAggRow = RowDataPacket & {
  direction: "in" | "out";
  s: number | null;
};

type PatchCashSessionBody = {
  status?: "closed";
  closingBalanceCents?: number | null;
  notes?: string | null;
};

async function getMovementsTotals(
  conn: SqlConnection,
  tenantId: number,
  sessionId: number,
) {
  const [rows] = await conn.query<MovementAggRow[]>(
    `
      SELECT direction, SUM(amount_cents) AS s
      FROM cash_session_movements
      WHERE tenant_id = ? AND session_id = ?
      GROUP BY direction
    `,
    [tenantId, sessionId],
  );

  let totalInCents = 0;
  let totalOutCents = 0;
  for (const r of rows) {
    if (r.direction === "in") totalInCents = Number(r.s ?? 0);
    if (r.direction === "out") totalOutCents = Number(r.s ?? 0);
  }
  return { totalInCents, totalOutCents };
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; sessionId: string }> },
) {
  const { tenantId: tenantIdRaw, sessionId: sessionIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const sessionId = Number(sessionIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(sessionId)) return jsonError(400, "sessionId inválido.");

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
        SELECT
          id, status, opening_balance_cents, closing_balance_cents, notes,
          opened_at, closed_at, opened_by_user_id, closed_by_user_id
        FROM cash_sessions
        WHERE id = ? AND tenant_id = ?
        LIMIT 1
      `,
      [sessionId, tenantId],
    );
    if (!s) return { ok: false as const, error: "Caixa não encontrado." };

    const totals = await getMovementsTotals(conn, tenantId, sessionId);
    const opening = Number(s.opening_balance_cents);
    const currentBalanceCents = opening + totals.totalInCents - totals.totalOutCents;

    return {
      ok: true as const,
      session: {
        id: Number(s.id),
        status: s.status,
        openingBalanceCents: opening,
        closingBalanceCents: s.closing_balance_cents === null ? null : Number(s.closing_balance_cents),
        notes: s.notes,
        openedAt: s.opened_at,
        closedAt: s.closed_at,
        openedByUserId: s.opened_by_user_id,
        closedByUserId: s.closed_by_user_id,
        totals: {
          movementsInCents: totals.totalInCents,
          movementsOutCents: totals.totalOutCents,
          currentBalanceCents,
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
          : result.error === "Caixa não encontrado."
            ? 404
            : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ session: result.session });
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; sessionId: string }> },
) {
  const { tenantId: tenantIdRaw, sessionId: sessionIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const sessionId = Number(sessionIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(sessionId)) return jsonError(400, "sessionId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchCashSessionBody;
  if (body.status !== "closed") return jsonError(400, "status inválido.");
  const closingBalanceCentsRaw = body.closingBalanceCents;
  const notes = body.notes !== undefined ? (body.notes?.trim() || null) : undefined;

  if (
    closingBalanceCentsRaw !== undefined &&
    closingBalanceCentsRaw !== null &&
    (typeof closingBalanceCentsRaw !== "number" ||
      !Number.isFinite(closingBalanceCentsRaw) ||
      closingBalanceCentsRaw < 0)
  ) {
    return jsonError(400, "closingBalanceCents inválido.");
  }
  if (notes !== undefined && notes && notes.length > 255) return jsonError(400, "notes muito longo.");

  const closingBalanceCents =
    closingBalanceCentsRaw === undefined
      ? undefined
      : closingBalanceCentsRaw === null
        ? null
        : Math.trunc(closingBalanceCentsRaw);

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    await conn.query("SELECT id FROM tenants WHERE id = ? FOR UPDATE", [tenantId]);

    const s = await queryOne<CashSessionRow>(
      conn,
      "SELECT id, status, opening_balance_cents FROM cash_sessions WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [sessionId, tenantId],
    );
    if (!s) return { ok: false as const, error: "Caixa não encontrado." };
    if (s.status !== "open") return { ok: false as const, error: "Caixa já fechado." };

    const totals = await getMovementsTotals(conn, tenantId, sessionId);
    const currentBalanceCents =
      Number(s.opening_balance_cents) + totals.totalInCents - totals.totalOutCents;

    const finalClosing =
      closingBalanceCents === undefined ? currentBalanceCents : closingBalanceCents;

    const params: Array<string | number | Date | null> = [
      finalClosing,
      user.id,
      sessionId,
      tenantId,
    ];

    if (notes !== undefined) {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE cash_sessions
          SET
            status = 'closed',
            closing_balance_cents = ?,
            closed_by_user_id = ?,
            closed_at = NOW(3),
            notes = ?
          WHERE id = ? AND tenant_id = ?
        `,
        [finalClosing, user.id, notes, sessionId, tenantId],
      );
    } else {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE cash_sessions
          SET
            status = 'closed',
            closing_balance_cents = ?,
            closed_by_user_id = ?,
            closed_at = NOW(3)
          WHERE id = ? AND tenant_id = ?
        `,
        params,
      );
    }

    return { ok: true as const, closingBalanceCents: finalClosing };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Caixa não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ session: { id: sessionId, closingBalanceCents: result.closingBalanceCents } });
}
