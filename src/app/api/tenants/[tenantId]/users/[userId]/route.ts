import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { getAllowedActiveBarbers } from "@/lib/billing";
import { withTransaction, queryOne } from "@/lib/sql";
import type { SqlConnection } from "@/lib/sql";

export const runtime = "nodejs";

type PatchTenantUserBody = {
  role?: "owner" | "manager" | "reception" | "barber";
};

async function countOwners(conn: SqlConnection, tenantId: number): Promise<number> {
  const row = await queryOne<RowDataPacket & { c: number }>(
    conn,
    "SELECT COUNT(*) AS c FROM tenant_users WHERE tenant_id = ? AND role = 'owner'",
    [tenantId],
  );
  return row?.c ?? 0;
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; userId: string }> },
) {
  const { tenantId: tenantIdRaw, userId: userIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const userId = Number(userIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(userId)) return jsonError(400, "userId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchTenantUserBody;
  const role = body.role;
  if (!role) return jsonError(400, "role é obrigatório.");
  if (!["owner", "manager", "reception", "barber"].includes(role)) {
    return jsonError(400, "role inválido.");
  }

  const result = await withTransaction(async (conn) => {
    const authed = await getUserFromSession(conn, token);
    if (!authed) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, authed.id, tenantId, ["owner"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const membership = await queryOne<
      RowDataPacket & { role: "owner" | "manager" | "reception" | "barber" }
    >(
      conn,
      "SELECT role FROM tenant_users WHERE tenant_id = ? AND user_id = ? LIMIT 1",
      [tenantId, userId],
    );
    if (!membership) return { ok: false as const, error: "Usuário não encontrado nessa barbearia." };

    if (membership.role === "owner" && role !== "owner") {
      const owners = await countOwners(conn, tenantId);
      if (owners <= 1) {
        return { ok: false as const, error: "Não é possível remover o último owner." };
      }
    }

    await conn.execute<ResultSetHeader>(
      "UPDATE tenant_users SET role = ? WHERE tenant_id = ? AND user_id = ?",
      [role, tenantId, userId],
    );

    if (membership.role !== "barber" && role === "barber") {
      type BarberRow = RowDataPacket & { id: number; active: number };
      const barber = await queryOne<BarberRow>(
        conn,
        "SELECT id, active FROM barbers WHERE tenant_id = ? AND user_id = ? LIMIT 1",
        [tenantId, userId],
      );

      if (!barber || !barber.active) {
        type CountRow = RowDataPacket & { c: number };
        const allowed = await getAllowedActiveBarbers(conn, tenantId);
        if (allowed <= 0) return { ok: false as const, error: "Assinatura não configurada." };
        const countRow = await queryOne<CountRow>(
          conn,
          "SELECT COUNT(*) as c FROM barbers WHERE tenant_id = ? AND active = 1",
          [tenantId],
        );
        const currentActive = countRow?.c ?? 0;
        if (currentActive >= allowed) {
          return { ok: false as const, error: "Limite de barbeiros do plano atingido." };
        }
      }

      const userRow = await queryOne<RowDataPacket & { name: string; email: string }>(
        conn,
        "SELECT name, email FROM users WHERE id = ? LIMIT 1",
        [userId],
      );

      if (barber) {
        await conn.execute<ResultSetHeader>(
          "UPDATE barbers SET active = 1, name = COALESCE(?, name), email = COALESCE(?, email) WHERE id = ? AND tenant_id = ?",
          [userRow?.name ?? null, userRow?.email ?? null, barber.id, tenantId],
        );
      } else {
        await conn.execute<ResultSetHeader>(
          "INSERT INTO barbers (tenant_id, user_id, name, email, phone, active) VALUES (?, ?, ?, ?, NULL, 1)",
          [tenantId, userId, userRow?.name ?? "Barbeiro", userRow?.email ?? null],
        );
      }
    }

    if (membership.role === "barber" && role !== "barber") {
      await conn.execute<ResultSetHeader>(
        "UPDATE barbers SET active = 0 WHERE tenant_id = ? AND user_id = ?",
        [tenantId, userId],
      );
    }

    return { ok: true as const };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Usuário não encontrado nessa barbearia."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ user: { id: userId, role } });
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; userId: string }> },
) {
  const { tenantId: tenantIdRaw, userId: userIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const userId = Number(userIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(userId)) return jsonError(400, "userId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const authed = await getUserFromSession(conn, token);
    if (!authed) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, authed.id, tenantId, ["owner"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const membership = await queryOne<
      RowDataPacket & { role: "owner" | "manager" | "reception" | "barber" }
    >(
      conn,
      "SELECT role FROM tenant_users WHERE tenant_id = ? AND user_id = ? LIMIT 1",
      [tenantId, userId],
    );
    if (!membership) return { ok: false as const, error: "Usuário não encontrado nessa barbearia." };

    if (membership.role === "owner") {
      const owners = await countOwners(conn, tenantId);
      if (owners <= 1) {
        return { ok: false as const, error: "Não é possível remover o último owner." };
      }
    }

    await conn.execute<ResultSetHeader>(
      "DELETE FROM tenant_users WHERE tenant_id = ? AND user_id = ?",
      [tenantId, userId],
    );

    if (membership.role === "barber") {
      await conn.execute<ResultSetHeader>(
        "UPDATE barbers SET active = 0, user_id = NULL WHERE tenant_id = ? AND user_id = ?",
        [tenantId, userId],
      );
    }

    return { ok: true as const };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Usuário não encontrado nessa barbearia."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ ok: true });
}
