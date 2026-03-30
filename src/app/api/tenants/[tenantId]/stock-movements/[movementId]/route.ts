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

type StockMovementRow = RowDataPacket & {
  id: number;
  tenant_id: number;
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

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; movementId: string }> },
) {
  const { tenantId: tenantIdRaw, movementId: movementIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const movementId = Number(movementIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(movementId)) return jsonError(400, "movementId inválido.");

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

    const m = await queryOne<StockMovementRow>(
      conn,
      `
        SELECT
          id, tenant_id, product_id, action, reason, description, qty_delta,
          previous_stock_qty, resulting_stock_qty,
          occurred_at, created_at
        FROM stock_movements
        WHERE id = ? AND tenant_id = ?
        LIMIT 1
      `,
      [movementId, tenantId],
    );
    if (!m) return { ok: false as const, error: "Movimentação não encontrada." };

    return {
      ok: true as const,
      movement: {
        id: Number(m.id),
        productId: Number(m.product_id),
        action: m.action,
        reason: m.reason,
        description: m.description,
        qtyDelta: Number(m.qty_delta),
        previousStockQty: Number(m.previous_stock_qty),
        resultingStockQty: Number(m.resulting_stock_qty),
        occurredAt: m.occurred_at,
        createdAt: m.created_at,
      },
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Movimentação não encontrada."
            ? 404
            : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ movement: result.movement });
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; movementId: string }> },
) {
  const { tenantId: tenantIdRaw, movementId: movementIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const movementId = Number(movementIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(movementId)) return jsonError(400, "movementId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const m = await queryOne<StockMovementRow>(
      conn,
      `
        SELECT
          id, tenant_id, product_id, qty_delta
        FROM stock_movements
        WHERE id = ? AND tenant_id = ?
        FOR UPDATE
      `,
      [movementId, tenantId],
    );
    if (!m) return { ok: false as const, error: "Movimentação não encontrada." };

    const product = await queryOne<ProductRow>(
      conn,
      "SELECT id, stock_qty FROM products WHERE id = ? AND tenant_id = ? FOR UPDATE",
      [m.product_id, tenantId],
    );
    if (!product) return { ok: false as const, error: "Produto não encontrado." };

    const currentStockQty = Number(product.stock_qty);
    const delta = Number(m.qty_delta);
    const reverted = currentStockQty - delta;
    if (reverted < 0) return { ok: false as const, error: "Não é possível reverter. Estoque ficaria negativo." };

    await conn.execute<ResultSetHeader>(
      "UPDATE products SET stock_qty = ? WHERE id = ? AND tenant_id = ?",
      [reverted, m.product_id, tenantId],
    );

    await conn.execute<ResultSetHeader>(
      "DELETE FROM stock_movements WHERE id = ? AND tenant_id = ?",
      [movementId, tenantId],
    );

    return { ok: true as const, revertedStockQty: reverted };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Movimentação não encontrada." || result.error === "Produto não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ ok: true, revertedStockQty: result.revertedStockQty });
}

