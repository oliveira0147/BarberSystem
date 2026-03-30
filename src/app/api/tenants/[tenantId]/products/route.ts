import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CreateProductBody = {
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

function parseActiveFilter(value: string | null): boolean | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  if (["1", "true", "yes"].includes(v)) return true;
  if (["0", "false", "no"].includes(v)) return false;
  return null;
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

  const url = new URL(req.url);
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");
  const q = (url.searchParams.get("q") ?? "").trim();
  const activeFilter = parseActiveFilter(url.searchParams.get("active"));

  let limit = Number(limitRaw ?? "20");
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;

  let offset = Number(offsetRaw ?? "0");
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const params: unknown[] = [tenantId];
    let where = "tenant_id = ?";
    if (activeFilter !== null) {
      where += " AND active = ?";
      params.push(activeFilter ? 1 : 0);
    }
    if (q) {
      where += " AND (name LIKE ? OR sku LIKE ?)";
      params.push(`%${q}%`, `%${q}%`);
    }

    const [rows] = await conn.query<ProductRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS id, name, description, sku, price_cents, cost_cents, stock_qty, stock_min_qty, active, created_at
        FROM products
        WHERE ${where}
        ORDER BY id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    const products = rows.map((p) => ({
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
    }));

    return { ok: true as const, products, pagination: { total, limit, offset } };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ products: result.products, pagination: result.pagination });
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

  const body = (await req.json().catch(() => ({}))) as CreateProductBody;
  const name = body.name?.trim();
  const description =
    body.description !== undefined ? (body.description?.trim() || null) : null;
  const sku = body.sku?.trim() || null;
  const priceCentsRaw = body.priceCents ?? 0;
  const costCentsRaw = body.costCents ?? 0;
  const stockQtyRaw = body.stockQty ?? 0;
  const stockMinQtyRaw = body.stockMinQty ?? null;
  const active = body.active ?? true;

  if (!name) return jsonError(400, "name é obrigatório.");
  if (
    typeof priceCentsRaw !== "number" ||
    !Number.isFinite(priceCentsRaw) ||
    priceCentsRaw < 0
  ) {
    return jsonError(400, "priceCents inválido.");
  }
  if (
    typeof costCentsRaw !== "number" ||
    !Number.isFinite(costCentsRaw) ||
    costCentsRaw < 0
  ) {
    return jsonError(400, "costCents inválido.");
  }
  if (
    typeof stockQtyRaw !== "number" ||
    !Number.isFinite(stockQtyRaw) ||
    stockQtyRaw < 0
  ) {
    return jsonError(400, "stockQty inválido.");
  }
  if (
    stockMinQtyRaw !== null &&
    (typeof stockMinQtyRaw !== "number" ||
      !Number.isFinite(stockMinQtyRaw) ||
      stockMinQtyRaw < 0)
  ) {
    return jsonError(400, "stockMinQty inválido.");
  }

  const priceCents = Math.trunc(priceCentsRaw);
  const costCents = Math.trunc(costCentsRaw);
  const stockQty = Math.trunc(stockQtyRaw);
  const stockMinQty = stockMinQtyRaw === null ? null : Math.trunc(stockMinQtyRaw);

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    try {
      const [res] = await conn.execute<ResultSetHeader>(
        `
          INSERT INTO products (tenant_id, name, description, sku, price_cents, cost_cents, stock_qty, stock_min_qty, active)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [
          tenantId,
          name,
          description,
          sku,
          priceCents,
          costCents,
          stockQty,
          stockMinQty,
          active ? 1 : 0,
        ],
      );
      return { ok: true as const, id: Number(res.insertId) };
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
          : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ product: { id: result.id } }, 201);
}
