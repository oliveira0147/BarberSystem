import { NextResponse } from "next/server";
import {
  clearSessionCookie,
  getSessionTokenFromRequest,
  revokeSession,
} from "@/lib/auth";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const token = getSessionTokenFromRequest(req);

  if (token) {
    await withTransaction(async (conn) => {
      await revokeSession(conn, token);
      return null;
    });
  }

  const res = NextResponse.json({ ok: true }, { status: 200 });
  clearSessionCookie(res);
  return res;
}
