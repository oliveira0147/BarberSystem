import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type PatchCustomerBody = {
  name?: string;
  phone?: string | null;
  email?: string | null;
};

type CustomerRow = RowDataPacket & {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  created_at: Date;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; customerId: string }> },
) {
  const { tenantId: tenantIdRaw, customerId: customerIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const customerId = Number(customerIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(customerId)) return jsonError(400, "customerId inválido.");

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

    const row = await queryOne<CustomerRow>(
      conn,
      "SELECT id, name, phone, email, created_at FROM customers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [customerId, tenantId],
    );
    if (!row) return { ok: false as const, error: "Cliente não encontrado." };

    return {
      ok: true as const,
      customer: {
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email,
        createdAt: row.created_at,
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

  return jsonOk({ customer: result.customer });
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; customerId: string }> },
) {
  const { tenantId: tenantIdRaw, customerId: customerIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const customerId = Number(customerIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(customerId)) return jsonError(400, "customerId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchCustomerBody;
  const name = body.name !== undefined ? body.name?.trim() : undefined;
  const phone = body.phone !== undefined ? (body.phone?.trim() || null) : undefined;
  const email = body.email !== undefined ? (body.email?.trim() || null) : undefined;

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM customers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [customerId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Cliente não encontrado." };

    try {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE customers
          SET
            name = COALESCE(?, name),
            phone = COALESCE(?, phone),
            email = COALESCE(?, email)
          WHERE id = ? AND tenant_id = ?
        `,
        [name ?? null, phone ?? null, email ?? null, customerId, tenantId],
      );
      return { ok: true as const };
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      if (msg.toLowerCase().includes("uq_customers_tenant_phone")) {
        return { ok: false as const, error: "Telefone já cadastrado." };
      }
      throw e;
    }
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Telefone já cadastrado."
            ? 409
            : 404;
    return jsonError(status, result.error);
  }

  return jsonOk({ customer: { id: customerId } });
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; customerId: string }> },
) {
  const { tenantId: tenantIdRaw, customerId: customerIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const customerId = Number(customerIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(customerId)) return jsonError(400, "customerId inválido.");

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

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM customers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [customerId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Cliente não encontrado." };

    try {
      await conn.execute<ResultSetHeader>(
        "DELETE FROM customers WHERE id = ? AND tenant_id = ?",
        [customerId, tenantId],
      );
      return { ok: true as const };
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e);
      if (msg.toLowerCase().includes("foreign key constraint")) {
        return { ok: false as const, error: "Cliente possui agendamentos." };
      }
      throw e;
    }
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Cliente possui agendamentos."
            ? 409
            : 404;
    return jsonError(status, result.error);
  }

  return jsonOk({ ok: true });
}

