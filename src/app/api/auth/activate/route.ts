import { createHash } from "crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { jsonError, jsonOk } from "@/lib/http";
import { hashPassword } from "@/lib/security";
import { withTransaction, queryOne, type SqlConnection } from "@/lib/sql";

export const runtime = "nodejs";

type ActivateBody = {
  token?: string;
  password?: string;
};

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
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

type TokenRow = RowDataPacket & {
  id: number;
  user_id: number;
  expires_at: Date;
};

type UserRow = RowDataPacket & {
  id: number;
  status: "active" | "inactive";
  password_hash: string | null;
};

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as ActivateBody;
  const token = body.token?.trim() ?? "";
  const password = body.password ?? "";

  if (!token) return jsonError(400, "token é obrigatório.");
  if (password.length < 8) return jsonError(400, "password deve ter no mínimo 8 caracteres.");

  const tokenHash = sha256Hex(token);
  const passwordHash = hashPassword(password);

  const result = await withTransaction(async (conn) => {
    await ensureActivationTable(conn);

    const tokenRow = await queryOne<TokenRow>(
      conn,
      `
        SELECT id, user_id, expires_at
        FROM user_activation_tokens
        WHERE token_hash = ?
          AND expires_at > NOW(3)
        LIMIT 1
      `,
      [tokenHash],
    );
    if (!tokenRow) return { ok: false as const, error: "Token inválido ou expirado." };

    const user = await queryOne<UserRow>(
      conn,
      "SELECT id, status, password_hash FROM users WHERE id = ? LIMIT 1",
      [tokenRow.user_id],
    );
    if (!user) return { ok: false as const, error: "Token inválido ou expirado." };

    if (user.status !== "active" || !user.password_hash) {
      await conn.execute<ResultSetHeader>(
        "UPDATE users SET password_hash = ?, status = 'active' WHERE id = ?",
        [passwordHash, user.id],
      );
    }

    await conn.execute<ResultSetHeader>("DELETE FROM user_activation_tokens WHERE id = ?", [tokenRow.id]);

    return { ok: true as const };
  });

  if (!result.ok) return jsonError(400, result.error);

  return jsonOk({ ok: true });
}

