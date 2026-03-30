import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type PatchServiceBody = {
  name?: string;
  durationMinutes?: number;
  priceCents?: number;
  active?: boolean;
};

type ServiceRow = RowDataPacket & {
  id: number;
  barber_id: number | null;
};

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; serviceId: string }> },
) {
  const { tenantId: tenantIdRaw, serviceId: serviceIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const serviceId = Number(serviceIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(serviceId)) return jsonError(400, "serviceId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchServiceBody;

  const name = body.name !== undefined ? body.name?.trim() : undefined;
  const durationMinutes = body.durationMinutes;
  const priceCents = body.priceCents;
  const active = body.active;

  if (durationMinutes !== undefined) {
    if (!Number.isFinite(durationMinutes) || durationMinutes < 1) {
      return jsonError(400, "durationMinutes inválido.");
    }
  }
  if (priceCents !== undefined) {
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      return jsonError(400, "priceCents inválido.");
    }
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<ServiceRow>(
      conn,
      "SELECT id, barber_id FROM services WHERE id = ? AND tenant_id = ? LIMIT 1",
      [serviceId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Serviço não encontrado." };

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      if (exists.barber_id !== myBarberId) {
        return { ok: false as const, error: "Sem permissão." };
      }
    }

    await conn.execute<ResultSetHeader>(
      `
        UPDATE services
        SET
          name = COALESCE(?, name),
          duration_minutes = COALESCE(?, duration_minutes),
          price_cents = COALESCE(?, price_cents),
          active = COALESCE(?, active)
        WHERE id = ? AND tenant_id = ?
      `,
      [
        name ?? null,
        durationMinutes ?? null,
        priceCents ?? null,
        active === undefined ? null : active ? 1 : 0,
        serviceId,
        tenantId,
      ],
    );

    return { ok: true as const };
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

  return jsonOk({ service: { id: serviceId } });
}
