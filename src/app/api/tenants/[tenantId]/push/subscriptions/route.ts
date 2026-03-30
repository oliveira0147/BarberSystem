import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type SubscriptionBody = {
  endpoint?: string;
  keys?: { p256dh?: string; auth?: string };
  userAgent?: string | null;
};

type SubscriptionRow = RowDataPacket & {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  is_active: number;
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

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const [rows] = await conn.query<SubscriptionRow[]>(
      `
        SELECT id, endpoint, p256dh, auth, user_agent, is_active, created_at
        FROM push_subscriptions
        WHERE tenant_id = ? AND user_id = ?
        ORDER BY id DESC
      `,
      [tenantId, user.id],
    );

    return {
      ok: true as const,
      subscriptions: rows.map((r) => ({
        id: Number(r.id),
        endpoint: r.endpoint,
        userAgent: r.user_agent,
        isActive: Boolean(r.is_active),
        createdAt: r.created_at,
      })),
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

  return jsonOk({ subscriptions: result.subscriptions });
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

  const body = (await req.json().catch(() => ({}))) as SubscriptionBody;
  const endpoint = body.endpoint?.trim();
  const p256dh = body.keys?.p256dh?.trim();
  const auth = body.keys?.auth?.trim();
  const userAgent = body.userAgent !== undefined ? (body.userAgent?.trim() || null) : null;

  if (!endpoint || !p256dh || !auth) {
    return jsonError(400, "subscription inválido.");
  }
  if (endpoint.length > 500) return jsonError(400, "endpoint muito longo.");
  if (userAgent && userAgent.length > 255) return jsonError(400, "userAgent muito longo.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const existing = await queryOne<RowDataPacket & { id: number }>(
      conn,
      `
        SELECT id
        FROM push_subscriptions
        WHERE tenant_id = ? AND user_id = ? AND endpoint = ?
        LIMIT 1
      `,
      [tenantId, user.id, endpoint],
    );

    if (existing) {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE push_subscriptions
          SET p256dh = ?, auth = ?, user_agent = ?, is_active = 1
          WHERE id = ?
        `,
        [p256dh, auth, userAgent, existing.id],
      );
      return { ok: true as const, id: Number(existing.id) };
    }

    const [res] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth, user_agent, is_active)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `,
      [tenantId, user.id, endpoint, p256dh, auth, userAgent],
    );

    return { ok: true as const, id: Number(res.insertId) };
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

  return jsonOk({ subscription: { id: result.id } }, 201);
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as { endpoint?: string };
  const endpoint = body.endpoint?.trim();
  if (!endpoint) return jsonError(400, "endpoint é obrigatório.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    await conn.execute<ResultSetHeader>(
      `
        UPDATE push_subscriptions
        SET is_active = 0
        WHERE tenant_id = ? AND user_id = ? AND endpoint = ?
      `,
      [tenantId, user.id, endpoint],
    );

    return { ok: true as const };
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

  return jsonOk({ ok: true });
}

