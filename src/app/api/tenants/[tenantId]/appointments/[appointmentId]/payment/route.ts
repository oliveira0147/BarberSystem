import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryOne, type SqlConnection } from "@/lib/sql";

export const runtime = "nodejs";

type PaymentMethod = "pix" | "cash" | "card" | "other";

type PaymentRow = RowDataPacket & {
  id: number;
  appointment_id: number;
  order_id: number | null;
  paid: number;
  method: PaymentMethod | null;
  paid_at: Date | null;
};

async function ensureTable(conn: SqlConnection) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS appointment_payments (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      tenant_id BIGINT UNSIGNED NOT NULL,
      appointment_id BIGINT UNSIGNED NOT NULL,
      order_id BIGINT UNSIGNED NULL,
      paid TINYINT(1) NOT NULL DEFAULT 0,
      method ENUM('pix','cash','card','other') NULL,
      paid_at DATETIME(3) NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY uq_appointment_payments_appt (appointment_id),
      KEY idx_appointment_payments_tenant (tenant_id, paid),
      KEY idx_appointment_payments_order (order_id),
      CONSTRAINT fk_appointment_payments_tenant
        FOREIGN KEY (tenant_id) REFERENCES tenants(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
      CONSTRAINT fk_appointment_payments_appointment
        FOREIGN KEY (appointment_id) REFERENCES appointments(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
      CONSTRAINT fk_appointment_payments_order
        FOREIGN KEY (order_id) REFERENCES orders(id)
        ON DELETE SET NULL
        ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

async function ensureOrderTables(conn: SqlConnection) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS orders (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      tenant_id BIGINT UNSIGNED NOT NULL,
      customer_id BIGINT UNSIGNED NULL,
      status ENUM('open','paid','canceled') NOT NULL DEFAULT 'open',
      channel ENUM('in_store','online') NOT NULL DEFAULT 'in_store',
      total_cents INT UNSIGNED NOT NULL DEFAULT 0,
      created_by_user_id BIGINT UNSIGNED NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      KEY idx_orders_tenant (tenant_id),
      KEY idx_orders_tenant_status (tenant_id, status),
      KEY idx_orders_tenant_created (tenant_id, created_at),
      CONSTRAINT fk_orders_tenant
        FOREIGN KEY (tenant_id) REFERENCES tenants(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
      CONSTRAINT fk_orders_customer
        FOREIGN KEY (customer_id) REFERENCES customers(id)
        ON DELETE SET NULL
        ON UPDATE CASCADE,
      CONSTRAINT fk_orders_created_by_user
        FOREIGN KEY (created_by_user_id) REFERENCES users(id)
        ON DELETE SET NULL
        ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  await conn.query(`
    CREATE TABLE IF NOT EXISTS order_payments (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      tenant_id BIGINT UNSIGNED NOT NULL,
      order_id BIGINT UNSIGNED NOT NULL,
      method ENUM('pix','cash','card','other') NOT NULL,
      status ENUM('generated','paid','canceled') NOT NULL DEFAULT 'generated',
      amount_cents INT UNSIGNED NOT NULL,
      txid VARCHAR(35) NULL,
      brcode TEXT NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      KEY idx_order_payments_order_id (order_id),
      KEY idx_order_payments_order (tenant_id, order_id),
      CONSTRAINT fk_order_payments_tenant
        FOREIGN KEY (tenant_id) REFERENCES tenants(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
      CONSTRAINT fk_order_payments_order
        FOREIGN KEY (order_id) REFERENCES orders(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

function parseMethod(value: unknown): PaymentMethod | null {
  if (value === "pix" || value === "cash" || value === "card" || value === "other") return value;
  return null;
}

type PutBody = {
  paid?: boolean;
  method?: PaymentMethod;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; appointmentId: string }> },
) {
  const { tenantId: tenantIdRaw, appointmentId: appointmentIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const appointmentId = Number(appointmentIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(appointmentId)) return jsonError(400, "appointmentId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    await ensureTable(conn);
    await ensureOrderTables(conn);

    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const exists = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM appointments WHERE id = ? AND tenant_id = ? LIMIT 1",
      [appointmentId, tenantId],
    );
    if (!exists) return { ok: false as const, error: "Agendamento não encontrado." };

    const row = await queryOne<PaymentRow>(
      conn,
      `
        SELECT id, appointment_id, order_id, paid, method, paid_at
        FROM appointment_payments
        WHERE tenant_id = ? AND appointment_id = ?
        LIMIT 1
      `,
      [tenantId, appointmentId],
    );

    if (!row) {
      return { ok: true as const, payment: { paid: false, method: null, orderId: null, paidAt: null } };
    }

    return {
      ok: true as const,
      payment: {
        paid: Boolean(row.paid),
        method: row.method,
        orderId: row.order_id === null ? null : Number(row.order_id),
        paidAt: row.paid_at,
      },
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão."
          ? 403
          : result.error === "Agendamento não encontrado."
            ? 404
            : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ payment: result.payment });
}

export async function PUT(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; appointmentId: string }> },
) {
  const { tenantId: tenantIdRaw, appointmentId: appointmentIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const appointmentId = Number(appointmentIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(appointmentId)) return jsonError(400, "appointmentId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as PutBody;
  const paid = body.paid;
  const method = parseMethod(body.method);

  if (paid !== true) return jsonError(400, "paid deve ser true.");
  if (!method) return jsonError(400, "method inválido.");

  const result = await withTransaction(async (conn) => {
    await ensureTable(conn);

    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const appt = await queryOne<
      RowDataPacket & { id: number; barber_id: number; customer_id: number; service_id: number; status: string }
    >(
      conn,
      "SELECT id, barber_id, customer_id, service_id, status FROM appointments WHERE id = ? AND tenant_id = ? LIMIT 1",
      [appointmentId, tenantId],
    );
    if (!appt) return { ok: false as const, error: "Agendamento não encontrado." };

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      if (Number(appt.barber_id) !== myBarberId) return { ok: false as const, error: "Sem permissão." };
    }

    if (String(appt.status) === "canceled") {
      return { ok: false as const, error: "Agendamento cancelado." };
    }

    const service = await queryOne<RowDataPacket & { price_cents: number; barber_id: number | null }>(
      conn,
      "SELECT price_cents, barber_id FROM services WHERE id = ? AND tenant_id = ? LIMIT 1",
      [Number(appt.service_id), tenantId],
    );
    if (!service) return { ok: false as const, error: "Serviço não encontrado." };
    const totalCents = Number(service.price_cents ?? 0);
    if (!Number.isFinite(totalCents) || totalCents < 0) {
      return { ok: false as const, error: "Preço inválido do serviço." };
    }

    const existing = await queryOne<PaymentRow>(
      conn,
      `
        SELECT id, appointment_id, order_id, paid, method, paid_at
        FROM appointment_payments
        WHERE tenant_id = ? AND appointment_id = ?
        LIMIT 1
      `,
      [tenantId, appointmentId],
    );

    if (existing && existing.paid === 1) {
      return {
        ok: true as const,
        payment: {
          paid: true,
          method: existing.method,
          orderId: existing.order_id === null ? null : Number(existing.order_id),
          paidAt: existing.paid_at,
        },
      };
    }

    let orderId: number | null = existing?.order_id === null || existing?.order_id === undefined ? null : Number(existing.order_id);

    if (!orderId) {
      const [resOrder] = await conn.execute<ResultSetHeader>(
        `
          INSERT INTO orders (tenant_id, customer_id, status, channel, total_cents, created_by_user_id)
          VALUES (?, ?, 'paid', 'in_store', ?, ?)
        `,
        [tenantId, Number(appt.customer_id), totalCents, user.id],
      );
      orderId = Number(resOrder.insertId);
      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO order_payments (tenant_id, order_id, method, status, amount_cents)
          VALUES (?, ?, ?, 'paid', ?)
        `,
        [tenantId, orderId, method, totalCents],
      );
    } else {
      await conn.execute<ResultSetHeader>(
        "UPDATE orders SET status = 'paid', total_cents = ? WHERE tenant_id = ? AND id = ?",
        [totalCents, tenantId, orderId],
      );
      const existingPayment = await queryOne<RowDataPacket & { id: number }>(
        conn,
        `
          SELECT id
          FROM order_payments
          WHERE tenant_id = ? AND order_id = ? AND status = 'paid'
          ORDER BY id DESC
          LIMIT 1
        `,
        [tenantId, orderId],
      );
      if (!existingPayment) {
        await conn.execute<ResultSetHeader>(
          `
            INSERT INTO order_payments (tenant_id, order_id, method, status, amount_cents)
            VALUES (?, ?, ?, 'paid', ?)
          `,
          [tenantId, orderId, method, totalCents],
        );
      }
    }

    if (!existing) {
      await conn.execute<ResultSetHeader>(
        `
          INSERT INTO appointment_payments (tenant_id, appointment_id, order_id, paid, method, paid_at)
          VALUES (?, ?, ?, 1, ?, NOW(3))
        `,
        [tenantId, appointmentId, orderId, method],
      );
    } else {
      await conn.execute<ResultSetHeader>(
        `
          UPDATE appointment_payments
          SET order_id = ?, paid = 1, method = ?, paid_at = NOW(3)
          WHERE id = ? AND tenant_id = ?
        `,
        [orderId, method, existing.id, tenantId],
      );
    }

    return { ok: true as const, payment: { paid: true, method, orderId, paidAt: new Date() } };
  });

  if (!result.ok) {
    const map: Record<string, number> = {
      "Sessão inválida.": 401,
      "Sem permissão.": 403,
      "Agendamento não encontrado.": 404,
      "Agendamento cancelado.": 409,
      "Serviço não encontrado.": 404,
      "Preço inválido do serviço.": 409,
    };
    const status = map[result.error] ?? 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ payment: result.payment });
}
