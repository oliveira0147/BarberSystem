import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type CreateAppointmentBody = {
  barberId?: number;
  serviceId?: number;
  customerId?: number;
  startAt?: string; // ISO string
  endAt?: string; // optional; if not provided, use service duration
  notes?: string | null;
};

type AppointmentRow = RowDataPacket & {
  id: number;
  barber_id: number;
  customer_id: number;
  customer_name: string;
  service_id: number;
  start_at: Date;
  end_at: Date;
  status: "scheduled" | "confirmed" | "completed" | "canceled" | "no_show";
  notes: string | null;
  cancel_reason: string | null;
  created_at: Date;
};

function normalizeDateOrDateTime(value: string): { kind: "date"; value: string } | { kind: "datetime"; value: string } | null {
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return { kind: "date", value: v };
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(v)) {
    return { kind: "datetime", value: v.replace("T", " ") };
  }
  return null;
}

function toComparableDate(input: { kind: "date"; value: string } | { kind: "datetime"; value: string }, isToDate: boolean): Date | null {
  if (input.kind === "date") {
    const d = new Date(`${input.value}T00:00:00`);
    if (Number.isNaN(d.getTime())) return null;
    if (isToDate) d.setDate(d.getDate() + 1);
    return d;
  }
  const d = new Date(input.value.replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return null;
  return d;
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
  const barberIdRaw = url.searchParams.get("barberId");
  const dateRaw = url.searchParams.get("date"); // YYYY-MM-DD (legacy)
  const fromRaw = url.searchParams.get("from"); // YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
  const toRaw = url.searchParams.get("to"); // YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = url.searchParams.get("offset");

  let limit = Number(limitRaw ?? "20");
  if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;
  let offset = Number(offsetRaw ?? "0");
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const barberId = barberIdRaw ? Number(barberIdRaw) : undefined;
  const fromNorm = fromRaw ? normalizeDateOrDateTime(fromRaw) : null;
  const toNorm = toRaw ? normalizeDateOrDateTime(toRaw) : null;
  if (fromRaw && !fromNorm) return jsonError(400, "from inválido.");
  if (toRaw && !toNorm) return jsonError(400, "to inválido.");
  if (fromNorm && toNorm) {
    const fromDate = toComparableDate(fromNorm, false);
    const toDate = toComparableDate(toNorm, true);
    if (!fromDate || !toDate) return jsonError(400, "from/to inválidos.");
    if (toDate <= fromDate) return jsonError(400, "to deve ser maior que from.");
  }

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    const myBarberId =
      access.role === "barber" ? await getUserBarberIdForTenant(conn, user.id, tenantId) : null;
    if (access.role === "barber" && !myBarberId) {
      return { ok: false as const, error: "Barbeiro não vinculado." };
    }

    const params: unknown[] = [tenantId];
    let where = "a.tenant_id = ?";
    if (access.role === "barber") {
      where += " AND a.barber_id = ?";
      params.push(myBarberId);
    } else if (barberId && Number.isFinite(barberId)) {
      where += " AND a.barber_id = ?";
      params.push(barberId);
    }
    if (fromNorm) {
      if (fromNorm.kind === "date") {
        where += " AND a.start_at >= CONCAT(?, ' 00:00:00')";
        params.push(fromNorm.value);
      } else {
        where += " AND a.start_at >= ?";
        params.push(fromNorm.value);
      }
    }
    if (toNorm) {
      if (toNorm.kind === "date") {
        where += " AND a.start_at < CONCAT(DATE_ADD(?, INTERVAL 1 DAY), ' 00:00:00')";
        params.push(toNorm.value);
      } else {
        where += " AND a.start_at < ?";
        params.push(toNorm.value);
      }
    }
    if (!fromNorm && !toNorm && dateRaw) {
      where += " AND DATE(a.start_at) = ?";
      params.push(dateRaw);
    }

    const hasCancelReason = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'appointments'
          AND COLUMN_NAME = 'cancel_reason'
      `,
    );
    if ((hasCancelReason?.cnt ?? 0) === 0) {
      await conn.query("ALTER TABLE appointments ADD COLUMN cancel_reason VARCHAR(255) NULL");
    }

    const rows = await queryMany<AppointmentRow>(
      conn,
      `
        SELECT
          a.id,
          a.barber_id,
          a.customer_id,
          c.name as customer_name,
          a.service_id,
          a.start_at,
          a.end_at,
          a.status,
          a.notes,
          a.cancel_reason,
          a.created_at
        FROM appointments a
        INNER JOIN customers c ON c.id = a.customer_id AND c.tenant_id = a.tenant_id
        WHERE ${where}
        ORDER BY a.start_at ASC
        LIMIT ? OFFSET ?
      `,
      [...params, limit, offset],
    );

    const appts = rows.map((r) => ({
      id: r.id,
      barberId: r.barber_id,
      customerId: r.customer_id,
      customerName: r.customer_name,
      serviceId: r.service_id,
      startAt: r.start_at,
      endAt: r.end_at,
      status: r.status,
      notes: r.notes,
      cancelReason: r.cancel_reason,
      createdAt: r.created_at,
    }));

    return { ok: true as const, appointments: appts, pagination: { limit, offset } };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Barbeiro não vinculado."
          ? 403
          : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ appointments: result.appointments, pagination: result.pagination });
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

  const body = (await req.json().catch(() => ({}))) as CreateAppointmentBody;
  const barberId = body.barberId;
  const serviceId = body.serviceId;
  const customerId = body.customerId;
  const startAtStr = body.startAt;
  const endAtStr = body.endAt;
  const notes = body.notes?.trim() || null;

  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");
  if (!Number.isFinite(serviceId)) return jsonError(400, "serviceId inválido.");
  if (!Number.isFinite(customerId)) return jsonError(400, "customerId inválido.");
  if (!startAtStr) return jsonError(400, "startAt é obrigatório.");

  const startAt = new Date(startAtStr);
  if (Number.isNaN(startAt.getTime())) return jsonError(400, "startAt inválido.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Sessão inválida." };

    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };

    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId) return { ok: false as const, error: "Barbeiro não vinculado." };
      if (barberId !== myBarberId) {
        return { ok: false as const, error: "Sem permissão." };
      }
    }

    const service = await queryOne<RowDataPacket & { duration_minutes: number }>(
      conn,
      "SELECT duration_minutes FROM services WHERE id = ? AND tenant_id = ? AND barber_id = ? LIMIT 1",
      [serviceId, tenantId, barberId],
    );
    if (!service) return { ok: false as const, error: "Serviço não encontrado." };

    const endAt =
      endAtStr && endAtStr.trim().length > 0
        ? new Date(endAtStr)
        : new Date(startAt.getTime() + service.duration_minutes * 60_000);
    if (Number.isNaN(endAt.getTime()) || endAt <= startAt) {
      return { ok: false as const, error: "Período inválido." };
    }

    const sameDay =
      startAt.getFullYear() === endAt.getFullYear() &&
      startAt.getMonth() === endAt.getMonth() &&
      startAt.getDate() === endAt.getDate();
    if (!sameDay) return { ok: false as const, error: "Agendamento deve iniciar e terminar no mesmo dia." };

    const conflictCount = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM appointments
        WHERE tenant_id = ?
          AND barber_id = ?
          AND status <> 'canceled'
          AND start_at < ?
          AND end_at > ?
      `,
      [tenantId, barberId, endAt, startAt],
    );
    if ((conflictCount?.cnt ?? 0) > 0) return { ok: false as const, error: "Conflito com outro agendamento." };

    const whOk = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM barber_working_hours
        WHERE tenant_id = ?
          AND barber_id = ?
          AND weekday = WEEKDAY(?)
          AND start_time <= TIME(?)
          AND end_time >= TIME(?)
      `,
      [tenantId, barberId, startAt, startAt, endAt],
    );
    if ((whOk?.cnt ?? 0) === 0) return { ok: false as const, error: "Fora do horário de trabalho." };

    const offCount = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM barber_time_off
        WHERE tenant_id = ?
          AND barber_id = ?
          AND end_at > ?
          AND start_at < ?
      `,
      [tenantId, barberId, startAt, endAt],
    );
    if ((offCount?.cnt ?? 0) > 0) return { ok: false as const, error: "Barbeiro indisponível (folga/ausência)." };

    const barberIdNum = barberId as number;
    const serviceIdNum = serviceId as number;
    const customerIdNum = customerId as number;

    const [res] = await conn.execute<ResultSetHeader>(
      `
        INSERT INTO appointments (tenant_id, barber_id, customer_id, service_id, start_at, end_at, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)
      `,
      [tenantId, barberIdNum, customerIdNum, serviceIdNum, startAt, endAt, notes],
    );

    return { ok: true as const, id: Number(res.insertId) };
  });

  if (!result.ok) {
    const map: Record<string, number> = {
      "Sessão inválida.": 401,
      "Sem permissão.": 403,
      "Barbeiro não vinculado.": 403,
      "Serviço não encontrado.": 404,
      "Período inválido.": 400,
      "Agendamento deve iniciar e terminar no mesmo dia.": 400,
      "Conflito com outro agendamento.": 409,
      "Fora do horário de trabalho.": 409,
      "Barbeiro indisponível (folga/ausência).": 409,
    };
    const status = map[result.error] ?? 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ appointment: { id: result.id } }, 201);
}
