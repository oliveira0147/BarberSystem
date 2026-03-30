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

type CreateServiceBody = {
  name?: string;
  durationMinutes?: number;
  priceCents?: number;
  active?: boolean;
  barberId?: number | null;
};

type ServiceRow = RowDataPacket & {
  id: number;
  barber_id: number | null;
  name: string;
  duration_minutes: number;
  price_cents: number;
  active: number;
  created_at: Date;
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
  const barberIdRaw = url.searchParams.get("barberId");
  const barberIdFilter = barberIdRaw ? Number(barberIdRaw) : null;
  if (barberIdRaw && !Number.isFinite(barberIdFilter)) {
    return jsonError(400, "barberId inválido.");
  }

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

    let where = "tenant_id = ?";
    const params: unknown[] = [tenantId];

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      where += " AND barber_id = ?";
      params.push(myBarberId);
    } else if (barberIdRaw) {
      where += " AND barber_id = ?";
      params.push(barberIdFilter);
    }

    const rows = await queryMany<ServiceRow>(
      conn,
      `
        SELECT id, barber_id, name, duration_minutes, price_cents, active, created_at
        FROM services
        WHERE ${where}
        ORDER BY id DESC
      `,
      params,
    );

    const services = rows.map((s) => ({
      id: s.id,
      barberId: s.barber_id,
      name: s.name,
      durationMinutes: s.duration_minutes,
      priceCents: s.price_cents,
      active: Boolean(s.active),
      createdAt: s.created_at,
    }));

    return { ok: true as const, services };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ services: result.services });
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

  const body = (await req.json().catch(() => ({}))) as CreateServiceBody;
  const name = body.name?.trim();
  const durationMinutesRaw = body.durationMinutes;
  const priceCentsRaw = body.priceCents ?? 0;
  const active = body.active ?? true;
  const barberId = body.barberId ?? null;

  if (!name) return jsonError(400, "name é obrigatório.");
  if (
    typeof durationMinutesRaw !== "number" ||
    !Number.isFinite(durationMinutesRaw) ||
    durationMinutesRaw < 1
  ) {
    return jsonError(400, "durationMinutes inválido.");
  }
  if (
    typeof priceCentsRaw !== "number" ||
    !Number.isFinite(priceCentsRaw) ||
    priceCentsRaw < 0
  ) {
    return jsonError(400, "priceCents inválido.");
  }

  const durationMinutes = Math.trunc(durationMinutesRaw);
  const priceCents = Math.trunc(priceCentsRaw);

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    let barberIdToUse: number | null = null;
    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      barberIdToUse = myBarberId;
    } else {
      if (barberId !== null) {
        if (!Number.isFinite(barberId)) return { ok: false as const, error: "barberId inválido." };
        const exists = await queryOne<RowDataPacket & { id: number }>(
          conn,
          "SELECT id FROM barbers WHERE id = ? AND tenant_id = ? LIMIT 1",
          [barberId, tenantId],
        );
        if (!exists) return { ok: false as const, error: "Barbeiro não encontrado." };
        barberIdToUse = barberId;
      }
    }

    const [res] = await conn.execute<ResultSetHeader>(
      "INSERT INTO services (tenant_id, barber_id, name, duration_minutes, price_cents, active) VALUES (?, ?, ?, ?, ?, ?)",
      [tenantId, barberIdToUse, name, durationMinutes, priceCents, active ? 1 : 0],
    );

    return { ok: true as const, id: Number(res.insertId) };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Barbeiro não encontrado."
          ? 404
          : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ service: { id: result.id } }, 201);
}
