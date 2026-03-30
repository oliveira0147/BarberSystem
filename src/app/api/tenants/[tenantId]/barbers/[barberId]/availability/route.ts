import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type WorkingHourRow = RowDataPacket & {
  weekday: number;
  start_time: string;
  end_time: string;
};

type BusyIntervalRow = RowDataPacket & {
  start_time: string;
  end_time: string;
};

function parseTimeToMinutes(value: string): number | null {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  if (![hh, mm, ss].every((n) => Number.isFinite(n))) return null;
  if (hh < 0 || hh > 23) return null;
  if (mm < 0 || mm > 59) return null;
  if (ss < 0 || ss > 59) return null;
  return hh * 60 + mm + (ss > 0 ? 1 : 0);
}

function minutesToTime(minutes: number): string {
  const m = Math.max(0, Math.min(24 * 60, minutes));
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00`;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const barberId = Number(barberIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const url = new URL(req.url);
  const date = (url.searchParams.get("date") ?? "").trim();
  const serviceIdRaw = url.searchParams.get("serviceId");
  const stepMinutesRaw = url.searchParams.get("stepMinutes");
  const includePastRaw = url.searchParams.get("includePast");

  const serviceId = Number(serviceIdRaw);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return jsonError(400, "date inválido.");
  if (!Number.isFinite(serviceId)) return jsonError(400, "serviceId inválido.");

  let stepMinutes = Number(stepMinutesRaw ?? "15");
  if (!Number.isFinite(stepMinutes) || stepMinutes < 5 || stepMinutes > 120) stepMinutes = 15;
  const includePast = includePastRaw === "1" || includePastRaw === "true";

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
      if (myBarberId !== barberId) return { ok: false as const, error: "Sem permissão." };
    }

    const barber = await queryOne<RowDataPacket & { id: number }>(
      conn,
      "SELECT id FROM barbers WHERE id = ? AND tenant_id = ? LIMIT 1",
      [barberId, tenantId],
    );
    if (!barber) return { ok: false as const, error: "Barbeiro não encontrado." };

    const service = await queryOne<
      RowDataPacket & { duration_minutes: number; active: number; barber_id: number | null }
    >(
      conn,
      "SELECT duration_minutes, active, barber_id FROM services WHERE id = ? AND tenant_id = ? LIMIT 1",
      [serviceId, tenantId],
    );
    if (!service) return { ok: false as const, error: "Serviço não encontrado." };
    if (!service.active) return { ok: false as const, error: "Serviço inativo." };
    if (Number(service.barber_id) !== barberId) {
      return { ok: false as const, error: "Serviço não encontrado." };
    }

    const durationMinutes = Number(service.duration_minutes);
    if (!Number.isFinite(durationMinutes) || durationMinutes < 1) {
      return { ok: false as const, error: "Duração do serviço inválida." };
    }

    const working = await queryMany<WorkingHourRow>(
      conn,
      `
        SELECT weekday, start_time, end_time
        FROM barber_working_hours
        WHERE tenant_id = ?
          AND barber_id = ?
          AND weekday = WEEKDAY(?)
        ORDER BY start_time ASC
      `,
      [tenantId, barberId, date],
    );

    const apptBusy = await queryMany<BusyIntervalRow>(
      conn,
      `
        SELECT
          DATE_FORMAT(start_at, '%H:%i:%s') AS start_time,
          DATE_FORMAT(end_at, '%H:%i:%s') AS end_time
        FROM appointments
        WHERE tenant_id = ?
          AND barber_id = ?
          AND status <> 'canceled'
          AND start_at >= CONCAT(?, ' 00:00:00')
          AND start_at <  CONCAT(DATE_ADD(?, INTERVAL 1 DAY), ' 00:00:00')
        ORDER BY start_at ASC
      `,
      [tenantId, barberId, date, date],
    );

    const offBusy = await queryMany<BusyIntervalRow>(
      conn,
      `
        SELECT
          DATE_FORMAT(GREATEST(start_at, CONCAT(?, ' 00:00:00')), '%H:%i:%s') AS start_time,
          DATE_FORMAT(LEAST(end_at, CONCAT(DATE_ADD(?, INTERVAL 1 DAY), ' 00:00:00')), '%H:%i:%s') AS end_time
        FROM barber_time_off
        WHERE tenant_id = ?
          AND barber_id = ?
          AND end_at > CONCAT(?, ' 00:00:00')
          AND start_at < CONCAT(DATE_ADD(?, INTERVAL 1 DAY), ' 00:00:00')
        ORDER BY start_at ASC
      `,
      [date, date, tenantId, barberId, date, date],
    );

    const busy: Array<{ start: number; end: number }> = [];
    for (const r of [...apptBusy, ...offBusy]) {
      const s = parseTimeToMinutes(r.start_time);
      const e = parseTimeToMinutes(r.end_time);
      if (s === null || e === null) continue;
      if (e <= s) continue;
      busy.push({ start: s, end: e });
    }
    busy.sort((a, b) => a.start - b.start);

    let minStartMinutesToday: number | null = null;
    if (!includePast) {
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
        now.getDate(),
      ).padStart(2, "0")}`;
      if (today === date) {
        minStartMinutesToday = now.getHours() * 60 + now.getMinutes();
      }
    }

    const slots: Array<{ startAt: string; endAt: string }> = [];

    for (const wh of working) {
      const startMin = parseTimeToMinutes(wh.start_time);
      const endMin = parseTimeToMinutes(wh.end_time);
      if (startMin === null || endMin === null) continue;
      if (endMin <= startMin) continue;

      for (let t = startMin; t + durationMinutes <= endMin; t += stepMinutes) {
        if (minStartMinutesToday !== null && t < minStartMinutesToday) continue;
        const tEnd = t + durationMinutes;
        let hasConflict = false;
        for (const b of busy) {
          if (b.start >= tEnd) break;
          if (overlaps(t, tEnd, b.start, b.end)) {
            hasConflict = true;
            break;
          }
        }
        if (hasConflict) continue;
        const startTime = minutesToTime(t);
        const endTime = minutesToTime(tEnd);
        slots.push({
          startAt: `${date}T${startTime}`,
          endAt: `${date}T${endTime}`,
        });
      }
    }

    return {
      ok: true as const,
      slots,
      meta: { date, stepMinutes, durationMinutes },
    };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Sem permissão." || result.error === "Barbeiro não vinculado."
          ? 403
          : result.error === "Barbeiro não encontrado." || result.error === "Serviço não encontrado."
            ? 404
            : 409;
    return jsonError(status, result.error);
  }

  return jsonOk({ slots: result.slots, meta: result.meta });
}
