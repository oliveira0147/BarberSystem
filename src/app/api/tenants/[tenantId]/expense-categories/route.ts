import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CreateExpenseCategoryBody = {
  name?: string;
};

type ExpenseCategoryRow = RowDataPacket & {
  id: number;
  name: string;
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

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const [rows] = await conn.query<ExpenseCategoryRow[]>(
      `
        SELECT id, name, created_at
        FROM expense_categories
        WHERE tenant_id = ?
        ORDER BY name ASC, id ASC
      `,
      [tenantId],
    );

    return {
      ok: true as const,
      categories: rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        createdAt: r.created_at,
      })),
    };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ categories: result.categories });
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

  const body = (await req.json().catch(() => ({}))) as CreateExpenseCategoryBody;
  const name = body.name?.trim();
  if (!name) return jsonError(400, "name é obrigatório.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    try {
      const [res] = await conn.execute<ResultSetHeader>(
        `
          INSERT INTO expense_categories (tenant_id, name)
          VALUES (?, ?)
        `,
        [tenantId, name],
      );
      return { ok: true as const, id: Number(res.insertId) };
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      if (msg.toLowerCase().includes("uq_expense_categories_tenant_name")) {
        return { ok: false as const, error: "Categoria já cadastrada." };
      }
      throw e;
    }
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ category: { id: result.id } }, 201);
}

