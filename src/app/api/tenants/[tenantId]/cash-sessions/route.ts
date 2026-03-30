import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CreateCashSessionBody = {
  openingBalanceCents?: number;
  notes?: string | null;
};

type CashSessionRow = RowDataPacket & {
  id: number;
  status: "open" | "closed";
  opening_balance_cents: number;
  closing_balance_cents: number | null;
  opened_at: Date;
  closed_at: Date | null;
  created_at: Date;
};

function parseStatusFilter(value: string | null) {
  if (!value) return null;
  if (value === "open" || value === "closed") return value;
  return null;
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
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const statusRaw = url.searchParams.get("status");
  const statusFilter = parseStatusFilter(statusRaw);

  let limit = Number(limitRaw ?? "20");
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;

  let offset = Number(offsetRaw ?? "0");
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const params: Array<string | number | Date | null> = [tenantId];
    let where = "cs.tenant_id = ?";
    if (statusFilter) {
      where += " AND cs.status = ?";
      params.push(statusFilter);
    }

    const [rows] = await conn.query<CashSessionRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS
          cs.id, cs.status, cs.opening_balance_cents, cs.closing_balance_cents,
          cs.opened_at, cs.closed_at, cs.created_at
        FROM cash_sessions cs
        WHERE ${where}
        ORDER BY cs.id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    return {
      ok: true as const,
      sessions: rows.map((r) => ({
        id: Number(r.id),
        status: r.status,
        openingBalanceCents: Number(r.opening_balance_cents),
        closingBalanceCents: r.closing_balance_cents === null ? null : Number(r.closing_balance_cents),
        openedAt: r.opened_at,
        closedAt: r.closed_at,
        createdAt: r.created_at,
      })),
      pagination: { total, limit, offset },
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

  return jsonOk({ sessions: result.sessions, pagination: result.pagination });
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as CreateCashSessionBody;
  const openingBalanceCentsRaw = body.openingBalanceCents ?? 0;
  const notes = body.notes !== undefined ? (body.notes?.trim() || null) : null;

  if (
    typeof openingBalanceCentsRaw !== "number" ||
    !Number.isFinite(openingBalanceCentsRaw) ||
    openingBalanceCentsRaw < 0
  ) {
    return jsonError(400, "openingBalanceCents inválido.");
  }
  if (notes && notes.length > 255) return jsonError(400, "notes muito longo.");

  const openingBalanceCents = Math.trunc(openingBalanceCentsRaw);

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

    const [openRows] = await conn.query<Array<RowDataPacket & { id: number }>>(
      "SELECT id FROM cash_sessions WHERE tenant_id = ? AND status = 'open' LIMIT 1 FOR UPDATE",
      [tenantId],
    );
    if (openRows[0]) return { ok: false as const, error: "Já existe caixa aberto." };

    const [res] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO cash_sessions (tenant_id, status, opening_balance_cents, notes, opened_by_user_id, opened_at)
        VALUES (?, 'open', ?, ?, ?, NOW(3))
      `,
      [tenantId, openingBalanceCents, notes, user.id],
    );

    return { ok: true as const, id: Number(res.insertId) };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ session: { id: result.id } }, 201);
}

