import type { RowDataPacket } from "mysql2";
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

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw } = await ctx.params;
  const tenantKey = tenantIdRaw.trim();
  const tenantIdNum = Number(tenantKey);
  const barberId = Number(barberIdRaw);
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");

  const url = new URL(req.url);
  const date = (url.searchParams.get("date") ?? "").trim();
  const serviceIdRaw = url.searchParams.get("serviceId");
  const stepRaw = url.searchParams.get("stepMinutes");
  const includePastRaw = url.searchParams.get("includePast");
  const serviceId = serviceIdRaw ? Number(serviceIdRaw) : undefined;
  const stepMinutes = stepRaw ? Number(stepRaw) : 15;
  const includePast = includePastRaw === "true";
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return jsonError(400, "date inválido.");
  if (!Number.isFinite(stepMinutes) || stepMinutes < 5 || stepMinutes > 60) {
    return jsonError(400, "stepMinutes inválido.");
  }
  if (!Number.isFinite(serviceId)) return jsonError(400, "serviceId inválido.");

  const result = await withTransaction(async (conn) => {
    let tenantId: number | null = null;
    if (Number.isFinite(tenantIdNum)) {
      tenantId = tenantIdNum;
    } else {
      const row = await queryOne<RowDataPacket & { id: number }>(
        conn,
        "SELECT id FROM tenants WHERE slug = ? AND status = 'active' LIMIT 1",
        [tenantKey],
      );
      tenantId = row ? Number(row.id) : null;
    }
    if (!tenantId) return { ok: false as const, error: "Barbearia não encontrada." };

    const service = await queryOne<RowDataPacket & { duration_minutes: number }>(
      conn,
      "SELECT duration_minutes FROM services WHERE id = ? AND tenant_id = ? AND barber_id = ? LIMIT 1",
      [serviceId, tenantId, barberId],
    );
    if (!service) return { ok: false as const, error: "Serviço não encontrado." };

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
    for (const a of apptBusy) {
      const [sh, sm] = a.start_time.split(":").map((x) => Number(x));
      const [eh, em] = a.end_time.split(":").map((x) => Number(x));
      busy.push({ start: sh * 60 + sm, end: eh * 60 + em });
    }
    for (const o of offBusy) {
      const [sh, sm] = o.start_time.split(":").map((x) => Number(x));
      const [eh, em] = o.end_time.split(":").map((x) => Number(x));
      busy.push({ start: sh * 60 + sm, end: eh * 60 + em });
    }
    busy.sort((a, b) => a.start - b.start);

    const slots: Array<{ time: string; available: boolean }> = [];
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate(),
    ).padStart(2, "0")}`;
    const isToday = date === todayStr;
    const minutesNow = now.getHours() * 60 + now.getMinutes();
    const duration = Number(service.duration_minutes);

    const ranges: Array<{ start: number; end: number }> = working.map((w) => {
      const [sh, sm] = w.start_time.split(":").map((x) => Number(x));
      const [eh, em] = w.end_time.split(":").map((x) => Number(x));
      return { start: sh * 60 + sm, end: eh * 60 + em };
    });

    for (const r of ranges) {
      for (let m = r.start; m + duration <= r.end; m += stepMinutes) {
        const end = m + duration;
        const overlaps = busy.some((b) => !(end <= b.start || m >= b.end));
        const pastBlocked = isToday && !includePast && m <= minutesNow;
        const available = !overlaps && !pastBlocked;
        const h = Math.floor(m / 60);
        const min = m % 60;
        slots.push({ time: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`, available });
      }
    }

    return { ok: true as const, slots };
  });

  if (!result.ok) {
    const status =
      result.error === "Barbearia não encontrada."
        ? 404
        : result.error === "Serviço não encontrado."
          ? 404
          : 400;
    return jsonError(status, result.error);
  }

  return jsonOk({ slots: result.slots });
}
