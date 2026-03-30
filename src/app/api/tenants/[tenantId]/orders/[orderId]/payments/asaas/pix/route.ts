import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type OrderRow = RowDataPacket & {
  id: number;
  customer_id: number | null;
  status: "open" | "paid" | "canceled";
  total_cents: number;
};

type CustomerRow = RowDataPacket & {
  name: string;
  email: string | null;
  phone: string | null;
};

type PaymentSettingsRow = RowDataPacket & {
  payment_provider: "local_pix" | "asaas";
  asaas_api_key: string | null;
};

function formatDueDate(d: Date) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

async function asaasRequest<T>(
  url: string,
  apiKey: string,
  init: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; status: number; message: string }> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "content-type": "application/json",
      "access_token": apiKey,
      "user-agent": "BarberSaas/0.1",
      ...(init.headers ?? {}),
    },
  });

  const raw = await res.text();
  let json: unknown = null;
  if (raw) {
    try {
      json = JSON.parse(raw) as unknown;
    } catch {
      json = null;
    }
  }

  if (!res.ok) {
    const message =
      typeof (json as { errors?: Array<{ description?: string }> } | null)?.errors?.[0]
        ?.description === "string"
        ? (json as { errors: Array<{ description: string }> }).errors[0].description
        : `Asaas erro HTTP ${res.status}.`;
    return { ok: false, status: res.status, message };
  }

  return { ok: true, data: json as T };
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

  const baseUrl =
    process.env.ASAAS_API_BASE?.trim() || "https://sandbox.asaas.com/api/v3";

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const settings = await queryOne<PaymentSettingsRow>(
      conn,
      `
        SELECT payment_provider, asaas_api_key
        FROM tenant_payment_settings
        WHERE tenant_id = ?
        LIMIT 1
      `,
      [tenantId],
    );
    if (!settings || settings.payment_provider !== "asaas" || !settings.asaas_api_key) {
      return { ok: false as const, error: "Asaas não configurado." };
    }

    const order = await queryOne<OrderRow>(
      conn,
      `
        SELECT id, customer_id, status, total_cents
        FROM orders
        WHERE id = ? AND tenant_id = ?
        LIMIT 1
      `,
      [orderId, tenantId],
    );
    if (!order) return { ok: false as const, error: "Pedido não encontrado." };
    if (order.status !== "open") {
      return { ok: false as const, error: "Pedido não está aberto." };
    }
    if (!order.customer_id) {
      return { ok: false as const, error: "Pedido precisa de um cliente para cobrar no Asaas." };
    }

    const customer = await queryOne<CustomerRow>(
      conn,
      `
        SELECT name, email, phone
        FROM customers
        WHERE id = ? AND tenant_id = ?
        LIMIT 1
      `,
      [order.customer_id, tenantId],
    );
    if (!customer) return { ok: false as const, error: "Cliente não encontrado." };

    const asaasCustomerRes = await asaasRequest<{ id: string }>(
      `${baseUrl}/customers`,
      settings.asaas_api_key,
      {
        method: "POST",
        body: JSON.stringify({
          name: customer.name,
          email: customer.email ?? undefined,
          mobilePhone: customer.phone ?? undefined,
          externalReference: `tenant:${tenantId}:customer:${order.customer_id}`,
        }),
      },
    );
    if (!asaasCustomerRes.ok) {
      return { ok: false as const, error: asaasCustomerRes.message };
    }

    const value = Number((order.total_cents / 100).toFixed(2));
    const dueDate = formatDueDate(new Date());

    const asaasPaymentRes = await asaasRequest<{ id: string }>(
      `${baseUrl}/payments`,
      settings.asaas_api_key,
      {
        method: "POST",
        body: JSON.stringify({
          customer: asaasCustomerRes.data.id,
          billingType: "PIX",
          value,
          dueDate,
          description: `Pedido ${orderId}`,
          externalReference: `tenant:${tenantId}:order:${orderId}`,
        }),
      },
    );
    if (!asaasPaymentRes.ok) {
      return { ok: false as const, error: asaasPaymentRes.message };
    }

    const asaasPixRes = await asaasRequest<{
      encodedImage: string;
      payload: string;
      expirationDate: string;
    }>(`${baseUrl}/payments/${asaasPaymentRes.data.id}/pixQrCode`, settings.asaas_api_key, {
      method: "GET",
    });
    if (!asaasPixRes.ok) {
      return { ok: false as const, error: asaasPixRes.message };
    }

    await conn.execute<ResultSetHeader>(
      `
        INSERT INTO order_payments (tenant_id, order_id, method, status, amount_cents, txid, brcode)
        VALUES (?, ?, 'pix', 'generated', ?, ?, ?)
      `,
      [
        tenantId,
        orderId,
        order.total_cents,
        asaasPaymentRes.data.id,
        asaasPixRes.data.payload,
      ],
    );

    return {
      ok: true as const,
      paymentId: asaasPaymentRes.data.id,
      qr: asaasPixRes.data,
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Pedido não encontrado." || result.error === "Cliente não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({
    asaas: { paymentId: result.paymentId },
    pix: {
      encodedImage: result.qr.encodedImage,
      payload: result.qr.payload,
      expirationDate: result.qr.expirationDate,
    },
  });
}

