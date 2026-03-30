import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type StockMovementAction = "in" | "out" | "set";
type StockMovementReason =
  | "purchase"
  | "loss"
  | "correction"
  | "return"
  | "sale"
  | "other";

type CreateStockMovementBody = {
  productId?: number;
  action?: StockMovementAction;
  qty?: number;
  stockQty?: number;
  reason?: StockMovementReason | null;
  description?: string | null;
  occurredAt?: string;
};

type StockMovementRow = RowDataPacket & {
  id: number;
  product_id: number;
  action: StockMovementAction;
  reason: StockMovementReason | null;
  description: string | null;
  qty_delta: number;
  previous_stock_qty: number;
  resulting_stock_qty: number;
  occurred_at: Date;
  created_at: Date;
};

type ProductRow = RowDataPacket & { id: number; stock_qty: number };

function parseDateTime(value: string): Date | null {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
}

function parseReason(value: unknown): StockMovementReason | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (
    value === "purchase" ||
    value === "loss" ||
    value === "correction" ||
    value === "return" ||
    value === "sale" ||
    value === "other"
  ) {
    return value;
  }
  return undefined;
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
  const productIdRaw = url.searchParams.get("productId");
  const startRaw = url.searchParams.get("start");
  const endRaw = url.searchParams.get("end");
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");

  const productId = productIdRaw ? Number(productIdRaw) : null;
  if (productIdRaw && !Number.isFinite(productId)) return jsonError(400, "productId inválido.");

  const start = startRaw ? parseDateTime(startRaw) : null;
  const end = endRaw ? parseDateTime(endRaw) : null;
  if (startRaw && !start) return jsonError(400, "start inválido.");
  if (endRaw && !end) return jsonError(400, "end inválido.");

  let limit = Number(limitRaw ?? "50");
  if (!Number.isFinite(limit) || limit < 1 || limit > 200) limit = 50;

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

    const where: string[] = ["tenant_id = ?"];
    const params: Array<number | string | Date> = [tenantId];

    if (productId !== null) {
      where.push("product_id = ?");
      params.push(productId);
    }
    if (start) {
      where.push("occurred_at >= ?");
      params.push(start);
    }
    if (end) {
      where.push("occurred_at <= ?");
      params.push(end);
    }

    const [rows] = await conn.query<StockMovementRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS
          id, product_id, action, reason, description, qty_delta,
          previous_stock_qty, resulting_stock_qty,
          occurred_at, created_at
        FROM stock_movements
        WHERE ${where.join(" AND ")}
        ORDER BY occurred_at DESC, id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    return {
      ok: true as const,
      movements: rows.map((r) => ({
        id: Number(r.id),
        productId: Number(r.product_id),
        action: r.action,
        reason: r.reason,
        description: r.description,
        qtyDelta: Number(r.qty_delta),
        previousStockQty: Number(r.previous_stock_qty),
        resultingStockQty: Number(r.resulting_stock_qty),
        occurredAt: r.occurred_at,
        createdAt: r.created_at,
      })),
      pagination: { total, limit, offset },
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

  return jsonOk({ movements: result.movements, pagination: result.pagination });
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

  const body = (await req.json().catch(() => ({}))) as CreateStockMovementBody;
  const productIdRaw = body.productId;
  const action = body.action;
  const qtyRaw = body.qty;
  const stockQtyRaw = body.stockQty;
  const reason = parseReason(body.reason);
  const description =
    body.description !== undefined ? (body.description?.trim() || null) : null;
  const occurredAtRaw = body.occurredAt?.trim();
  const occurredAt = occurredAtRaw ? parseDateTime(occurredAtRaw) : new Date();

  const productId = Number(productIdRaw);
  if (!Number.isFinite(productId)) return jsonError(400, "productId inválido.");
  if (action !== "in" && action !== "out" && action !== "set") {
    return jsonError(400, "action inválido.");
  }
  if (reason === undefined) return jsonError(400, "reason inválido.");
  if (description && description.length > 255) return jsonError(400, "description muito longo.");
  if (!occurredAt) return jsonError(400, "occurredAt inválido.");

  if (action === "set") {
    if (
      typeof stockQtyRaw !== "number" ||
      !Number.isFinite(stockQtyRaw) ||
      stockQtyRaw < 0
    ) {
      return jsonError(400, "stockQty inválido.");
    }
  } else {
    if (typeof qtyRaw !== "number" || !Number.isFinite(qtyRaw) || qtyRaw <= 0) {
      return jsonError(400, "qty inválido.");
    }
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const product = await queryOne<ProductRow>(
      conn,
      "SELECT id, stock_qty FROM products WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [productId, tenantId],
    );
    if (!product) return { ok: false as const, error: "Produto não encontrado." };

    const previousStockQty = Number(product.stock_qty);
    let qtyDelta = 0;
    let resultingStockQty = previousStockQty;

    if (action === "set") {
      const target = Math.trunc(stockQtyRaw as number);
      qtyDelta = target - previousStockQty;
      resultingStockQty = target;
    } else if (action === "in") {
      const qty = Math.trunc(qtyRaw as number);
      qtyDelta = qty;
      resultingStockQty = previousStockQty + qty;
    } else {
      const qty = Math.trunc(qtyRaw as number);
      qtyDelta = -qty;
      resultingStockQty = previousStockQty - qty;
    }

    if (resultingStockQty < 0) return { ok: false as const, error: "Estoque insuficiente." };

    await conn.execute<ResultSetHeader>(
      "UPDATE products SET stock_qty = ? WHERE id = ? AND tenant_id = ?",
      [resultingStockQty, productId, tenantId],
    );

    const [res] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO stock_movements
          (tenant_id, product_id, action, reason, description, qty_delta, previous_stock_qty, resulting_stock_qty, occurred_at, created_by_user_id)
        VALUES
          (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        tenantId,
        productId,
        action,
        reason,
        description,
        qtyDelta,
        previousStockQty,
        resultingStockQty,
        occurredAt,
        user.id,
      ],
    );

    return {
      ok: true as const,
      id: Number(res.insertId),
      resultingStockQty,
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Produto não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk(
    { movement: { id: result.id, resultingStockQty: result.resultingStockQty } },
    201,
  );
}

