import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type ProductAlertRow = RowDataPacket & {
  id: number;
  name: string;
  sku: string | null;
  stock_qty: number;
  stock_min_qty: number | null;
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

    const params: unknown[] = [tenantId];
    let where =
      "tenant_id = ? AND stock_min_qty IS NOT NULL AND stock_qty <= stock_min_qty";

    if (activeFilter !== null) {
      where += " AND active = ?";
      params.push(activeFilter ? 1 : 0);
    } else {
      where += " AND active = 1";
    }

    if (q) {
      where += " AND (name LIKE ? OR sku LIKE ?)";
      params.push(`%${q}%`, `%${q}%`);
    }

    const [rows] = await conn.query<ProductAlertRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS id, name, sku, stock_qty, stock_min_qty
        FROM products
        WHERE ${where}
        ORDER BY (stock_min_qty - stock_qty) DESC, id ASC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    const alerts = rows.map((p) => {
      const stockMinQty = p.stock_min_qty === null ? null : Number(p.stock_min_qty);
      const stockQty = Number(p.stock_qty);
      return {
        productId: Number(p.id),
        name: String(p.name),
        sku: p.sku === null ? null : String(p.sku),
        stockQty,
        stockMinQty,
        missingQty: stockMinQty === null ? null : Math.max(0, stockMinQty - stockQty),
      };
    });

    return { ok: true as const, alerts, pagination: { total, limit, offset } };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : result.error === "Sem permissão." ? 403 : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ alerts: result.alerts, pagination: result.pagination });
}

