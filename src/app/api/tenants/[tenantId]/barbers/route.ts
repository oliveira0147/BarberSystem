import { createHash, randomBytes } from "crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserBarberIdForTenant,
  requireTenantRole,
} from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { getAllowedActiveBarbers } from "@/lib/billing";
import { withTransaction, queryMany, queryOne, type SqlConnection } from "@/lib/sql";
import { sendEmail, verifySmtp } from "@/lib/mailer";

export const runtime = "nodejs";

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function getAppUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");

  const origin = req.headers.get("origin")?.trim();
  if (origin) return origin.replace(/\/$/, "");

  const host = req.headers.get("host")?.trim();
  if (host) {
    const protocol = host.includes("localhost") || host.includes("127.0.0.1") ? "http" : "https";
    return `${protocol}://${host}`;
  }

  return "http://localhost:3000";
}

async function ensureActivationTable(conn: SqlConnection) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS user_activation_tokens (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id BIGINT UNSIGNED NOT NULL,
      token_hash CHAR(64) NOT NULL,
      expires_at DATETIME(3) NOT NULL,
      created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (id),
      UNIQUE KEY uq_user_activation_tokens_token_hash (token_hash),
      KEY idx_user_activation_tokens_user (user_id),
      CONSTRAINT fk_user_activation_tokens_user
        FOREIGN KEY (user_id) REFERENCES users(id)
        ON DELETE CASCADE
        ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
}

type CreateBarberBody = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  active?: boolean;
};

type BarberRow = RowDataPacket & {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  active: number;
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

  type GetResult = { ok: true; barbers: unknown[] } | { ok: false; error: string };

  const result: GetResult = await withTransaction(async (conn) => {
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

      const row = await queryOne<BarberRow>(
        conn,
        `
          SELECT id, name, email, phone, active, created_at
          FROM barbers
          WHERE tenant_id = ?
            AND id = ?
          LIMIT 1
        `,
        [tenantId, myBarberId],
      );
      if (!row) return { ok: false as const, error: "Barbeiro não encontrado." };

      return {
        ok: true as const,
        barbers: [
          {
            id: row.id,
            name: row.name,
            email: row.email,
            phone: row.phone,
            active: Boolean(row.active),
            createdAt: row.created_at,
          },
        ],
      };
    }

    const rows = await queryMany<BarberRow>(
      conn,
      `
        SELECT id, name, email, phone, active, created_at
        FROM barbers
        WHERE tenant_id = ?
        ORDER BY id DESC
      `,
      [tenantId],
    );

    const barbers = rows.map((b) => ({
      id: b.id,
      name: b.name,
      email: b.email,
      phone: b.phone,
      active: Boolean(b.active),
      createdAt: b.created_at,
    }));

    return { ok: true as const, barbers };
  });

  if (!result.ok) {
    const status =
      result.error === "Sessão inválida."
        ? 401
        : result.error === "Barbeiro não encontrado."
          ? 404
          : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ barbers: result.barbers });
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

  const body = (await req.json().catch(() => ({}))) as CreateBarberBody;
  const name = body.name?.trim();
  const email = body.email?.trim()?.toLowerCase() ?? "";
  const phone = body.phone?.trim() || null;
  const active = body.active ?? true;

  if (!name) return jsonError(400, "name é obrigatório.");
  if (!email) return jsonError(400, "email é obrigatório.");

  const appUrl = getAppUrl(req);

  type CreateResult =
    | { ok: true; barberId: number; activation: { to: string; name: string; token: string } | null }
    | { ok: false; error: string };

  const created: CreateResult = await withTransaction(async (conn) => {
      const user = await getUserFromSession(conn, token);
      if (!user) return { ok: false as const, error: "Sessão inválida." };

      const access = await requireTenantRole(conn, user.id, tenantId, [
        "owner",
        "manager",
      ]);
      if (!access.ok) return { ok: false as const, error: "Sem permissão." };

      if (active) {
        type CountRow = RowDataPacket & { c: number };
        const allowed = await getAllowedActiveBarbers(conn, tenantId);
        if (allowed <= 0) {
          return { ok: false as const, error: "Assinatura não configurada." };
        }
        const countRow = await queryOne<CountRow>(
          conn,
          "SELECT COUNT(*) as c FROM barbers WHERE tenant_id = ? AND active = 1",
          [tenantId],
        );
        const currentActive = countRow?.c ?? 0;
        if (currentActive >= allowed) {
          return { ok: false as const, error: "Limite de barbeiros do plano atingido." };
        }
      }

      type ExistingUserRow = RowDataPacket & {
        id: number;
        status: "active" | "inactive";
        password_hash: string | null;
      };
      const existingUser = await queryOne<ExistingUserRow>(
        conn,
        "SELECT id, status, password_hash FROM users WHERE email = ? LIMIT 1",
        [email],
      );

      let userId: number;
      let needsActivation = false;

      if (existingUser) {
        userId = existingUser.id;
        needsActivation = existingUser.status !== "active" || !existingUser.password_hash;
      } else {
        const [createdUser] = await conn.execute<ResultSetHeader>(
          "INSERT INTO users (email, password_hash, name, phone, status) VALUES (?, NULL, ?, ?, 'inactive')",
          [email, name, phone],
        );
        userId = Number(createdUser.insertId);
        needsActivation = true;
      }

      const membership = await queryOne<RowDataPacket & { role: string }>(
        conn,
        "SELECT role FROM tenant_users WHERE tenant_id = ? AND user_id = ? LIMIT 1",
        [tenantId, userId],
      );
      if (membership && membership.role !== "barber") {
        return { ok: false as const, error: "Usuário já faz parte dessa barbearia." };
      }

      if (!membership) {
        await conn.execute<ResultSetHeader>(
          "INSERT INTO tenant_users (tenant_id, user_id, role) VALUES (?, ?, 'barber')",
          [tenantId, userId],
        );
      }

      const existingBarber = await queryOne<RowDataPacket & { id: number }>(
        conn,
        "SELECT id FROM barbers WHERE tenant_id = ? AND user_id = ? LIMIT 1",
        [tenantId, userId],
      );
      if (existingBarber) return { ok: false as const, error: "Barbeiro já existe para esse email." };

      const [res] = await conn.execute<ResultSetHeader>(
        "INSERT INTO barbers (tenant_id, user_id, name, email, phone, active) VALUES (?, ?, ?, ?, ?, ?)",
        [tenantId, userId, name, email, phone, active ? 1 : 0],
      );
      const barberId = Number(res.insertId);

      if (!needsActivation) return { ok: true as const, barberId, activation: null };

      await ensureActivationTable(conn);
      await conn.execute<ResultSetHeader>("DELETE FROM user_activation_tokens WHERE user_id = ?", [
        userId,
      ]);
      const rawToken = randomBytes(32).toString("hex");
      const tokenHash = sha256Hex(rawToken);
      await conn.execute<ResultSetHeader>(
        "INSERT INTO user_activation_tokens (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(3), INTERVAL 7 DAY))",
        [userId, tokenHash],
      );
      return { ok: true as const, barberId, activation: { to: email, name, token: rawToken } };
  });

  if (!created.ok) {
    const status =
      created.error === "Sessão inválida." ? 401 : created.error === "Sem permissão." ? 403 : 409;
    return jsonError(status, created.error);
  }

  let emailSent = false;
  let emailError: string | null = null;
  if (created.activation) {
    const link = `${appUrl}/ativar?token=${encodeURIComponent(created.activation.token)}`;
    const subject = "Bem-vindo ao BarberSistem — ative sua conta";
    const text = `Olá ${created.activation.name}!\n\nSua conta foi criada no BarberSistem.\n\nPara ativar e definir sua senha, acesse:\n${link}\n\nSe você não solicitou isso, ignore este email.`;
    const html = `
      <div style="margin:0;padding:0;background:#0b1020">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#0b1020;padding:24px 0">
          <tr>
            <td align="center">
              <table role="presentation" cellpadding="0" cellspacing="0" width="600" style="max-width:600px;width:100%;border-collapse:separate;background:#0f172a;border:1px solid #1f2a44;border-radius:14px;box-shadow:0 18px 40px rgba(0,0,0,0.35);font-family:Arial,Helvetica,sans-serif;color:#e5e7eb">
                <tr>
                  <td style="padding:22px 24px 8px 24px;border-bottom:1px solid #1f2a44">
                    <div style="font-size:20px;font-weight:900;color:#fff">BarberSistem</div>
                    <div style="font-size:12px;color:#9ca3af;margin-top:4px">Ativação de conta</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:24px">
                    <div style="font-size:16px;line-height:1.5;color:#e5e7eb">Olá <strong style="color:#fff">${created.activation.name}</strong>,</div>
                    <div style="height:10px"></div>
                    <div style="font-size:14px;line-height:1.6;color:#cbd5e1">
                      Sua conta foi criada no BarberSistem. Para ativar e definir sua senha, utilize o botão abaixo.
                    </div>
                    <div style="height:18px"></div>
                    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto">
                      <tr>
                        <td align="center" bgcolor="#4f46e5" style="border-radius:10px">
                          <a href="${link}" style="display:inline-block;padding:12px 18px;border-radius:10px;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:800;font-size:14px">
                            Ativar conta
                          </a>
                        </td>
                      </tr>
                    </table>
                    <div style="height:18px"></div>
                    <div style="font-size:12px;line-height:1.6;color:#94a3b8">
                      Se o botão não funcionar, copie e cole o link no navegador:
                    </div>
                    <div style="height:6px"></div>
                    <div style="word-break:break-all;font-size:12px;line-height:1.6">
                      <a href="${link}" style="color:#93c5fd;text-decoration:none">${link}</a>
                    </div>
                    <div style="height:18px"></div>
                    <div style="font-size:12px;line-height:1.6;color:#64748b">
                      Se você não solicitou este acesso, ignore este email.
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 24px;border-top:1px solid #1f2a44">
                    <div style="font-size:11px;color:#64748b">
                      © ${new Date().getFullYear()} BarberSistem. Todos os direitos reservados.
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
    try {
      await verifySmtp().catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`Falha ao conectar ao SMTP (${msg})`);
      });
      await sendEmail({
        to: created.activation.to,
        subject,
        text,
        html,
      });
      emailSent = true;
    } catch (e) {
      const err = e as Error;
      emailSent = false;
      emailError = err?.message?.slice(0, 300) || "Falha desconhecida ao enviar email";
      console.error("SMTP send error:", emailError);
    }
  }

  return jsonOk({ barber: { id: created.barberId }, emailSent, ...(emailError ? { emailError } : {}) }, 201);
}
