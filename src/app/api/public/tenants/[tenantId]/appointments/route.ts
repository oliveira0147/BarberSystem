import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { jsonError, jsonOk } from "@/lib/http";
import { sendEmail, verifySmtp } from "@/lib/mailer";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type CreatePublicAppointmentBody = {
  barberId?: number;
  serviceId?: number;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  date?: string; // YYYY-MM-DD
  time?: string; // HH:mm
  notes?: string | null;
};

function normalizePhone(input: string) {
  return input.replace(/\D/g, "");
}

type AppointmentEmailRow = RowDataPacket & {
  id: number;
  start_at: Date;
  end_at: Date;
  customer_name: string;
  customer_email: string;
  service_name: string;
  barber_name: string;
  tenant_name: string;
  tenant_timezone: string;
};

function formatDateTime(dt: Date, timeZone: string) {
  const d = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
  const t = new Intl.DateTimeFormat("pt-BR", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(dt);
  return { date: d, time: t };
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantKey = tenantIdRaw.trim();
  const tenantIdNum = Number(tenantKey);

  const body = (await req.json().catch(() => ({}))) as CreatePublicAppointmentBody;
  const barberId = body.barberId;
  const serviceId = body.serviceId;
  const customerName = body.customerName?.trim();
  const customerPhone = body.customerPhone?.trim() ?? "";
  const customerEmail = body.customerEmail?.trim().toLowerCase() ?? "";
  const date = body.date?.trim();
  const time = body.time?.trim();
  const notes = body.notes?.trim() || null;

  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");
  if (!Number.isFinite(serviceId)) return jsonError(400, "serviceId inválido.");
  if (!customerName) return jsonError(400, "customerName é obrigatório.");
  const phoneDigits = normalizePhone(customerPhone);
  if (phoneDigits.length !== 11 || phoneDigits[2] !== "9") {
    return jsonError(400, "customerPhone inválido.");
  }
  if (!customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    return jsonError(400, "customerEmail inválido.");
  }
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return jsonError(400, "date inválido.");
  if (!time || !/^\d{2}:\d{2}$/.test(time)) return jsonError(400, "time inválido.");

  const startAt = new Date(`${date}T${time}:00`);
  if (Number.isNaN(startAt.getTime())) return jsonError(400, "Data/Horário inválido.");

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

    const endAt = new Date(startAt.getTime() + Number(service.duration_minutes) * 60_000);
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

    let customerId: number | null = null;
    const found = await queryOne<RowDataPacket & { id: number; email: string | null; name: string }>(
      conn,
      "SELECT id, email, name FROM customers WHERE tenant_id = ? AND phone = ? LIMIT 1",
      [tenantId, phoneDigits],
    );
    if (found) {
      customerId = Number(found.id);
      const nextName = customerName;
      const nextEmail = customerEmail;
      if ((found.email ?? null) !== nextEmail || found.name !== nextName) {
        await conn.query<ResultSetHeader>(
          "UPDATE customers SET name = ?, email = ? WHERE id = ? AND tenant_id = ?",
          [nextName, nextEmail, customerId, tenantId],
        );
      }
    } else {
      const [resCust] = await conn.query<ResultSetHeader>(
        "INSERT INTO customers (tenant_id, name, phone, email) VALUES (?, ?, ?, ?)",
        [tenantId, customerName, phoneDigits, customerEmail],
      );
      customerId = Number(resCust.insertId);
    }

    const [res] = await conn.query<ResultSetHeader>(
      `
        INSERT INTO appointments (tenant_id, barber_id, customer_id, service_id, start_at, end_at, status, notes)
        VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)
      `,
      [tenantId, barberId, customerId, serviceId, startAt, endAt, notes],
    );

    const appointmentId = Number(res.insertId);

    const emailRow = await queryOne<AppointmentEmailRow>(
      conn,
      `
        SELECT
          a.id,
          a.start_at,
          a.end_at,
          c.name as customer_name,
          c.email as customer_email,
          s.name as service_name,
          b.name as barber_name,
          t.name as tenant_name,
          t.timezone as tenant_timezone
        FROM appointments a
        INNER JOIN customers c ON c.id = a.customer_id AND c.tenant_id = a.tenant_id
        INNER JOIN services s ON s.id = a.service_id AND s.tenant_id = a.tenant_id
        INNER JOIN barbers b ON b.id = a.barber_id AND b.tenant_id = a.tenant_id
        INNER JOIN tenants t ON t.id = a.tenant_id
        WHERE a.tenant_id = ?
          AND a.id = ?
        LIMIT 1
      `,
      [tenantId, appointmentId],
    );

    return { ok: true as const, id: appointmentId, emailRow };
  });

  if (!result.ok) {
    const map: Record<string, number> = {
      "Barbearia não encontrada.": 404,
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

  let emailSent = false;
  let emailError: string | null = null;
  try {
    const row = result.emailRow;
    if (!row || !row.customer_email) throw new Error("Cliente sem email.");
    const tz = row.tenant_timezone || "America/Sao_Paulo";
    const startFmt = formatDateTime(row.start_at, tz);
    const endFmt = formatDateTime(row.end_at, tz);
    const when = `${startFmt.date} • ${startFmt.time} - ${endFmt.time}`;

    const subject = `Agendamento confirmado • ${row.tenant_name}`;
    const text = `Olá ${row.customer_name}!\n\nSeu agendamento foi confirmado em ${row.tenant_name}.\n\nServiço: ${row.service_name}\nBarbeiro: ${row.barber_name}\nQuando: ${when}\n\nAté breve!`;
    const html = `
      <div style="margin:0;padding:0;background:#0b1020">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#0b1020;padding:24px 0">
          <tr>
            <td align="center">
              <table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;border-collapse:separate;background:#0f172a;border:1px solid #1f2a44;border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,0.35);font-family:Arial,Helvetica,sans-serif;color:#e5e7eb">
                <tr>
                  <td style="padding:22px 24px 8px 24px;border-bottom:1px solid #1f2a44">
                    <div style="font-size:20px;font-weight:900;color:#fff">${row.tenant_name}</div>
                    <div style="font-size:12px;color:#9ca3af;margin-top:4px">Agendamento confirmado</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:24px">
                    <div style="font-size:14px;line-height:1.6;color:#cbd5e1">
                      Olá <strong style="color:#fff">${row.customer_name}</strong>, seu agendamento foi confirmado.
                    </div>
                    <div style="height:16px"></div>
                    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid #1f2a44;border-radius:12px;background:#0b1226">
                      <tr>
                        <td style="padding:14px 14px 6px 14px;font-size:12px;color:#94a3b8;font-weight:800">Serviço</td>
                      </tr>
                      <tr>
                        <td style="padding:0 14px 12px 14px;font-size:14px;color:#fff;font-weight:800">${row.service_name}</td>
                      </tr>
                      <tr>
                        <td style="padding:10px 14px 6px 14px;font-size:12px;color:#94a3b8;font-weight:800;border-top:1px solid #1f2a44">Barbeiro</td>
                      </tr>
                      <tr>
                        <td style="padding:0 14px 12px 14px;font-size:14px;color:#fff;font-weight:800">${row.barber_name}</td>
                      </tr>
                      <tr>
                        <td style="padding:10px 14px 6px 14px;font-size:12px;color:#94a3b8;font-weight:800;border-top:1px solid #1f2a44">Quando</td>
                      </tr>
                      <tr>
                        <td style="padding:0 14px 14px 14px;font-size:14px;color:#fff;font-weight:800">${when}</td>
                      </tr>
                    </table>
                    <div style="height:16px"></div>
                    <div style="font-size:12px;line-height:1.6;color:#64748b">
                      Até breve!
                    </div>
                  </td>
                </tr>
              </table>
              <div style="height:24px"></div>
            </td>
          </tr>
        </table>
      </div>
    `;

    await verifySmtp();
    await sendEmail({ to: row.customer_email, subject, text, html });
    emailSent = true;
  } catch (e) {
    const err = e as Error;
    emailSent = false;
    emailError = err?.message?.slice(0, 300) || "Falha ao enviar email";
  }

  return jsonOk({ appointment: { id: result.id }, emailSent, ...(emailError ? { emailError } : {}) }, 201);
}
