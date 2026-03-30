import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { queryOne, withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

type CreateExpenseBody = {
  categoryId?: number | null;
  description?: string;
  amountCents?: number;
  occurredAt?: string;
  isRecurring?: boolean;
  installmentsCount?: number;
};

type ExpenseRow = RowDataPacket & {
  id: number;
  category_id: number | null;
  category_name: string | null;
  description: string;
  is_recurring?: number;
  installments_count?: number | null;
  amount_cents: number;
  occurred_at: Date;
  created_at: Date;
};

function parseDate(value: string): Date | null {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d;
}

async function ensureExpensesColumns(conn: PoolConnection) {
  const ensure = async (sql: string) => {
    try {
      await conn.execute(sql);
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).toLowerCase();
      if (msg.includes("duplicate column") || msg.includes("already exists")) return;
      throw e;
    }
  };
  await ensure("ALTER TABLE expenses ADD COLUMN is_recurring TINYINT(1) NOT NULL DEFAULT 0");
  await ensure("ALTER TABLE expenses ADD COLUMN installments_count INT NULL");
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
  const categoryIdRaw = url.searchParams.get("categoryId");
  const startRaw = url.searchParams.get("start");
  const endRaw = url.searchParams.get("end");

  let limit = Number(limitRaw ?? "20");
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;

  let offset = Number(offsetRaw ?? "0");
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const categoryId =
    categoryIdRaw !== null && categoryIdRaw !== ""
      ? Number(categoryIdRaw)
      : null;
  if (categoryId !== null && !Number.isFinite(categoryId)) {
    return jsonError(400, "categoryId inválido.");
  }

  const start = startRaw ? parseDate(startRaw) : null;
  const end = endRaw ? parseDate(endRaw) : null;
  if (startRaw && !start) return jsonError(400, "start inválido.");
  if (endRaw && !end) return jsonError(400, "end inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const params: unknown[] = [tenantId];
    let where = "e.tenant_id = ?";

    if (categoryId !== null) {
      where += " AND e.category_id = ?";
      params.push(categoryId);
    }
    if (q) {
      where += " AND e.description LIKE ?";
      params.push(`%${q}%`);
    }
    if (start) {
      where += " AND e.occurred_at >= ?";
      params.push(start);
    }
    if (end) {
      where += " AND e.occurred_at <= ?";
      params.push(end);
    }

    let rows: ExpenseRow[];
    try {
      const [r] = await conn.query<ExpenseRow[]>(
        `
          SELECT SQL_CALC_FOUND_ROWS
            e.id, e.category_id, c.name AS category_name,
            e.description, e.is_recurring, e.installments_count,
            e.amount_cents, e.occurred_at, e.created_at
          FROM expenses e
          LEFT JOIN expense_categories c ON c.id = e.category_id
          WHERE ${where}
          ORDER BY e.occurred_at DESC, e.id DESC
          LIMIT ? OFFSET ?
        `,
        [...params, limit, offset],
      );
      rows = r;
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).toLowerCase();
      if (!msg.includes("unknown column")) throw e;
      if (msg.includes("installments_count") && !msg.includes("is_recurring")) {
        const [r] = await conn.query<ExpenseRow[]>(
          `
            SELECT SQL_CALC_FOUND_ROWS
              e.id, e.category_id, c.name AS category_name,
              e.description, e.is_recurring,
              e.amount_cents, e.occurred_at, e.created_at
            FROM expenses e
            LEFT JOIN expense_categories c ON c.id = e.category_id
            WHERE ${where}
            ORDER BY e.occurred_at DESC, e.id DESC
            LIMIT ? OFFSET ?
          `,
          [...params, limit, offset],
        );
        rows = r;
      } else if (msg.includes("is_recurring") && !msg.includes("installments_count")) {
        const [r] = await conn.query<ExpenseRow[]>(
          `
            SELECT SQL_CALC_FOUND_ROWS
              e.id, e.category_id, c.name AS category_name,
              e.description, e.installments_count,
              e.amount_cents, e.occurred_at, e.created_at
            FROM expenses e
            LEFT JOIN expense_categories c ON c.id = e.category_id
            WHERE ${where}
            ORDER BY e.occurred_at DESC, e.id DESC
            LIMIT ? OFFSET ?
          `,
          [...params, limit, offset],
        );
        rows = r;
      } else {
        const [r] = await conn.query<ExpenseRow[]>(
          `
            SELECT SQL_CALC_FOUND_ROWS
              e.id, e.category_id, c.name AS category_name,
              e.description, e.amount_cents, e.occurred_at, e.created_at
            FROM expenses e
            LEFT JOIN expense_categories c ON c.id = e.category_id
            WHERE ${where}
            ORDER BY e.occurred_at DESC, e.id DESC
            LIMIT ? OFFSET ?
          `,
          [...params, limit, offset],
        );
        rows = r;
      }
    }

    const [[countRow]] = await conn.query<Array<RowDataPacket & { "FOUND_ROWS()": number }>>(
      "SELECT FOUND_ROWS()",
    );
    const total = Number(countRow["FOUND_ROWS()"] ?? 0);

    return {
      ok: true as const,
      expenses: rows.map((r) => ({
        id: Number(r.id),
        categoryId: r.category_id === null ? null : Number(r.category_id),
        categoryName: r.category_name === null ? null : String(r.category_name),
        description: String(r.description),
        isRecurring: Boolean(r.is_recurring),
        installmentsCount:
          r.installments_count === undefined || r.installments_count === null ? null : Number(r.installments_count),
        amountCents: Number(r.amount_cents),
        occurredAt: r.occurred_at,
        createdAt: r.created_at,
      })),
      pagination: { total, limit, offset },
    };
  });

  if (!result.ok) {
    const status = result.error === "Sessão inválida." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ expenses: result.expenses, pagination: result.pagination });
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

  const body = (await req.json().catch(() => ({}))) as CreateExpenseBody;
  const description = body.description?.trim();
  const amountCentsRaw = body.amountCents;
  const categoryIdRaw = body.categoryId;
  const occurredAt = body.occurredAt ? parseDate(body.occurredAt) : new Date();
  const isRecurringRaw = body.isRecurring;
  const installmentsCountRaw = body.installmentsCount;

  if (!description) return jsonError(400, "description é obrigatório.");
  if (description.length > 255) return jsonError(400, "description muito longo.");
  if (typeof amountCentsRaw !== "number" || !Number.isFinite(amountCentsRaw) || amountCentsRaw <= 0) {
    return jsonError(400, "amountCents inválido.");
  }
  if (!occurredAt) return jsonError(400, "occurredAt inválido.");
  if (isRecurringRaw !== undefined && typeof isRecurringRaw !== "boolean") {
    return jsonError(400, "isRecurring inválido.");
  }
  if (installmentsCountRaw !== undefined && (typeof installmentsCountRaw !== "number" || !Number.isFinite(installmentsCountRaw))) {
    return jsonError(400, "installmentsCount inválido.");
  }

  const amountCents = Math.trunc(amountCentsRaw);
  const categoryId = categoryIdRaw === undefined ? undefined : categoryIdRaw === null ? null : Number(categoryIdRaw);
  if (categoryId !== undefined && categoryId !== null && !Number.isFinite(categoryId)) {
    return jsonError(400, "categoryId inválido.");
  }
  const isRecurring = Boolean(isRecurringRaw);
  const installmentsCount =
    installmentsCountRaw === undefined
      ? undefined
      : installmentsCountRaw === null
        ? null
        : Math.trunc(installmentsCountRaw);
  if (installmentsCount !== undefined && installmentsCount !== null && installmentsCount < 2) {
    return jsonError(400, "installmentsCount inválido.");
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    if (categoryId !== undefined && categoryId !== null) {
      const exists = await queryOne<RowDataPacket & { id: number }>(
        conn,
        "SELECT id FROM expense_categories WHERE id = ? AND tenant_id = ? LIMIT 1",
        [categoryId, tenantId],
      );
      if (!exists) return { ok: false as const, error: "Categoria não encontrada." };
    }

    let res: ResultSetHeader;
    try {
      const [r] = await conn.execute<ResultSetHeader>(
        `
          INSERT INTO expenses (tenant_id, category_id, description, is_recurring, installments_count, amount_cents, occurred_at, created_by_user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `,
        [tenantId, categoryId ?? null, description, isRecurring ? 1 : 0, installmentsCount ?? null, amountCents, occurredAt, user.id],
      );
      res = r;
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).toLowerCase();
      if (!msg.includes("unknown column")) throw e;
      try {
        await ensureExpensesColumns(conn);
      } catch {
        return { ok: false as const, error: "Parcelas não disponível no banco. Adicione a coluna expenses.installments_count." };
      }
      try {
        const [r2] = await conn.execute<ResultSetHeader>(
          `
            INSERT INTO expenses (tenant_id, category_id, description, is_recurring, installments_count, amount_cents, occurred_at, created_by_user_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [tenantId, categoryId ?? null, description, isRecurring ? 1 : 0, installmentsCount ?? null, amountCents, occurredAt, user.id],
        );
        res = r2;
      } catch {
        return { ok: false as const, error: "Parcelas não disponível no banco. Adicione a coluna expenses.installments_count." };
      }
    }

    return { ok: true as const, id: Number(res.insertId) };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Categoria não encontrada."
            ? 404
            : result.error === "Recorrência não disponível no banco. Adicione a coluna expenses.is_recurring." ||
                result.error === "Parcelas não disponível no banco. Adicione a coluna expenses.installments_count."
              ? 400
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ expense: { id: result.id } }, 201);
}
