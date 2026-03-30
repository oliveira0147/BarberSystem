import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type PatchOrderBody = {
  status?: "paid" | "canceled";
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

type OrderItemRow = RowDataPacket & {
  id: number;
  product_id: number;
  qty: number;
  unit_price_cents: number;
  total_cents: number;
  product_name: string | null;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; orderId: string }> },
) {
  const { tenantId: tenantIdRaw, orderId: orderIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const orderId = Number(orderIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(orderId)) return jsonError(400, "orderId inválido.");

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

    const [orderRows] = await conn.query<OrderRow[]>(
      `
        SELECT o.id, o.customer_id, o.status, o.channel, o.total_cents, o.created_at, c.name AS customer_name
        FROM orders o
        LEFT JOIN customers c ON c.id = o.customer_id
        WHERE o.id = ? AND o.tenant_id = ?
        LIMIT 1
      `,
      [orderId, tenantId],
    );
    const order = orderRows[0];
    if (!order) return { ok: false as const, error: "Pedido não encontrado." };

    const [items] = await conn.query<OrderItemRow[]>(
      `
        SELECT oi.id, oi.product_id, oi.qty, oi.unit_price_cents, oi.total_cents, p.name AS product_name
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
        WHERE oi.order_id = ? AND oi.tenant_id = ?
        ORDER BY oi.id ASC
      `,
      [orderId, tenantId],
    );

    return {
      ok: true as const,
      order: {
        id: order.id,
        customerId: order.customer_id,
        customerName: order.customer_name,
        status: order.status,
        channel: order.channel,
        totalCents: order.total_cents,
        createdAt: order.created_at,
        items: items.map((it) => ({
          id: it.id,
          productId: it.product_id,
          productName: it.product_name,
          qty: it.qty,
          unitPriceCents: it.unit_price_cents,
          totalCents: it.total_cents,
        })),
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

  return jsonOk({ order: result.order });
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; orderId: string }> },
) {
  const { tenantId: tenantIdRaw, orderId: orderIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const orderId = Number(orderIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(orderId)) return jsonError(400, "orderId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchOrderBody;
  const nextStatus = body.status;
  if (!nextStatus) return jsonError(400, "status é obrigatório.");
  if (!["paid", "canceled"].includes(nextStatus)) return jsonError(400, "status inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const [orderRows] = await conn.query<Array<RowDataPacket & { status: string }>>(
      "SELECT status FROM orders WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [orderId, tenantId],
    );
    const row = orderRows[0];
    if (!row) return { ok: false as const, error: "Pedido não encontrado." };
    const currentStatus = String(row.status) as "open" | "paid" | "canceled";
    if (!["open", "paid", "canceled"].includes(currentStatus)) {
      return { ok: false as const, error: "Status inválido do pedido." };
    }

    if (currentStatus === nextStatus) return { ok: true as const };
    if (currentStatus === "canceled") {
      return { ok: false as const, error: "Pedido já cancelado." };
    }
    if (currentStatus === "paid" && nextStatus === "canceled") {
      return { ok: false as const, error: "Pedido pago não pode ser cancelado." };
    }

    if (nextStatus === "paid" && currentStatus === "open") {
      const [items] = await conn.query<
        Array<RowDataPacket & { product_id: number; qty: number }>
      >(
        `
          SELECT product_id, qty
          FROM order_items
          WHERE order_id = ? AND tenant_id = ?
          ORDER BY id ASC
          FOR UPDATE
        `,
        [orderId, tenantId],
      );

      if (items.length === 0) {
        return { ok: false as const, error: "Pedido sem itens." };
      }

      const qtyByProductId = new Map<number, number>();
      for (const it of items) {
        const productId = Number(it.product_id);
        const qty = Math.trunc(Number(it.qty));
        qtyByProductId.set(productId, (qtyByProductId.get(productId) ?? 0) + qty);
      }

      const productIds = Array.from(qtyByProductId.keys());
      const placeholders = productIds.map(() => "?").join(",");
      const [productRows] = await conn.query<
        Array<RowDataPacket & { id: number; stock_qty: number; active: number }>
      >(
        `
          SELECT id, stock_qty, active
          FROM products
          WHERE tenant_id = ?
            AND id IN (${placeholders})
          FOR UPDATE
        `,
        [tenantId, ...productIds],
      );
      const byId = new Map<number, { stock_qty: number; active: number }>();
      for (const r of productRows) byId.set(Number(r.id), { stock_qty: Number(r.stock_qty), active: Number(r.active) });

      for (const [productId, qty] of qtyByProductId.entries()) {
        const p = byId.get(productId);
        if (!p || !p.active) return { ok: false as const, error: "Produto inativo ou não encontrado." };
        if (p.stock_qty < qty) return { ok: false as const, error: "Estoque insuficiente." };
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
            `Pedido ${orderId}`,
            -qty,
            previousStockQty,
            resultingStockQty,
            user.id,
          ],
        );
      }
    }

    await conn.execute<ResultSetHeader>(
      "UPDATE orders SET status = ? WHERE id = ? AND tenant_id = ?",
      [nextStatus, orderId, tenantId],
    );

    return { ok: true as const };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Pedido não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ order: { id: orderId } });
}
