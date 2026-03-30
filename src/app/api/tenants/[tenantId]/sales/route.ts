import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type PaymentMethod = "cash" | "pix" | "card" | "other";

type CreateSaleBody = {
  customerId?: number | null;
  channel?: "in_store" | "online";
  items?: Array<{ productId?: number; qty?: number }>;
  payment?: { method?: PaymentMethod };
};

type SaleListOrderRow = RowDataPacket & {
  id: number;
  customer_id: number | null;
  status: "open" | "paid" | "canceled";
  channel: "in_store" | "online";
  total_cents: number;
  created_at: Date;
  customer_name: string | null;
  payment_method: PaymentMethod | null;
};

type MethodAggRow = RowDataPacket & {
  payment_method: PaymentMethod | null;
  c: number;
  s: number | null;
};

type DayAggRow = RowDataPacket & {
  d: string;
  c: number;
  s: number | null;
};

type ProductForSaleRow = RowDataPacket & {
  id: number;
  name: string;
  price_cents: number;
  stock_qty: number;
  active: number;
};

type CashSessionRow = RowDataPacket & { id: number; status: "open" | "closed" };

function parseChannel(value: unknown): "in_store" | "online" | null {
  if (value === undefined || value === null) return null;
  if (value === "in_store" || value === "online") return value;
  return null;
}

function parseMethod(value: unknown): PaymentMethod | null {
  if (value === undefined || value === null) return null;
  if (value === "cash" || value === "pix" || value === "card" || value === "other") return value;
  return null;
}

function parseDateTime(value: string): Date | null {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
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
  const startRaw = url.searchParams.get("start");
  const endRaw = url.searchParams.get("end");

  let limit = Number(limitRaw ?? "20");
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;

  let offset = Number(offsetRaw ?? "0");
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const start = startRaw ? parseDateTime(startRaw) : null;
  const end = endRaw ? parseDateTime(endRaw) : null;
  if (startRaw && !start) return jsonError(400, "start inválido.");
  if (endRaw && !end) return jsonError(400, "end inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const params: Array<number | Date> = [tenantId];
    let where = "o.tenant_id = ? AND o.status = 'paid'";
    if (start) {
      where += " AND o.created_at >= ?";
      params.push(start);
    }
    if (end) {
      where += " AND o.created_at <= ?";
      params.push(end);
    }

    let rows: SaleListOrderRow[];
    try {
      const [r] = await conn.query<SaleListOrderRow[]>(
        `
          SELECT SQL_CALC_FOUND_ROWS
            o.id, o.customer_id, o.status, o.channel, o.total_cents, o.created_at,
            c.name AS customer_name,
            COALESCE(op.method, csm.method) AS payment_method
          FROM orders o
          LEFT JOIN customers c ON c.id = o.customer_id
          LEFT JOIN order_payments op
            ON op.tenant_id = o.tenant_id
           AND op.order_id = o.id
           AND op.id = (
             SELECT MAX(op2.id)
             FROM order_payments op2
             WHERE op2.tenant_id = o.tenant_id AND op2.order_id = o.id
           )
          LEFT JOIN cash_session_movements csm
            ON csm.tenant_id = o.tenant_id
           AND csm.direction = 'in'
           AND csm.description = CONCAT('Venda pedido ', o.id)
           AND csm.id = (
             SELECT MAX(csm2.id)
             FROM cash_session_movements csm2
             WHERE csm2.tenant_id = o.tenant_id
               AND csm2.direction = 'in'
               AND csm2.description = CONCAT('Venda pedido ', o.id)
           )
          WHERE ${where}
          ORDER BY o.id DESC
          LIMIT ? OFFSET ?
        `,
        [...params, limit, offset],
      );
      rows = r;
    } catch (e) {
      const err = e as { code?: string; errno?: number };
      if (err?.code !== "ER_NO_SUCH_TABLE" && err?.errno !== 1146) throw e;
      const [r] = await conn.query<SaleListOrderRow[]>(
        `
          SELECT SQL_CALC_FOUND_ROWS
            o.id, o.customer_id, o.status, o.channel, o.total_cents, o.created_at,
            c.name AS customer_name,
            csm.method AS payment_method
          FROM orders o
          LEFT JOIN customers c ON c.id = o.customer_id
          LEFT JOIN cash_session_movements csm
            ON csm.tenant_id = o.tenant_id
           AND csm.direction = 'in'
           AND csm.description = CONCAT('Venda pedido ', o.id)
           AND csm.id = (
             SELECT MAX(csm2.id)
             FROM cash_session_movements csm2
             WHERE csm2.tenant_id = o.tenant_id
               AND csm2.direction = 'in'
               AND csm2.description = CONCAT('Venda pedido ', o.id)
           )
          WHERE ${where}
          ORDER BY o.id DESC
          LIMIT ? OFFSET ?
        `,
        [...params, limit, offset],
      );
      rows = r;
    }

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    const sumParams: Array<number | Date> = [tenantId];
    let sumWhere = "tenant_id = ? AND status = 'paid'";
    if (start) {
      sumWhere += " AND created_at >= ?";
      sumParams.push(start);
    }
    if (end) {
      sumWhere += " AND created_at <= ?";
      sumParams.push(end);
    }

    const sumRow = await queryOne<RowDataPacket & { s: number | null }>(
      conn,
      `SELECT SUM(total_cents) AS s FROM orders WHERE ${sumWhere}`,
      sumParams,
    );

    let methodAgg: MethodAggRow[] = [];
    try {
      const [r] = await conn.query<MethodAggRow[]>(
        `
          SELECT
            COALESCE(op.method, csm.method) AS payment_method,
            COUNT(*) AS c,
            SUM(o.total_cents) AS s
          FROM orders o
          LEFT JOIN order_payments op
            ON op.tenant_id = o.tenant_id
           AND op.order_id = o.id
           AND op.id = (
             SELECT MAX(op2.id)
             FROM order_payments op2
             WHERE op2.tenant_id = o.tenant_id AND op2.order_id = o.id
           )
          LEFT JOIN cash_session_movements csm
            ON csm.tenant_id = o.tenant_id
           AND csm.direction = 'in'
           AND csm.description = CONCAT('Venda pedido ', o.id)
           AND csm.id = (
             SELECT MAX(csm2.id)
             FROM cash_session_movements csm2
             WHERE csm2.tenant_id = o.tenant_id
               AND csm2.direction = 'in'
               AND csm2.description = CONCAT('Venda pedido ', o.id)
           )
          WHERE ${where}
          GROUP BY COALESCE(op.method, csm.method)
          ORDER BY s DESC
        `,
        params,
      );
      methodAgg = r;
    } catch (e) {
      const err = e as { code?: string; errno?: number };
      if (err?.code !== "ER_NO_SUCH_TABLE" && err?.errno !== 1146) throw e;
      const [r] = await conn.query<MethodAggRow[]>(
        `
          SELECT
            csm.method AS payment_method,
            COUNT(*) AS c,
            SUM(o.total_cents) AS s
          FROM orders o
          LEFT JOIN cash_session_movements csm
            ON csm.tenant_id = o.tenant_id
           AND csm.direction = 'in'
           AND csm.description = CONCAT('Venda pedido ', o.id)
           AND csm.id = (
             SELECT MAX(csm2.id)
             FROM cash_session_movements csm2
             WHERE csm2.tenant_id = o.tenant_id
               AND csm2.direction = 'in'
               AND csm2.description = CONCAT('Venda pedido ', o.id)
           )
          WHERE ${where}
          GROUP BY csm.method
          ORDER BY s DESC
        `,
        params,
      );
      methodAgg = r;
    }

    const [byDayRows] = await conn.query<DayAggRow[]>(
      `
        SELECT DATE(o.created_at) AS d, COUNT(*) AS c, SUM(o.total_cents) AS s
        FROM orders o
        WHERE ${where}
        GROUP BY DATE(o.created_at)
        ORDER BY d ASC
      `,
      params,
    );

    return {
      ok: true as const,
      sales: rows.map((o) => ({
        id: Number(o.id),
        customerId: o.customer_id === null ? null : Number(o.customer_id),
        customerName: o.customer_name,
        channel: o.channel,
        totalCents: Number(o.total_cents),
        createdAt: o.created_at,
        paymentMethod: o.payment_method,
      })),
      summary: {
        totalCents: Number(sumRow?.s ?? 0),
        byMethod: methodAgg.map((m) => ({
          method: m.payment_method,
          count: Number(m.c ?? 0),
          totalCents: Number(m.s ?? 0),
        })),
        byDay: byDayRows.map((d) => ({
          date: String(d.d),
          count: Number(d.c ?? 0),
          totalCents: Number(d.s ?? 0),
        })),
      },
      pagination: { total, limit, offset },
    };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({
    sales: result.sales,
    summary: result.summary,
    pagination: result.pagination,
  });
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

  const body = (await req.json().catch(() => ({}))) as CreateSaleBody;
  const customerId = body.customerId ?? null;
  const channel = parseChannel(body.channel) ?? "in_store";
  const itemsRaw = Array.isArray(body.items) ? body.items : [];
  const paymentMethod = parseMethod(body.payment?.method) ?? "cash";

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

    const cashSession = await queryOne<CashSessionRow>(
      conn,
      `
        SELECT id, status
        FROM cash_sessions
        WHERE tenant_id = ? AND status = 'open'
        ORDER BY id DESC
        LIMIT 1
        FOR UPDATE
      `,
      [tenantId],
    );
    if (!cashSession) return { ok: false as const, error: "Caixa aberto é obrigatório." };

    const qtyByProductId = new Map<number, number>();
    for (const it of items) {
      qtyByProductId.set(it.productId, (qtyByProductId.get(it.productId) ?? 0) + Math.trunc(it.qty));
    }

    const productIds = Array.from(qtyByProductId.keys());
    const placeholders = productIds.map(() => "?").join(",");
    const [productRows] = await conn.query<ProductForSaleRow[]>(
      `
        SELECT id, name, price_cents, stock_qty, active
        FROM products
        WHERE tenant_id = ?
          AND id IN (${placeholders})
        FOR UPDATE
      `,
      [tenantId, ...productIds],
    );

    const byId = new Map<number, ProductForSaleRow>();
    for (const p of productRows) byId.set(Number(p.id), p);

    for (const [productId, qty] of qtyByProductId.entries()) {
      const p = byId.get(productId);
      if (!p) return { ok: false as const, error: "Produto não encontrado." };
      if (!p.active) return { ok: false as const, error: "Produto inativo." };
      const available = Number(p.stock_qty);
      if (available < qty) {
        return {
          ok: false as const,
          error: `Estoque insuficiente para "${String(p.name)}". Disponível: ${available}.`,
        };
      }
    }

    const orderItems = Array.from(qtyByProductId.entries()).map(([productId, qty]) => {
      const p = byId.get(productId)!;
      const unitPriceCents = Number(p.price_cents);
      const lineTotalCents = unitPriceCents * qty;
      return { productId, qty, unitPriceCents, lineTotalCents };
    });

    const totalCents = orderItems.reduce((acc, it) => acc + it.lineTotalCents, 0);

    const [orderRes] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO orders (tenant_id, customer_id, status, channel, total_cents, created_by_user_id)
        VALUES (?, ?, 'paid', ?, ?, ?)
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

    for (const [productId, qty] of qtyByProductId.entries()) {
      const p = byId.get(productId)!;
      const previousStockQty = Number(p.stock_qty);
      const resultingStockQty = previousStockQty - qty;

      await conn.execute<ResultSetHeader>(
        "UPDATE products SET stock_qty = ? WHERE tenant_id = ? AND id = ?",
        [resultingStockQty, tenantId, productId],
      );

      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO stock_movements
            (tenant_id, product_id, action, reason, description, qty_delta, previous_stock_qty, resulting_stock_qty, occurred_at, created_by_user_id)
          VALUES
            (?, ?, 'out', 'sale', ?, ?, ?, ?, NOW(3), ?)
        `,
        [
          tenantId,
          productId,
          `Venda pedido ${orderId}`,
          -qty,
          previousStockQty,
          resultingStockQty,
          user.id,
        ],
      );
    }

    try {
      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO order_payments (tenant_id, order_id, method, status, amount_cents)
          VALUES (?, ?, ?, 'paid', ?)
        `,
        [tenantId, orderId, paymentMethod, totalCents],
      );
    } catch (e) {
      const err = e as { code?: string; errno?: number };
      if (err?.code !== "ER_NO_SUCH_TABLE" && err?.errno !== 1146) throw e;
    }

    await conn.execute<ResultSetHeader>(
      `
        INSERT INTO cash_session_movements
          (tenant_id, session_id, direction, method, description, amount_cents, occurred_at, created_by_user_id)
        VALUES
          (?, ?, 'in', ?, ?, ?, NOW(3), ?)
      `,
      [tenantId, Number(cashSession.id), paymentMethod, `Venda pedido ${orderId}`, totalCents, user.id],
    );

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

  return jsonOk({ sale: { orderId: result.orderId } }, 201);
}
