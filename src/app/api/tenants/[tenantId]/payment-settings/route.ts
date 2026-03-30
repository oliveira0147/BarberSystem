import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type PutBody = {
  provider?: "local_pix" | "asaas";
  pixKey?: string | null;
  merchantName?: string | null;
  merchantCity?: string | null;
  asaasApiKey?: string | null;
};

type SettingsRow = RowDataPacket & {
  payment_provider: "local_pix" | "asaas";
  pix_key: string | null;
  merchant_name: string | null;
  merchant_city: string | null;
  asaas_api_key: string | null;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");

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

    const row = await queryOne<SettingsRow>(
      conn,
      `
        SELECT payment_provider, pix_key, merchant_name, merchant_city, asaas_api_key
        FROM tenant_payment_settings
        WHERE tenant_id = ?
        LIMIT 1
      `,
      [tenantId],
    );

    const settings = {
      provider: row?.payment_provider ?? "local_pix",
      pixKey: row?.pix_key ?? null,
      merchantName: row?.merchant_name ?? null,
      merchantCity: row?.merchant_city ?? null,
      hasAsaasApiKey: !!row?.asaas_api_key,
    };

    return { ok: true as const, settings };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ settings: result.settings });
}

export async function PUT(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PutBody;
  const provider = body.provider;
  const pixKey = body.pixKey !== undefined ? (body.pixKey?.trim() || null) : undefined;
  const merchantName =
    body.merchantName !== undefined ? (body.merchantName?.trim() || null) : undefined;
  const merchantCity =
    body.merchantCity !== undefined ? (body.merchantCity?.trim() || null) : undefined;
  const asaasApiKey =
    body.asaasApiKey !== undefined ? (body.asaasApiKey?.trim() || null) : undefined;

  if (provider !== undefined && provider !== "local_pix" && provider !== "asaas") {
    return jsonError(400, "provider inválido.");
  }

  if (pixKey !== undefined && pixKey !== null && pixKey.length < 2) {
    return jsonError(400, "pixKey inválida.");
  }
  if (merchantName !== undefined && merchantName !== null && merchantName.length < 2) {
    return jsonError(400, "merchantName inválido.");
  }
  if (merchantCity !== undefined && merchantCity !== null && merchantCity.length < 2) {
    return jsonError(400, "merchantCity inválido.");
  }
  if (asaasApiKey !== undefined && asaasApiKey !== null && asaasApiKey.length < 20) {
    return jsonError(400, "asaasApiKey inválida.");
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { tenant_id: number }>(
      conn,
      "SELECT tenant_id FROM tenant_payment_settings WHERE tenant_id = ? LIMIT 1",
      [tenantId],
    );

    if (!exists) {
      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO tenant_payment_settings (tenant_id, payment_provider, pix_key, merchant_name, merchant_city, asaas_api_key)
          VALUES (?, ?, ?, ?, ?, ?)
        `,
        [
          tenantId,
          provider ?? "local_pix",
          pixKey ?? null,
          merchantName ?? null,
          merchantCity ?? null,
          asaasApiKey ?? null,
        ],
      );
    } else {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE tenant_payment_settings
          SET
            payment_provider = COALESCE(?, payment_provider),
            pix_key = COALESCE(?, pix_key),
            merchant_name = COALESCE(?, merchant_name),
            merchant_city = COALESCE(?, merchant_city),
            asaas_api_key = COALESCE(?, asaas_api_key)
          WHERE tenant_id = ?
        `,
        [
          provider ?? null,
          pixKey ?? null,
          merchantName ?? null,
          merchantCity ?? null,
          asaasApiKey ?? null,
          tenantId,
        ],
      );
    }

    return { ok: true as const };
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

  return jsonOk({ ok: true });
}
