import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type TimeOffRow = RowDataPacket & {
  id: number;
  start_at: Date;
  end_at: Date;
  reason: string | null;
  created_at: Date;
};

type CreateTimeOffBody = {
  startAt?: string;
  endAt?: string;
  reason?: string | null;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const barberId = Number(barberIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const url = new URL(req.url);
  const fromRaw = url.searchParams.get("from");
  const toRaw = url.searchParams.get("to");
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");

  let limit = Number(limitRaw ?? "50");
  if (!Number.isFinite(limit) || limit < 1 || limit > 200) limit = 50;
  let offset = Number(offsetRaw ?? "0");
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const from = fromRaw ? new Date(fromRaw) : null;
  const to = toRaw ? new Date(toRaw) : null;
  if (from && Number.isNaN(from.getTime())) return jsonError(400, "from inválido.");
  if (to && Number.isNaN(to.getTime())) return jsonError(400, "to inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      if (myBarberId !== barberId) return { ok: false as const, error: "Sem permissão." };
    }

    const barber = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM barbers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [barberId, tenantId],
    );
    if (!barber) return { ok: false as const, error: "Barbeiro não encontrado." };

    const params: unknown[] = [tenantId, barberId];
    let where = "tenant_id = ? AND barber_id = ?";
    if (from) {
      where += " AND end_at > ?";
      params.push(from);
    }
    if (to) {
      where += " AND start_at < ?";
      params.push(to);
    }

    const rows = await queryMany<TimeOffRow>(
      conn,
      `
        SELECT id, start_at, end_at, reason, created_at
        FROM barber_time_off
        WHERE ${where}
        ORDER BY start_at ASC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const items = rows.map((r) => ({
      id: r.id,
      startAt: r.start_at,
      endAt: r.end_at,
      reason: r.reason,
      createdAt: r.created_at,
    }));

    return { ok: true as const, items, pagination: { limit, offset } };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão." || result.error === "Barbeiro não vinculado."
          ? 403
          : 404;
    return jsonError(status, result.error);
  }

  return jsonOk({ timeOff: result.items, pagination: result.pagination });
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const barberId = Number(barberIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as CreateTimeOffBody;
  const startAtStr = body.startAt;
  const endAtStr = body.endAt;
  const reason = body.reason !== undefined ? (body.reason?.trim() || null) : null;

  if (!startAtStr) return jsonError(400, "startAt é obrigatório.");
  if (!endAtStr) return jsonError(400, "endAt é obrigatório.");

  const startAt = new Date(startAtStr);
  const endAt = new Date(endAtStr);
  if (Number.isNaN(startAt.getTime())) return jsonError(400, "startAt inválido.");
  if (Number.isNaN(endAt.getTime())) return jsonError(400, "endAt inválido.");
  if (endAt <= startAt) return jsonError(400, "Período inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      if (myBarberId !== barberId) return { ok: false as const, error: "Sem permissão." };
    }

    const barber = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM barbers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [barberId, tenantId],
    );
    if (!barber) return { ok: false as const, error: "Barbeiro não encontrado." };

    const offOverlap = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM barber_time_off
        WHERE tenant_id = ?
          AND barber_id = ?
          AND end_at > ?
          AND start_at < ?
      `,
      [tenantId, barberId, startAt, endAt],
    );
    if ((offOverlap?.cnt ?? 0) > 0) {
      return { ok: false as const, error: "Conflito com outra ausência." };
    }

    const apptOverlap = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM appointments
        WHERE tenant_id = ?
          AND barber_id = ?
          AND status <> 'canceled'
          AND start_at < ?
          AND end_at > ?
      `,
      [tenantId, barberId, endAt, startAt],
    );
    if ((apptOverlap?.cnt ?? 0) > 0) {
      return { ok: false as const, error: "Existem agendamentos nesse período." };
    }

    const [res] = await conn.execute<ResultSetHeader>(
      "INSERT INTO barber_time_off (tenant_id, barber_id, start_at, end_at, reason) VALUES (?, ?, ?, ?, ?)",
      [tenantId, barberId, startAt, endAt, reason],
    );

    return { ok: true as const, id: Number(res.insertId) };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão." || result.error === "Barbeiro não vinculado."
          ? 403
          : result.error === "Barbeiro não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ timeOff: { id: result.id } }, 201);
}
