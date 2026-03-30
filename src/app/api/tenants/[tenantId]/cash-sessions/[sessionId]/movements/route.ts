import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type MovementMethod = "cash" | "pix" | "card" | "other";
type MovementDirection = "in" | "out";

type CreateMovementBody = {
  direction?: MovementDirection;
  method?: MovementMethod;
  description?: string;
  amountCents?: number;
  occurredAt?: string;
};

type MovementRow = RowDataPacket & {
  id: number;
  direction: MovementDirection;
  method: MovementMethod;
  description: string;
  amount_cents: number;
  occurred_at: Date;
  created_at: Date;
};

type SessionRow = RowDataPacket & { id: number; status: "open" | "closed" };

function parseDateTime(value: string): Date | null {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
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

  const url = new URL(req.url);
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");

  let limit = Number(limitRaw ?? "50");
  if (!Number.isFinite(limit) || limit < 1 || limit > 200) limit = 50;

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

    const session = await queryOne<SessionRow>(
      conn,
      "SELECT id, status FROM cash_sessions WHERE id = ? AND tenant_id = ? LIMIT 1",
      [sessionId, tenantId],
    );
    if (!session) return { ok: false as const, error: "Caixa não encontrado." };

    const [rows] = await conn.query<MovementRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS
          id, direction, method, description, amount_cents, occurred_at, created_at
        FROM cash_session_movements
        WHERE tenant_id = ? AND session_id = ?
        ORDER BY occurred_at DESC, id DESC
        LIMIT ? OFFSET ?
      `,
      [tenantId, sessionId, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    return {
      ok: true as const,
      movements: rows.map((r) => ({
        id: Number(r.id),
        direction: r.direction,
        method: r.method,
        description: String(r.description),
        amountCents: Number(r.amount_cents),
        occurredAt: r.occurred_at,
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
          : result.error === "Caixa não encontrado."
            ? 404
            : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ movements: result.movements, pagination: result.pagination });
}

export async function POST(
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

  const body = (await req.json().catch(() => ({}))) as CreateMovementBody;
  const direction = body.direction;
  const method = body.method ?? "cash";
  const description = body.description?.trim();
  const amountCentsRaw = body.amountCents;
  const occurredAt =
    body.occurredAt !== undefined ? (body.occurredAt.trim() ? parseDateTime(body.occurredAt.trim()) : null) : new Date();

  if (direction !== "in" && direction !== "out") return jsonError(400, "direction inválido.");
  if (method !== "cash" && method !== "pix" && method !== "card" && method !== "other") {
    return jsonError(400, "method inválido.");
  }
  if (!description) return jsonError(400, "description é obrigatório.");
  if (description.length > 255) return jsonError(400, "description muito longo.");
  if (
    typeof amountCentsRaw !== "number" ||
    !Number.isFinite(amountCentsRaw) ||
    amountCentsRaw <= 0
  ) {
    return jsonError(400, "amountCents inválido.");
  }
  if (!occurredAt) return jsonError(400, "occurredAt inválido.");

  const amountCents = Math.trunc(amountCentsRaw);

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const session = await queryOne<SessionRow>(
      conn,
      "SELECT id, status FROM cash_sessions WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [sessionId, tenantId],
    );
    if (!session) return { ok: false as const, error: "Caixa não encontrado." };
    if (session.status !== "open") return { ok: false as const, error: "Caixa está fechado." };

    const [res] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO cash_session_movements
          (tenant_id, session_id, direction, method, description, amount_cents, occurred_at, created_by_user_id)
        VALUES
          (?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [tenantId, sessionId, direction, method, description, amountCents, occurredAt, user.id],
    );

    return { ok: true as const, id: Number(res.insertId) };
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

  return jsonOk({ movement: { id: result.id } }, 201);
}

