import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type PatchProductBody = {
  name?: string;
  description?: string | null;
  sku?: string | null;
  priceCents?: number;
  costCents?: number;
  stockQty?: number;
  stockMinQty?: number | null;
  active?: boolean;
};

type ProductRow = RowDataPacket & {
  id: number;
  name: string;
  description: string | null;
  sku: string | null;
  price_cents: number;
  cost_cents: number;
  stock_qty: number;
  stock_min_qty: number | null;
  active: number;
  created_at: Date;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; productId: string }> },
) {
  const { tenantId: tenantIdRaw, productId: productIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const productId = Number(productIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(productId)) return jsonError(400, "productId inválido.");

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

    const p = await queryOne<ProductRow>(
      conn,
      `
        SELECT id, name, description, sku, price_cents, cost_cents, stock_qty, stock_min_qty, active, created_at
        FROM products
        WHERE id = ? AND tenant_id = ?
        LIMIT 1
      `,
      [productId, tenantId],
    );
    if (!p) return { ok: false as const, error: "Produto não encontrado." };

    return {
      ok: true as const,
      product: {
        id: p.id,
        name: p.name,
        description: p.description,
        sku: p.sku,
        priceCents: p.price_cents,
        costCents: p.cost_cents,
        stockQty: p.stock_qty,
        stockMinQty: p.stock_min_qty,
        active: Boolean(p.active),
        createdAt: p.created_at,
      },
    };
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

  return jsonOk({ product: result.product });
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; productId: string }> },
) {
  const { tenantId: tenantIdRaw, productId: productIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const productId = Number(productIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(productId)) return jsonError(400, "productId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchProductBody;
  const name = body.name !== undefined ? body.name?.trim() : undefined;
  const description =
    body.description !== undefined ? (body.description?.trim() || null) : undefined;
  const sku = body.sku !== undefined ? (body.sku?.trim() || null) : undefined;
  const priceCentsRaw = body.priceCents;
  const costCentsRaw = body.costCents;
  const stockQtyRaw = body.stockQty;
  const stockMinQtyRaw = body.stockMinQty;
  const active = body.active;

  const priceCents =
    priceCentsRaw !== undefined ? Math.trunc(priceCentsRaw) : undefined;
  const costCents =
    costCentsRaw !== undefined ? Math.trunc(costCentsRaw) : undefined;
  const stockQty =
    stockQtyRaw !== undefined ? Math.trunc(stockQtyRaw) : undefined;
  const stockMinQty =
    stockMinQtyRaw !== undefined
      ? stockMinQtyRaw === null
        ? null
        : Math.trunc(stockMinQtyRaw)
      : undefined;

  if (name !== undefined && !name) return jsonError(400, "name inválido.");
  if (
    priceCentsRaw !== undefined &&
    (typeof priceCentsRaw !== "number" || !Number.isFinite(priceCentsRaw) || priceCentsRaw < 0)
  ) {
    return jsonError(400, "priceCents inválido.");
  }
  if (
    costCentsRaw !== undefined &&
    (typeof costCentsRaw !== "number" || !Number.isFinite(costCentsRaw) || costCentsRaw < 0)
  ) {
    return jsonError(400, "costCents inválido.");
  }
  if (
    stockQtyRaw !== undefined &&
    (typeof stockQtyRaw !== "number" || !Number.isFinite(stockQtyRaw) || stockQtyRaw < 0)
  ) {
    return jsonError(400, "stockQty inválido.");
  }
  if (
    stockMinQtyRaw !== undefined &&
    stockMinQtyRaw !== null &&
    (typeof stockMinQtyRaw !== "number" ||
      !Number.isFinite(stockMinQtyRaw) ||
      stockMinQtyRaw < 0)
  ) {
    return jsonError(400, "stockMinQty inválido.");
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM products WHERE id = ? AND tenant_id = ? LIMIT 1",
      [productId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Produto não encontrado." };

    try {
      const setClauses: string[] = [];
      const values: Array<string | number | null> = [];

      if (name !== undefined) {
        setClauses.push("name = ?");
        values.push(name);
      }
      if (description !== undefined) {
        setClauses.push("description = ?");
        values.push(description);
      }
      if (sku !== undefined) {
        setClauses.push("sku = ?");
        values.push(sku);
      }
      if (priceCents !== undefined) {
        setClauses.push("price_cents = ?");
        values.push(priceCents);
      }
      if (costCents !== undefined) {
        setClauses.push("cost_cents = ?");
        values.push(costCents);
      }
      if (stockQty !== undefined) {
        setClauses.push("stock_qty = ?");
        values.push(stockQty);
      }
      if (stockMinQty !== undefined) {
        setClauses.push("stock_min_qty = ?");
        values.push(stockMinQty);
      }
      if (active !== undefined) {
        setClauses.push("active = ?");
        values.push(active ? 1 : 0);
      }

      if (!setClauses.length) return { ok: false as const, error: "Nenhum campo para atualizar." };

      await conn.execute<ResultSetHeader>(
        `UPDATE products SET ${setClauses.join(", ")} WHERE id = ? AND tenant_id = ?`,
        [...values, productId, tenantId],
      );
      return { ok: true as const };
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      if (msg.toLowerCase().includes("uq_products_tenant_sku")) {
        return { ok: false as const, error: "SKU já cadastrado." };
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
          : result.error === "Produto não encontrado."
            ? 404
            : result.error === "Nenhum campo para atualizar."
              ? 409
              : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ product: { id: productId } });
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; productId: string }> },
) {
  const { tenantId: tenantIdRaw, productId: productIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const productId = Number(productIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(productId)) return jsonError(400, "productId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM products WHERE id = ? AND tenant_id = ? LIMIT 1",
      [productId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Produto não encontrado." };

    await conn.execute<ResultSetHeader>(
      "DELETE FROM products WHERE id = ? AND tenant_id = ?",
      [productId, tenantId],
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

  return jsonOk({ ok: true });
}
