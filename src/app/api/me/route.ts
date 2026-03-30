import { jsonError, jsonOk } from "@/lib/http";
import {
  getSessionTokenFromRequest,
  getUserFromSession,
  getUserTenants,
} from "@/lib/auth";
import { withTransaction } from "@/lib/sql";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const };
    const tenants = await getUserTenants(conn, user.id);
    return { ok: true as const, user, tenants };
  });

  if (!result.ok) return jsonError(401, "Sessão inválida.");

  return jsonOk({ user: result.user, tenants: result.tenants });
}
