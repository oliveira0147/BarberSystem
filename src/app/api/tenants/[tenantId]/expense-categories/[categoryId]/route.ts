import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type PatchExpenseCategoryBody = {
  name?: string;
};

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; categoryId: string }> },
) {
  const { tenantId: tenantIdRaw, categoryId: categoryIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const categoryId = Number(categoryIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(categoryId)) return jsonError(400, "categoryId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchExpenseCategoryBody;
  const name = body.name !== undefined ? body.name?.trim() : undefined;
  if (name !== undefined && !name) return jsonError(400, "name inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM expense_categories WHERE id = ? AND tenant_id = ? LIMIT 1",
      [categoryId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Categoria não encontrada." };

    try {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE expense_categories
          SET name = COALESCE(?, name)
          WHERE id = ? AND tenant_id = ?
        `,
        [name ?? null, categoryId, tenantId],
      );
      return { ok: true as const };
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
          : result.error === "Categoria não encontrada."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ category: { id: categoryId } });
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; categoryId: string }> },
) {
  const { tenantId: tenantIdRaw, categoryId: categoryIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const categoryId = Number(categoryIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(categoryId)) return jsonError(400, "categoryId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM expense_categories WHERE id = ? AND tenant_id = ? LIMIT 1",
      [categoryId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Categoria não encontrada." };

    await conn.execute<ResultSetHeader>(
      "DELETE FROM expense_categories WHERE id = ? AND tenant_id = ?",
      [categoryId, tenantId],
    );

    return { ok: true as const };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : 404;
    return jsonError(status, result.error);
  }

  return jsonOk({ category: { id: categoryId } });
}

