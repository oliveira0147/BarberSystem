import { createHash, randomBytes } from "crypto";
import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { NextResponse } from "next/server";
import type { SqlConnection } from "@/lib/sql";
import { queryMany, queryOne } from "@/lib/sql";

const SESSION_COOKIE_NAME = "bs_session";
const SESSION_DAYS = 30;

export type AuthedUser = {
  id: number;
  email: string;
  name: string;
};

export type TenantRole = "owner" | "manager" | "reception" | "barber";

type SessionUserRow = RowDataPacket & {
  id: number;
  email: string;
  name: string;
};

export function getSessionTokenFromRequest(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie") ?? "";
  const token = getCookie(cookieHeader, SESSION_COOKIE_NAME);
  return token && token.length > 0 ? token : null;
}

export function setSessionCookie(
  res: NextResponse,
  token: string,
  expiresAt: Date,
) {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(0),
  });
}

export async function createSession(
  conn: SqlConnection,
  userId: number,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);

  await conn.execute<ResultSetHeader>(
    "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES (?, ?, ?)",
    [userId, tokenHash, expiresAt],
  );

  return { token, expiresAt };
}

export async function revokeSession(conn: SqlConnection, token: string) {
  const tokenHash = sha256Hex(token);
  await conn.execute<ResultSetHeader>(
    "UPDATE sessions SET revoked_at = NOW(3) WHERE token_hash = ? AND revoked_at IS NULL",
    [tokenHash],
  );
}

export async function getUserFromSession(
  conn: SqlConnection,
  token: string,
): Promise<AuthedUser | null> {
  const tokenHash = sha256Hex(token);

  const row = await queryOne<SessionUserRow>(
    conn,
    `
      SELECT u.id, u.email, u.name
      FROM sessions s
      INNER JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
        AND s.revoked_at IS NULL
        AND s.expires_at > NOW(3)
        AND u.status = 'active'
      LIMIT 1
    `,
    [tokenHash],
  );

  if (!row) return null;

  await conn.execute<ResultSetHeader>(
    "UPDATE sessions SET last_seen_at = NOW(3) WHERE token_hash = ?",
    [tokenHash],
  );

  return { id: row.id, email: row.email, name: row.name };
}

type TenantMembershipRow = RowDataPacket & {
  tenant_id: number;
  role: TenantRole;
  tenant_name: string;
  tenant_slug: string;
};

export async function getUserTenants(conn: SqlConnection, userId: number) {
  const rows = await queryMany<TenantMembershipRow>(
    conn,
    `
      SELECT tu.tenant_id, tu.role, t.name as tenant_name, t.slug as tenant_slug
      FROM tenant_users tu
      INNER JOIN tenants t ON t.id = tu.tenant_id
      WHERE tu.user_id = ?
      ORDER BY tu.tenant_id DESC
    `,
    [userId],
  );

  return rows.map((r) => ({
    tenantId: r.tenant_id,
    role: r.role,
    name: r.tenant_name,
    slug: r.tenant_slug,
  }));
}

export async function requireTenantRole(
  conn: SqlConnection,
  userId: number,
  tenantId: number,
  allowed: Array<TenantRole>,
): Promise<{ ok: true; role: TenantRole } | { ok: false }> {
  type RoleRow = RowDataPacket & { role: TenantRole };
  const row = await queryOne<RoleRow>(
    conn,
    "SELECT role FROM tenant_users WHERE tenant_id = ? AND user_id = ? LIMIT 1",
    [tenantId, userId],
  );
  if (!row) return { ok: false };
  if (!allowed.includes(row.role)) return { ok: false };
  return { ok: true, role: row.role };
}

export async function getUserBarberIdForTenant(
  conn: SqlConnection,
  userId: number,
  tenantId: number,
): Promise<number | null> {
  const row = await queryOne<RowDataPacket & { id: number }>(
    conn,
    "SELECT id FROM barbers WHERE tenant_id = ? AND user_id = ? AND active = 1 LIMIT 1",
    [tenantId, userId],
  );
  return row ? Number(row.id) : null;
}

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

function getCookie(cookieHeader: string, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const rawValue = part.slice(idx + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
}
