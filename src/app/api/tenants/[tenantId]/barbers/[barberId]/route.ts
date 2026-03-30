import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { getAllowedActiveBarbers } from "@/lib/billing";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type PatchBarberBody = {
  active?: boolean;
  name?: string;
  email?: string | null;
  phone?: string | null;
};

type BarberRow = RowDataPacket & {
  id: number;
  active: number;
};

export async function PATCH(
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

  const body = (await req.json().catch(() => ({}))) as PatchBarberBody;

  type PatchResult = { barberId: number; active: boolean } | { error: string };

  const result: PatchResult = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { error: "Sessão inválida." as const };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
    ]);
    if (!access.ok) return { error: "Sem permissão." as const };

    const barber = await queryOne<BarberRow>(
      conn,
      "SELECT id, active FROM barbers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [barberId, tenantId],
    );
    if (!barber) return { error: "Barbeiro não encontrado." as const };

    const nextActive =
      typeof body.active === "boolean" ? (body.active ? 1 : 0) : barber.active;

    if (barber.active === 0 && nextActive === 1) {
      type CountRow = RowDataPacket & { c: number };
      const allowed = await getAllowedActiveBarbers(conn, tenantId);
      if (allowed <= 0) {
        return { error: "Assinatura não configurada." as const };
      }
      const countRow = await queryOne<CountRow>(
        conn,
        "SELECT COUNT(*) as c FROM barbers WHERE tenant_id = ? AND active = 1",
        [tenantId],
      );
      const currentActive = countRow?.c ?? 0;
      if (currentActive >= allowed) {
        return { error: "Limite de barbeiros do plano atingido." as const };
      }
    }

    const name = body.name?.trim();
    const emailRaw = body.email !== undefined ? body.email?.trim() : undefined;
    if (emailRaw !== undefined && !emailRaw) return { error: "email é obrigatório." as const };
    const email = emailRaw !== undefined ? emailRaw.toLowerCase() : undefined;
    const phone = body.phone !== undefined ? body.phone?.trim() || null : undefined;

    await conn.execute<ResultSetHeader>(
      `
        UPDATE barbers
        SET
          active = ?,
          name = COALESCE(?, name),
          email = COALESCE(?, email),
          phone = COALESCE(?, phone)
        WHERE id = ? AND tenant_id = ?
      `,
      [nextActive, name ?? null, email ?? null, phone ?? null, barberId, tenantId],
    );

    return { barberId, active: Boolean(nextActive) };
  });

  if ("error" in result) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Barbeiro não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ barber: result });
}
