import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type WebhookBody = {
  event?: string;
  payment?: {
    id?: string;
    status?: string;
    value?: number;
    externalReference?: string | null;
  };
};

type OrderRow = RowDataPacket & {
  id: number;
  status: "open" | "paid" | "canceled";
  total_cents: number;
};

function parseExternalReference(ref: string) {
  const m = /^tenant:(\d+):order:(\d+)$/.exec(ref);
  if (!m) return null;
  const tenantId = Number(m[1]);
  const orderId = Number(m[2]);
  if (!Number.isFinite(tenantId) || !Number.isFinite(orderId)) return null;
  return { tenantId, orderId };
}

export async function POST(req: Request) {
  const expected = process.env.ASAAS_WEBHOOK_TOKEN ?? "";
  const got = req.headers.get("asaas-access-token") ?? "";
  if (!expected || got !== expected) return jsonError(401, "Token inválido.");

  const body = (await req.json().catch(() => ({}))) as WebhookBody;
  const event = body.event ?? "";
  const payment = body.payment;

  const paymentId = payment?.id;
  if (!paymentId) return jsonOk({ received: true });

  if (event !== "PAYMENT_RECEIVED" && event !== "PAYMENT_CONFIRMED") {
    return jsonOk({ received: true });
  }

  const externalRef = payment.externalReference ?? "";
  const parsed = externalRef ? parseExternalReference(externalRef) : null;
  if (!parsed) return jsonOk({ received: true });

  const result = await withTransaction(async (conn) => {
    const order = await queryOne<OrderRow>(
      conn,
      `
        SELECT id, status, total_cents
        FROM orders
        WHERE id = ? AND tenant_id = ?
        LIMIT 1
        FOR UPDATE
      `,
      [parsed.orderId, parsed.tenantId],
    );
    if (!order) return { ok: false as const, error: "Pedido não encontrado." };
    if (order.status === "paid") return { ok: true as const };
    if (order.status !== "open") return { ok: false as const, error: "Pedido não está aberto." };

    const valueCents =
      typeof payment.value === "number" && Number.isFinite(payment.value)
        ? Math.round(payment.value * 100)
        : null;
    if (valueCents === null) return { ok: false as const, error: "Valor inválido." };
    if (valueCents !== order.total_cents) return { ok: false as const, error: "Valor divergente." };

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
      [parsed.orderId, parsed.tenantId],
    );

    if (items.length === 0) return { ok: false as const, error: "Pedido sem itens." };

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
      [parsed.tenantId, ...productIds],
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
        [resultingStockQty, parsed.tenantId, productId],
      );

      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO stock_movements
            (tenant_id, product_id, action, reason, description, qty_delta, previous_stock_qty, resulting_stock_qty, occurred_at, created_by_user_id)
          VALUES
            (?, ?, 'out', 'sale', ?, ?, ?, ?, NOW(3), NULL)
        `,
        [
          parsed.tenantId,
          productId,
          `Pedido ${parsed.orderId} (Asaas)`,
          -qty,
          previousStockQty,
          resultingStockQty,
        ],
      );
    }

    await conn.execute<ResultSetHeader>(
      `
        UPDATE orders
        SET status = 'paid'
        WHERE id = ? AND tenant_id = ? AND status = 'open'
      `,
      [parsed.orderId, parsed.tenantId],
    );

    await conn.execute<ResultSetHeader>(
      `
        UPDATE order_payments
        SET status = 'paid'
        WHERE tenant_id = ?
          AND order_id = ?
          AND method = 'pix'
          AND txid = ?
          AND status != 'canceled'
      `,
      [parsed.tenantId, parsed.orderId, paymentId],
    );

    return { ok: true as const };
  });

  if (!result.ok) return jsonOk({ received: true });
  return jsonOk({ received: true });
}
