import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { jsonError, jsonOk } from "@/lib/http";
import { sendEmail, verifySmtp } from "@/lib/mailer";
import { withTransaction, type SqlConnection } from "@/lib/sql";

export const runtime = "nodejs";

type CandidateRow = RowDataPacket & {
  tenant_id: number;
  appointment_id: number;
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

async function ensureTable(conn: SqlConnection) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS appointment_email_events (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      tenant_id BIGINT UNSIGNED NOT NULL,
      appointment_id BIGINT UNSIGNED NOT NULL,
      kind VARCHAR(32) NOT NULL,
      to_email VARCHAR(191) NOT NULL,
      sent_at DATETIME(3) NULL,
      last_error VARCHAR(300) NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY uq_appt_email_event (appointment_id, kind),
      KEY idx_appt_email_event_tenant (tenant_id, kind, sent_at),
      CONSTRAINT fk_appt_email_event_tenant
        FOREIGN KEY (tenant_id) REFERENCES tenants(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE,
      CONSTRAINT fk_appt_email_event_appt
        FOREIGN KEY (appointment_id) REFERENCES appointments(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

export async function POST(req: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const headerSecret = req.headers.get("x-cron-secret")?.trim();
  if (!cronSecret || !headerSecret || cronSecret !== headerSecret) {
    return jsonError(401, "Não autorizado.");
  }

  const windowStartMin = Number(process.env.REMINDER_1H_WINDOW_START_MINUTES ?? "55");
  const windowEndMin = Number(process.env.REMINDER_1H_WINDOW_END_MINUTES ?? "65");
  const maxToProcess = Math.max(1, Math.min(200, Number(process.env.REMINDER_1H_MAX ?? "50")));

  if (!Number.isFinite(windowStartMin) || !Number.isFinite(windowEndMin) || windowEndMin <= windowStartMin) {
    return jsonError(400, "Configuração de janela inválida.");
  }

  let smtpOk = true;
  try {
    await verifySmtp();
  } catch {
    smtpOk = false;
  }
  if (!smtpOk) return jsonError(500, "SMTP não configurado.");

  const now = new Date();

  const result = await withTransaction(async (conn) => {
    await ensureTable(conn);

    const [rows] = await conn.query<CandidateRow[]>(
      `
        SELECT
          a.tenant_id as tenant_id,
          a.id as appointment_id,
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
        LEFT JOIN appointment_email_events e
          ON e.appointment_id = a.id
         AND e.kind = 'reminder_1h'
        WHERE a.status IN ('scheduled','confirmed')
          AND a.start_at > DATE_ADD(NOW(3), INTERVAL ? MINUTE)
          AND a.start_at <= DATE_ADD(NOW(3), INTERVAL ? MINUTE)
          AND c.email IS NOT NULL
          AND c.email <> ''
          AND (
            e.id IS NULL
            OR (e.sent_at IS NULL AND e.last_error IS NOT NULL AND e.updated_at < DATE_ADD(NOW(3), INTERVAL -10 MINUTE))
          )
        ORDER BY a.start_at ASC
        LIMIT ?
      `,
      [windowStartMin, windowEndMin, maxToProcess],
    );

    return { ok: true as const, candidates: rows };
  });

  if (!result.ok) return jsonError(500, "Falha ao buscar lembretes.");

  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const row of result.candidates) {
    processed += 1;
    const tz = row.tenant_timezone || "America/Sao_Paulo";
    const startFmt = formatDateTime(row.start_at, tz);
    const endFmt = formatDateTime(row.end_at, tz);
    const when = `${startFmt.date} • ${startFmt.time} - ${endFmt.time}`;

    const subject = `Lembrete: seu horário é em 1 hora • ${row.tenant_name}`;
    const text = `Olá ${row.customer_name}!\n\nLembrete: seu horário é em 1 hora.\n\nServiço: ${row.service_name}\nBarbeiro: ${row.barber_name}\nQuando: ${when}\n\nAté já!`;
    const html = `
      <div style="margin:0;padding:0;background:#0b1020">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#0b1020;padding:24px 0">
          <tr>
            <td align="center">
              <table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;border-collapse:separate;background:#0f172a;border:1px solid #1f2a44;border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,0.35);font-family:Arial,Helvetica,sans-serif;color:#e5e7eb">
                <tr>
                  <td style="padding:22px 24px 8px 24px;border-bottom:1px solid #1f2a44">
                    <div style="font-size:20px;font-weight:900;color:#fff">${row.tenant_name}</div>
                    <div style="font-size:12px;color:#9ca3af;margin-top:4px">Lembrete de agendamento</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:24px">
                    <div style="font-size:16px;line-height:1.5;color:#fff;font-weight:900">
                      Seu horário é em 1 hora
                    </div>
                    <div style="height:10px"></div>
                    <div style="font-size:14px;line-height:1.6;color:#cbd5e1">
                      Olá <strong style="color:#fff">${row.customer_name}</strong>, estamos te aguardando.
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
                      Se você não puder comparecer, entre em contato com a barbearia.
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

    const claim = await withTransaction(async (conn) => {
      await ensureTable(conn);
      const [res] = await conn.execute<ResultSetHeader>(
        `
          INSERT INTO appointment_email_events (tenant_id, appointment_id, kind, to_email, sent_at, last_error)
          VALUES (?, ?, 'reminder_1h', ?, NULL, NULL)
          ON DUPLICATE KEY UPDATE
            to_email = VALUES(to_email)
        `,
        [row.tenant_id, row.appointment_id, row.customer_email],
      );
      const inserted = Number(res.affectedRows ?? 0) === 1;
      return { inserted };
    });

    if (!claim.inserted) continue;

    try {
      await sendEmail({ to: row.customer_email, subject, text, html });
      sent += 1;
      await withTransaction(async (conn) => {
        await ensureTable(conn);
        await conn.execute<ResultSetHeader>(
          `
            UPDATE appointment_email_events
            SET sent_at = NOW(3), last_error = NULL
            WHERE appointment_id = ? AND kind = 'reminder_1h'
          `,
          [row.appointment_id],
        );
      });
    } catch (e) {
      failed += 1;
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      await withTransaction(async (conn) => {
        await ensureTable(conn);
        await conn.execute<ResultSetHeader>(
          `
            UPDATE appointment_email_events
            SET last_error = ?, sent_at = NULL
            WHERE appointment_id = ? AND kind = 'reminder_1h'
          `,
          [msg, row.appointment_id],
        );
      });
    }
  }

  return jsonOk({
    ok: true,
    now,
    processed,
    sent,
    failed,
  });
}

