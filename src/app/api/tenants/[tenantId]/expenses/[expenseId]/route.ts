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

type ExpenseRow = RowDataPacket & {
  id: number;
  category_id: number | null;
  description: string;
  is_recurring?: number;
  installments_count?: number | null;
  amount_cents: number;
  occurred_at: Date;
  created_at: Date;
};

type PatchExpenseBody = {
  categoryId?: number | null;
  description?: string;
  isRecurring?: boolean;
  installmentsCount?: number | null;
  amountCents?: number;
  occurredAt?: string;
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
  ctx: { params: Promise<{ tenantId: string; expenseId: string }> },
) {
  const { tenantId: tenantIdRaw, expenseId: expenseIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const expenseId = Number(expenseIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(expenseId)) return jsonError(400, "expenseId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    let e: ExpenseRow | null = null;
    try {
      e = await queryOne<ExpenseRow>(
        conn,
        `
          SELECT id, category_id, description, is_recurring, installments_count, amount_cents, occurred_at, created_at
          FROM expenses
          WHERE id = ? AND tenant_id = ?
          LIMIT 1
        `,
        [expenseId, tenantId],
      );
    } catch (err) {
      const msg = String(err instanceof Error ? err.message : err).toLowerCase();
      if (!msg.includes("unknown column")) throw err;
      if (msg.includes("installments_count") && !msg.includes("is_recurring")) {
        e = await queryOne<ExpenseRow>(
          conn,
          `
            SELECT id, category_id, description, is_recurring, amount_cents, occurred_at, created_at
            FROM expenses
            WHERE id = ? AND tenant_id = ?
            LIMIT 1
          `,
          [expenseId, tenantId],
        );
      } else if (msg.includes("is_recurring") && !msg.includes("installments_count")) {
        e = await queryOne<ExpenseRow>(
          conn,
          `
            SELECT id, category_id, description, installments_count, amount_cents, occurred_at, created_at
            FROM expenses
            WHERE id = ? AND tenant_id = ?
            LIMIT 1
          `,
          [expenseId, tenantId],
        );
      } else {
        e = await queryOne<ExpenseRow>(
          conn,
          `
            SELECT id, category_id, description, amount_cents, occurred_at, created_at
            FROM expenses
            WHERE id = ? AND tenant_id = ?
            LIMIT 1
          `,
          [expenseId, tenantId],
        );
      }
    }
    if (!e) return { ok: false as const, error: "Despesa não encontrada." };

    return {
      ok: true as const,
      expense: {
        id: Number(e.id),
        categoryId: e.category_id === null ? null : Number(e.category_id),
        description: String(e.description),
        isRecurring: Boolean(e.is_recurring),
        installmentsCount:
          e.installments_count === undefined || e.installments_count === null ? null : Number(e.installments_count),
        amountCents: Number(e.amount_cents),
        occurredAt: e.occurred_at,
        createdAt: e.created_at,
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

  return jsonOk({ expense: result.expense });
}

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; expenseId: string }> },
) {
  const { tenantId: tenantIdRaw, expenseId: expenseIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const expenseId = Number(expenseIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(expenseId)) return jsonError(400, "expenseId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PatchExpenseBody;
  const description = body.description !== undefined ? body.description?.trim() : undefined;
  const isRecurringRaw = body.isRecurring;
  const installmentsCountRaw = body.installmentsCount;
  const amountCentsRaw = body.amountCents;
  const occurredAtRaw = body.occurredAt;
  const occurredAt =
    occurredAtRaw !== undefined
      ? (() => {
          const t = occurredAtRaw.trim();
          if (!t) return null;
          return parseDate(t);
        })()
      : undefined;
  const categoryIdRaw = body.categoryId;

  if (description !== undefined) {
    if (!description) return jsonError(400, "description inválido.");
    if (description.length > 255) return jsonError(400, "description muito longo.");
  }
  if (isRecurringRaw !== undefined && typeof isRecurringRaw !== "boolean") {
    return jsonError(400, "isRecurring inválido.");
  }
  if (installmentsCountRaw !== undefined && installmentsCountRaw !== null && (typeof installmentsCountRaw !== "number" || !Number.isFinite(installmentsCountRaw))) {
    return jsonError(400, "installmentsCount inválido.");
  }
  if (amountCentsRaw !== undefined && (typeof amountCentsRaw !== "number" || !Number.isFinite(amountCentsRaw) || amountCentsRaw <= 0)) {
    return jsonError(400, "amountCents inválido.");
  }
  if (occurredAtRaw !== undefined && occurredAt === null) return jsonError(400, "occurredAt inválido.");
  if (occurredAtRaw !== undefined && occurredAtRaw.trim() && !occurredAt) return jsonError(400, "occurredAt inválido.");

  const amountCents = amountCentsRaw !== undefined ? Math.trunc(amountCentsRaw) : undefined;
  const categoryId = categoryIdRaw === undefined ? undefined : categoryIdRaw === null ? null : Number(categoryIdRaw);
  if (categoryId !== undefined && categoryId !== null && !Number.isFinite(categoryId)) {
    return jsonError(400, "categoryId inválido.");
  }
  const isRecurring = isRecurringRaw !== undefined ? Boolean(isRecurringRaw) : undefined;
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

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM expenses WHERE id = ? AND tenant_id = ? LIMIT 1",
      [expenseId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Despesa não encontrada." };

    if (categoryId !== undefined && categoryId !== null) {
      const cat = await queryOne<RowDataPacket & { id: number }>(
        conn,
        "SELECT id FROM expense_categories WHERE id = ? AND tenant_id = ? LIMIT 1",
        [categoryId, tenantId],
      );
      if (!cat) return { ok: false as const, error: "Categoria não encontrada." };
    }

    const setClauses: string[] = [];
    const values: Array<string | number | Date | null> = [];
    if (categoryId !== undefined) {
      setClauses.push("category_id = ?");
      values.push(categoryId);
    }
    if (description !== undefined) {
      setClauses.push("description = ?");
      values.push(description);
    }
    if (amountCents !== undefined) {
      setClauses.push("amount_cents = ?");
      values.push(amountCents);
    }
    if (isRecurring !== undefined) {
      setClauses.push("is_recurring = ?");
      values.push(isRecurring ? 1 : 0);
    }
    if (installmentsCount !== undefined) {
      setClauses.push("installments_count = ?");
      values.push(installmentsCount);
    }
    if (occurredAt !== undefined) {
      setClauses.push("occurred_at = ?");
      values.push(occurredAt);
    }
    if (!setClauses.length) return { ok: false as const, error: "Nenhum campo para atualizar." };

    try {
      await conn.execute<ResultSetHeader>(
        `UPDATE expenses SET ${setClauses.join(", ")} WHERE id = ? AND tenant_id = ?`,
        [...values, expenseId, tenantId],
      );
    } catch (e) {
      const msg = String(e instanceof Error ? e.message : e).toLowerCase();
      if (!msg.includes("unknown column")) throw e;
      if (!msg.includes("is_recurring") && !msg.includes("installments_count")) throw e;
      try {
        await ensureExpensesColumns(conn);
      } catch {
        return { ok: false as const, error: "Parcelas não disponível no banco. Adicione a coluna expenses.installments_count." };
      }
      try {
        await conn.execute<ResultSetHeader>(
          `UPDATE expenses SET ${setClauses.join(", ")} WHERE id = ? AND tenant_id = ?`,
          [...values, expenseId, tenantId],
        );
      } catch {
        return { ok: false as const, error: "Parcelas não disponível no banco. Adicione a coluna expenses.installments_count." };
      }
    }

    return { ok: true as const };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Nenhum campo para atualizar."
            ? 400
          : result.error === "Recorrência não disponível no banco. Adicione a coluna expenses.is_recurring." ||
              result.error === "Parcelas não disponível no banco. Adicione a coluna expenses.installments_count."
            ? 400
          : result.error === "Despesa não encontrada." || result.error === "Categoria não encontrada."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ expense: { id: expenseId } });
}

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; expenseId: string }> },
) {
  const { tenantId: tenantIdRaw, expenseId: expenseIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const expenseId = Number(expenseIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(expenseId)) return jsonError(400, "expenseId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager"]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM expenses WHERE id = ? AND tenant_id = ? LIMIT 1",
      [expenseId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Despesa não encontrada." };

    await conn.execute<ResultSetHeader>(
      "DELETE FROM expenses WHERE id = ? AND tenant_id = ?",
      [expenseId, tenantId],
    );

    return { ok: true as const };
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

  return jsonOk({ expense: { id: expenseId } });
}
