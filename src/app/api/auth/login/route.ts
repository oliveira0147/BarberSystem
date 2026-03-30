import type { RowDataPacket } from "mysql2";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { createSession, getUserTenants, setSessionCookie } from "@/lib/auth";
import { verifyPassword } from "@/lib/security";
import { withTransaction, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type LoginBody = {
  email?: string;
  password?: string;
};

type UserRow = RowDataPacket & {
  id: number;
  email: string;
  name: string;
  password_hash: string | null;
  status: "active" | "inactive";
};

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as LoginBody;
  const email = body.email?.trim().toLowerCase();
  const password = body.password ?? "";

  if (!email) return jsonError(400, "email é obrigatório.");
  if (!password) return jsonError(400, "password é obrigatório.");

  const result = await withTransaction(async (conn) => {
    const user = await queryOne<UserRow>(
      conn,
      `
        SELECT id, email, name, password_hash, status
        FROM users
        WHERE email = ?
        LIMIT 1
      `,
      [email],
    );

    if (!user || user.status !== "active" || !user.password_hash) {
      return { ok: false as const };
    }

    const isValid = verifyPassword(password, user.password_hash);
    if (!isValid) return { ok: false as const };

    const session = await createSession(conn, user.id);
    const tenants = await getUserTenants(conn, user.id);

    return {
      ok: true as const,
      user: { id: user.id, email: user.email, name: user.name },
      session,
      tenants,
    };
  });

  if (!result.ok) return jsonError(401, "Credenciais inválidas.");

  const res = NextResponse.json(
    { ok: true, user: result.user, tenants: result.tenants },
    { status: 200 },
  );
  setSessionCookie(res, result.session.token, result.session.expiresAt);
  return res;
}
