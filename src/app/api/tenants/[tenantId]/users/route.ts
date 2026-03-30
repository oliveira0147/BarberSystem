import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { getAllowedActiveBarbers } from "@/lib/billing";
import { hashPassword } from "@/lib/security";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type CreateTenantUserBody = {
  email?: string;
  name?: string;
  password?: string;
  role?: "owner" | "manager" | "reception" | "barber";
};

type TenantUserRow = RowDataPacket & {
  user_id: number;
  role: "owner" | "manager" | "reception" | "barber";
  email: string;
  name: string;
  status: "active" | "inactive";
  created_at: Date;
};

function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (!email) return null;
  if (!email.includes("@")) return null;
  return email;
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

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const rows = await queryMany<TenantUserRow>(
      conn,
      `
        SELECT
          tu.user_id,
          tu.role,
          u.email,
          u.name,
          u.status,
          tu.created_at
        FROM tenant_users tu
        INNER JOIN users u ON u.id = tu.user_id
        WHERE tu.tenant_id = ?
        ORDER BY tu.role ASC, tu.user_id ASC
      `,
      [tenantId],
    );

    const users = rows.map((r) => ({
      id: r.user_id,
      role: r.role,
      email: r.email,
      name: r.name,
      status: r.status,
      addedAt: r.created_at,
    }));

    return { ok: true as const, users };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ users: result.users });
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

  const body = (await req.json().catch(() => ({}))) as CreateTenantUserBody;
  const email = body.email ? normalizeEmail(body.email) : null;
  const name = body.name?.trim() ?? "";
  const password = body.password ?? "";
  const role = body.role ?? "reception";

  if (!email) return jsonError(400, "email inválido.");
  if (!["owner", "manager", "reception", "barber"].includes(role)) {
    return jsonError(400, "role inválido.");
  }

  const result = await withTransaction(async (conn) => {
    const authed = await getUserFromSession(conn, token);
    if (!authed) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, authed.id, tenantId, ["owner"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    let userId: number | null = null;

    const existing = await queryOne<
      RowDataPacket & { id: number; password_hash: string | null; name: string; email: string }
    >(
      conn,
      "SELECT id, password_hash, name, email FROM users WHERE email = ? LIMIT 1",
      [email],
    );
    if (existing) {
      userId = existing.id;
    } else {
      if (name.length < 2) return { ok: false as const, error: "name é obrigatório." };
      if (password.length < 6) return { ok: false as const, error: "password deve ter no mínimo 6 caracteres." };

      const passwordHash = await hashPassword(password);
      const [created] = await conn.execute<ResultSetHeader>(
        "INSERT INTO users (email, password_hash, name, status) VALUES (?, ?, ?, 'active')",
        [email, passwordHash, name],
      );
      userId = Number(created.insertId);
    }

    try {
      await conn.execute<ResultSetHeader>(
        "INSERT INTO tenant_users (tenant_id, user_id, role) VALUES (?, ?, ?)",
        [tenantId, userId, role],
      );
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).toLowerCase();
      if (msg.includes("uq_tenant_users_tenant_user")) {
        return { ok: false as const, error: "Usuário já faz parte dessa barbearia." };
      }
      throw e;
    }

    if (role === "barber") {
      type BarberRow = RowDataPacket & { id: number; active: number };
      const barber = await queryOne<BarberRow>(
        conn,
        "SELECT id, active FROM barbers WHERE tenant_id = ? AND user_id = ? LIMIT 1",
        [tenantId, userId],
      );

      const userRow = await queryOne<RowDataPacket & { name: string; email: string }>(
        conn,
        "SELECT name, email FROM users WHERE id = ? LIMIT 1",
        [userId],
      );
      const barberName = userRow?.name ?? name ?? "Barbeiro";
      const barberEmail = userRow?.email ?? email;

      if (barber) {
        if (!barber.active) {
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

          await conn.execute<ResultSetHeader>(
            "UPDATE barbers SET active = 1, name = COALESCE(?, name), email = COALESCE(?, email) WHERE id = ? AND tenant_id = ?",
            [barberName, barberEmail, barber.id, tenantId],
          );
        }
      } else {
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

        await conn.execute<ResultSetHeader>(
          "INSERT INTO barbers (tenant_id, user_id, name, email, phone, active) VALUES (?, ?, ?, ?, NULL, 1)",
          [tenantId, userId, barberName, barberEmail],
        );
      }
    }

    return { ok: true as const, userId };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Usuário já faz parte dessa barbearia."
            ? 409
            : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ user: { id: result.userId } }, 201);
}
