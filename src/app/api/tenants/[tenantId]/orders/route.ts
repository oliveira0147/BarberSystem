import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CreateOrderBody = {
  customerId?: number | null;
  channel?: "in_store" | "online";
  items?: Array<{ productId?: number; qty?: number }>;
};

type OrderRow = RowDataPacket & {
  id: number;
  customer_id: number | null;
  status: "open" | "paid" | "canceled";
  channel: "in_store" | "online";
  total_cents: number;
  created_at: Date;
  customer_name: string | null;
};

type ProductForSaleRow = RowDataPacket & {
  id: number;
  price_cents: number;
  stock_qty: number;
  active: number;
};

function parseChannel(value: unknown): "in_store" | "online" | null {
  if (value === undefined || value === null) return null;
  if (value === "in_store" || value === "online") return value;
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
  const statusFilter = url.searchParams.get("status");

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
    let where = "o.tenant_id = ?";
    if (statusFilter && ["open", "paid", "canceled"].includes(statusFilter)) {
      where += " AND o.status = ?";
      params.push(statusFilter);
    }

    const [rows] = await conn.query<OrderRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS
          o.id, o.customer_id, o.status, o.channel, o.total_cents, o.created_at,
          c.name AS customer_name
        FROM orders o
        LEFT JOIN customers c ON c.id = o.customer_id
        WHERE ${where}
        ORDER BY o.id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    const orders = rows.map((o) => ({
      id: o.id,
      customerId: o.customer_id,
      customerName: o.customer_name,
      status: o.status,
      channel: o.channel,
      totalCents: o.total_cents,
      createdAt: o.created_at,
    }));

    return { ok: true as const, orders, pagination: { total, limit, offset } };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ orders: result.orders, pagination: result.pagination });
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

  const body = (await req.json().catch(() => ({}))) as CreateOrderBody;
  const customerId = body.customerId ?? null;
  const channel = parseChannel(body.channel) ?? "in_store";
  const itemsRaw = Array.isArray(body.items) ? body.items : [];

  if (!Array.isArray(itemsRaw) || itemsRaw.length < 1) {
    return jsonError(400, "items é obrigatório.");
  }

  const items = itemsRaw.map((it) => ({
    productId: Number(it.productId),
    qty: Number(it.qty),
  }));

  for (const it of items) {
    if (!Number.isFinite(it.productId)) return jsonError(400, "productId inválido.");
    if (!Number.isFinite(it.qty) || it.qty < 1) return jsonError(400, "qty inválido.");
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    if (customerId !== null) {
      if (!Number.isFinite(Number(customerId))) {
        return { ok: false as const, error: "customerId inválido." };
      }
      const [customerRows] = await conn.query<Array<RowDataPacket & { id: number }>>(
        "SELECT id FROM customers WHERE id = ? AND tenant_id = ? LIMIT 1",
        [customerId, tenantId],
      );
      if (!customerRows[0]) {
        return { ok: false as const, error: "Cliente não encontrado." };
      }
    }

    const productIds = Array.from(new Set(items.map((it) => it.productId)));
    const placeholders = productIds.map(() => "?").join(",");
    const [productRows] = await conn.query<ProductForSaleRow[]>(
      `
        SELECT id, price_cents, stock_qty, active
        FROM products
        WHERE tenant_id = ?
          AND id IN (${placeholders})
        FOR UPDATE
      `,
      [tenantId, ...productIds],
    );

    const byId = new Map<number, ProductForSaleRow>();
    for (const p of productRows) byId.set(Number(p.id), p);

    for (const it of items) {
      const p = byId.get(it.productId);
      if (!p) return { ok: false as const, error: "Produto não encontrado." };
      if (!p.active) return { ok: false as const, error: "Produto inativo." };
      if (p.stock_qty < it.qty) return { ok: false as const, error: "Estoque insuficiente." };
    }

    const orderItems = items.map((it) => {
      const p = byId.get(it.productId)!;
      const unitPriceCents = Number(p.price_cents);
      const lineTotalCents = unitPriceCents * it.qty;
      return {
        productId: it.productId,
        qty: Math.trunc(it.qty),
        unitPriceCents,
        lineTotalCents,
      };
    });

    const totalCents = orderItems.reduce((acc, it) => acc + it.lineTotalCents, 0);

    const [orderRes] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO orders (tenant_id, customer_id, status, channel, total_cents, created_by_user_id)
        VALUES (?, ?, 'open', ?, ?, ?)
      `,
      [tenantId, customerId, channel, totalCents, user.id],
    );
    const orderId = Number(orderRes.insertId);

    for (const it of orderItems) {
      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO order_items (tenant_id, order_id, product_id, qty, unit_price_cents, total_cents)
          VALUES (?, ?, ?, ?, ?, ?)
        `,
        [tenantId, orderId, it.productId, it.qty, it.unitPriceCents, it.lineTotalCents],
      );
    }

    return { ok: true as const, orderId };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Cliente não encontrado." || result.error === "Produto não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ order: { id: result.orderId } }, 201);
}
