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

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string; timeOffId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw, timeOffId: timeOffIdRaw } =
    await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const barberId = Number(barberIdRaw);
  const timeOffId = Number(timeOffIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");
  if (!Number.isFinite(timeOffId)) return jsonError(400, "timeOffId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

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

    const row = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM barber_time_off WHERE id = ? AND tenant_id = ? AND barber_id = ? LIMIT 1",
      [timeOffId, tenantId, barberId],
    );
    if (!row) return { ok: false as const, error: "Ausência não encontrada." };

    await conn.execute<ResultSetHeader>(
      "DELETE FROM barber_time_off WHERE id = ? AND tenant_id = ? AND barber_id = ?",
      [timeOffId, tenantId, barberId],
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

  return jsonOk({ ok: true });
}
