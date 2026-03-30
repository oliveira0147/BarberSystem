import type { RowDataPacket, ResultSetHeader } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";
import { buildPixBRCode } from "@/lib/pix";

export const runtime = "nodejs";

type OrderRow = RowDataPacket & { id: number; status: string; total_cents: number };
type SettingsRow = RowDataPacket & {
  pix_key: string | null;
  merchant_name: string | null;
  merchant_city: string | null;
};

function genTxid(orderId: number) {
  return `ORD${orderId}`.slice(0, 25);
}

export async function POST(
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

    const order = await queryOne<OrderRow>(
      conn,
      "SELECT id, status, total_cents FROM orders WHERE id = ? AND tenant_id = ? LIMIT 1",
      [orderId, tenantId],
    );
    if (!order) return { ok: false as const, error: "Pedido não encontrado." };
    if (order.status !== "open") {
      return { ok: false as const, error: "Pedido não está aberto." };
    }

    const settings = await queryOne<SettingsRow>(
      conn,
      `
        SELECT pix_key, merchant_name, merchant_city
        FROM tenant_payment_settings
        WHERE tenant_id = ?
        LIMIT 1
      `,
      [tenantId],
    );
    if (!settings || !settings.pix_key || !settings.merchant_name || !settings.merchant_city) {
      return { ok: false as const, error: "Configuração PIX ausente." };
    }

    const txid = genTxid(orderId);
    const brcode = buildPixBRCode({
      pixKey: settings.pix_key,
      merchantName: settings.merchant_name,
      merchantCity: settings.merchant_city,
      txid,
      amountCents: Number(order.total_cents),
    });

    await conn.execute<ResultSetHeader>(
      `
        INSERT INTO order_payments (tenant_id, order_id, method, status, amount_cents, txid, brcode)
        VALUES (?, ?, 'pix', 'generated', ?, ?, ?)
      `,
      [tenantId, orderId, order.total_cents, txid, brcode],
    );

    return { ok: true as const, brcode, txid };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Pedido não encontrado." || result.error === "Configuração PIX ausente."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ pix: { brcode: result.brcode, txid: result.txid } });
}

