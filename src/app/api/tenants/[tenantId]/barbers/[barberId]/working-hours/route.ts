import type { ResultSetHeader, RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { getSessionTokenFromRequest, getUserBarberIdForTenant, getUserFromSession, requireTenantRole } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type WorkingHourRow = RowDataPacket & {
  weekday: number;
  start_time: string;
  end_time: string;
};

type WorkingHourInput = {
  weekday: number;
  start?: string;
  end?: string;
};

function isTime(s?: string | null) {
  if (!s) return false;
  return /^\d{2}:\d{2}$/.test(s.trim());
}

async function ensureTable(conn: PoolConnection) {
  const exists = await queryOne<RowDataPacket & { cnt: number }>(
    conn,
    `
      SELECT COUNT(*) AS cnt
      FROM INFORMATION_SCHEMA.TABLES
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'barber_working_hours'
    `,
  );
  if ((exists?.cnt ?? 0) === 0) {
    await conn.query(`
      CREATE TABLE barber_working_hours (
        tenant_id INT NOT NULL,
        barber_id INT NOT NULL,
        weekday TINYINT NOT NULL,
        start_time TIME NOT NULL,
        end_time TIME NOT NULL,
        PRIMARY KEY (tenant_id, barber_id, weekday)
      )
    `);
  } else {
    const hasStart = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'barber_working_hours'
          AND COLUMN_NAME = 'start_time'
      `,
    );
    if ((hasStart?.cnt ?? 0) === 0) {
      await conn.query(`ALTER TABLE barber_working_hours ADD COLUMN start_time TIME NOT NULL`);
    }
    const hasEnd = await queryOne<RowDataPacket & { cnt: number }>(
      conn,
      `
        SELECT COUNT(*) AS cnt
        FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'barber_working_hours'
          AND COLUMN_NAME = 'end_time'
      `,
    );
    if ((hasEnd?.cnt ?? 0) === 0) {
      await conn.query(`ALTER TABLE barber_working_hours ADD COLUMN end_time TIME NOT NULL`);
    }
  }
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const barberId = Number(barberIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const result = await withTransaction(async (conn) => {
    await ensureTable(conn);

    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Não autenticado." };
    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };
    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId || myBarberId !== barberId) return { ok: false as const, error: "Sem permissão." };
    }

    const rows = await queryMany<WorkingHourRow>(
      conn,
      `
        SELECT weekday, start_time, end_time
        FROM barber_working_hours
        WHERE tenant_id = ?
          AND barber_id = ?
        ORDER BY weekday ASC
      `,
      [tenantId, barberId],
    );

    const hours = rows.map((r) => ({
      weekday: r.weekday,
      start: r.start_time.slice(0, 5),
      end: r.end_time.slice(0, 5),
    }));

    return { ok: true as const, hours };
  });

  if (!result.ok) {
    const status = result.error === "Não autenticado." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ hours: result.hours });
}

export async function PUT(
  req: Request,
  ctx: { params: Promise<{ tenantId: string; barberId: string }> },
) {
  const { tenantId: tenantIdRaw, barberId: barberIdRaw } = await ctx.params;
  const tenantId = Number(tenantIdRaw);
  const barberId = Number(barberIdRaw);
  if (!Number.isFinite(tenantId)) return jsonError(400, "tenantId inválido.");
  if (!Number.isFinite(barberId)) return jsonError(400, "barberId inválido.");

  const token = getSessionTokenFromRequest(req);
  if (!token) return jsonError(401, "Não autenticado.");

  const body = (await req.json().catch(() => ({}))) as { hours?: WorkingHourInput[] };
  const hours = Array.isArray(body.hours) ? body.hours : [];

  const result = await withTransaction(async (conn) => {
    await ensureTable(conn);

    const user = await getUserFromSession(conn, token);
    if (!user) return { ok: false as const, error: "Não autenticado." };
    const access = await requireTenantRole(conn, user.id, tenantId, [
      "owner",
      "manager",
      "reception",
      "barber",
    ]);
    if (!access.ok) return { ok: false as const, error: "Sem permissão." };
    if (access.role === "barber") {
      const myBarberId = await getUserBarberIdForTenant(conn, user.id, tenantId);
      if (!myBarberId || myBarberId !== barberId) return { ok: false as const, error: "Sem permissão." };
    }

    for (const h of hours) {
      const w = Number(h.weekday);
      const s = h.start?.trim();
      const e = h.end?.trim();
      if (!Number.isFinite(w) || w < 0 || w > 6) continue;
      if (isTime(s) && isTime(e)) {
        await conn.query<ResultSetHeader>(
          `
            INSERT INTO barber_working_hours (tenant_id, barber_id, weekday, start_time, end_time)
            VALUES (?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE start_time = VALUES(start_time), end_time = VALUES(end_time)
          `,
          [tenantId, barberId, w, s, e],
        );
      } else {
        await conn.query(
          `
            DELETE FROM barber_working_hours
            WHERE tenant_id = ? AND barber_id = ? AND weekday = ?
          `,
          [tenantId, barberId, w],
        );
      }
    }

    return { ok: true as const };
  });

  if (!result.ok) {
    const status = result.error === "Não autenticado." ? 401 : 403;
    return jsonError(status, result.error);
  }

  return jsonOk({ ok: true });
}
