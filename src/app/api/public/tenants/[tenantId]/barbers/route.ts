import type { RowDataPacket } from "mysql2";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type BarberRow = RowDataPacket & {
  id: number;
  name: string;
  active: number;
  created_at: Date;
};

export async function GET(
  req: Request,
  ctx: { params: Promise<{ tenantId: string }> },
) {
  const { tenantId: tenantIdRaw } = await ctx.params;
  const tenantKey = tenantIdRaw.trim();
  const tenantIdNum = Number(tenantKey);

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

    const rows = await queryMany<BarberRow>(
      conn,
      `
        SELECT id, name, active, created_at
        FROM barbers
        WHERE tenant_id = ?
          AND active = 1
        ORDER BY id DESC
      `,
      [tenantId],
    );

    const barbers = rows.map((b) => ({
      id: b.id,
      name: b.name,
      active: Boolean(b.active),
      createdAt: b.created_at,
    }));

    return { ok: true as const, barbers };
  });

  if (!result.ok) return jsonError(404, "Barbearia não encontrada.");

  return jsonOk({ barbers: result.barbers });
}
