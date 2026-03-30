import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { NextResponse } from "next/server";
import {
  createSession,
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserTenants,
  setSessionCookie,
} from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { hashPassword } from "@/lib/security";
import { slugify } from "@/lib/slug";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type CreateTenantBody = {
  tenantName?: string;
  tenantSlug?: string;
  ownerName?: string;
  ownerEmail?: string;
  ownerPassword?: string;
  planCode?: string;
};

type PlanRow = RowDataPacket & { id: number };

export async function GET(req: Request) {
  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const };
    const tenants = await getUserTenants(conn, user.id);
    return { ok: true as const, user, tenants };
  });

  if (!result.ok) return jsonError(401, "Sessão inválida.");

  return NextResponse.json(
    { ok: true, user: result.user, tenants: result.tenants },
    { status: 200 },
  );
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as CreateTenantBody;

  const tenantName = body.tenantName?.trim();
  const ownerName = body.ownerName?.trim();
  const ownerEmail = body.ownerEmail?.trim().toLowerCase();
  const ownerPassword = body.ownerPassword ?? "";
  const planCode = body.planCode?.trim().toLowerCase() ?? "starter";

  if (!tenantName) return jsonError(400, "tenantName é obrigatório.");
  if (!ownerName) return jsonError(400, "ownerName é obrigatório.");
  if (!ownerEmail) return jsonError(400, "ownerEmail é obrigatório.");
  if (ownerPassword.length < 8) {
    return jsonError(400, "ownerPassword deve ter no mínimo 8 caracteres.");
  }

  const slug = slugify(body.tenantSlug?.trim() || tenantName);
  if (!slug) return jsonError(400, "tenantSlug inválido.");

  try {
    type CreateResult =
      | {
          tenantId: number;
          userId: number;
          slug: string;
          planCode: string;
          sessionToken: string;
          sessionExpiresAt: Date;
        }
      | { error: string };

    const created: CreateResult = await withTransaction(async (conn) => {
      const plan = await queryOne<PlanRow>(
        conn,
        "SELECT id FROM plans WHERE code = ? AND status = 'active' LIMIT 1",
        [planCode],
      );
      if (!plan) {
        return { error: `Plano inválido: ${planCode}` as const };
      }

      const passwordHash = hashPassword(ownerPassword);

      const [tenantRes] = await conn.execute<ResultSetHeader>(
        "INSERT INTO tenants (slug, name) VALUES (?, ?)",
        [slug, tenantName],
      );
      const tenantId = Number(tenantRes.insertId);

      const [userRes] = await conn.execute<ResultSetHeader>(
        "INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)",
        [ownerEmail, passwordHash, ownerName],
      );
      const userId = Number(userRes.insertId);

      await conn.execute<ResultSetHeader>(
        "INSERT INTO tenant_users (tenant_id, user_id, role) VALUES (?, ?, 'owner')",
        [tenantId, userId],
      );

      await conn.execute<ResultSetHeader>(
        "INSERT INTO barbers (tenant_id, user_id, name, email, phone, active) VALUES (?, ?, ?, ?, NULL, 1)",
        [tenantId, userId, ownerName, ownerEmail],
      );

      await conn.execute<ResultSetHeader>(
        "INSERT INTO subscriptions (tenant_id, plan_id, status, current_period_end) VALUES (?, ?, 'trialing', DATE_ADD(NOW(3), INTERVAL 7 DAY))",
        [tenantId, plan.id],
      );

      const session = await createSession(conn, userId);

      return {
        tenantId,
        userId,
        slug,
        planCode,
        sessionToken: session.token,
        sessionExpiresAt: session.expiresAt,
      };
    });

    if ("error" in created) return jsonError(400, created.error);

    const res = NextResponse.json(
      {
        ok: true,
        tenant: {
          tenantId: created.tenantId,
          userId: created.userId,
          slug: created.slug,
          planCode: created.planCode,
        },
      },
      { status: 201 },
    );
    setSessionCookie(res, created.sessionToken, created.sessionExpiresAt);
    return res;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro desconhecido";
    const lower = message.toLowerCase();
    if (lower.includes("uq_tenants_slug")) {
      return jsonError(409, "Já existe uma barbearia com esse slug.");
    }
    if (lower.includes("uq_users_email")) {
      return jsonError(409, "Já existe um usuário com esse email.");
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
