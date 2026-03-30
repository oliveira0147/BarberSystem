import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CreateCustomerBody = {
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

  let limit = Number(limitRaw ?? "20");
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;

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
    let where = "tenant_id = ?";
    if (q) {
      where += " AND (name LIKE ? OR phone LIKE ?)";
      params.push(`%${q}%`, `%${q}%`);
    }

    const [rows] = await conn.query<CustomerRow[]>(
      `
        SELECT SQL_CALC_FOUND_ROWS id, name, phone, email, created_at
        FROM customers
        WHERE ${where}
        ORDER BY id DESC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    const customers = rows.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      createdAt: c.created_at,
    }));

    return { ok: true as const, customers, pagination: { total, limit, offset } };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ customers: result.customers, pagination: result.pagination });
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

  const body = (await req.json().catch(() => ({}))) as CreateCustomerBody;
  const name = body.name?.trim();
  const phone = body.phone?.trim() || null;
  const email = body.email?.trim() || null;

  if (!name) return jsonError(400, "name é obrigatório.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    try {
      const [res] = await conn.execute<ResultSetHeader>(
        "INSERT INTO customers (tenant_id, name, phone, email) VALUES (?, ?, ?, ?)",
        [tenantId, name, phone, email],
      );
      return { ok: true as const, id: Number(res.insertId) };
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
          : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ customer: { id: result.id } }, 201);
}
