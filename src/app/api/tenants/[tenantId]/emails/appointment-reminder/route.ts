import type { RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { sendEmail, verifySmtp } from "@/lib/mailer";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type Body = {
  appointmentId?: number;
  targets?: Array<"customer" | "barber">;
};

type AppointmentRow = RowDataPacket & {
  id: number;
  status: string;
  start_at: Date;
  end_at: Date;
  customer_name: string;
  customer_email: string | null;
  service_name: string;
  barber_name: string;
  barber_email: string | null;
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
  const tenantId = Number(tenantIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");

  const body = (await req.json().catch(() => ({}))) as Body;
  const appointmentId = Number(body.appointmentId);
  if (!Number.isFinite(appointmentId)) return jsonError(400, "appointmentId inválido.");

  const cronSecret = process.env.CRON_SECRET?.trim();
  const headerSecret = req.headers.get("x-cron-secret")?.trim();
  const cronOk = Boolean(cronSecret && headerSecret && cronSecret === headerSecret);

  const token = getSessionTokenFromRequest(req);
  if (!token && !cronOk) return jsonError(401, "Não autenticado.");

  const targets = Array.isArray(body.targets) && body.targets.length ? body.targets : ["customer"];

  const result = await withTransaction(async (conn) => {
    if (!cronOk) {
      const user = await getUserFromSession(conn, token!);
      if (!user) return { ok: false as const, error: "Sessão inválida." };
      const access = await requireTenantRole(conn, user.id, tenantId, ["owner", "manager", "reception"]);
      if (!access.ok) return { ok: false as const, error: "Sem permissão." };
    }

    const row = await queryOne<AppointmentRow>(
      conn,
      `
        SELECT
          a.id,
          a.status,
          a.start_at,
          a.end_at,
          c.name as customer_name,
          c.email as customer_email,
          s.name as service_name,
          b.name as barber_name,
          b.email as barber_email,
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

    if (!row) return { ok: false as const, error: "Agendamento não encontrado." };

    return { ok: true as const, row };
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

  const { row } = result;
  const tz = row.tenant_timezone || "America/Sao_Paulo";
  const start = formatDateTime(row.start_at, tz);
  const end = formatDateTime(row.end_at, tz);
  const when = `${start.date} • ${start.time} - ${end.time}`;

  const subject = `Lembrete: seu horário é em 1 hora • ${row.tenant_name}`;
  const text = `Olá!\n\nLembrete: seu horário é em 1 hora.\n\nServiço: ${row.service_name}\nBarbeiro: ${row.barber_name}\nQuando: ${when}\n\nAté já!`;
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
                    Estamos te aguardando. Abaixo estão os detalhes do seu agendamento.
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

  const recipients: string[] = [];
  if (targets.includes("customer")) {
    const to = (row.customer_email ?? "").trim();
    if (!to) return jsonError(400, "Cliente sem email.");
    recipients.push(to);
  }
  if (targets.includes("barber")) {
    const to = (row.barber_email ?? "").trim();
    if (to) recipients.push(to);
  }

  const uniqueRecipients = Array.from(new Set(recipients));
  if (uniqueRecipients.length === 0) return jsonError(400, "Nenhum destinatário.");

  let emailSent = false;
  let emailError: string | null = null;
  try {
    await verifySmtp();
    for (const to of uniqueRecipients) {
      await sendEmail({ to, subject, text, html });
    }
    emailSent = true;
  } catch (e) {
    const err = e as Error;
    emailSent = false;
    emailError = err?.message?.slice(0, 300) || "Falha ao enviar email";
  }

  return jsonOk({ appointmentId, emailSent, ...(emailError ? { emailError } : {}) }, 200);
}

