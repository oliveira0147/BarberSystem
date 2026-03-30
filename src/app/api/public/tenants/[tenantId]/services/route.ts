import type { RowDataPacket } from "mysql2";
import { jsonError, jsonOk } from "@/lib/http";
import { withTransaction, queryMany, queryOne } from "@/lib/sql";

export const runtime = "nodejs";

type ServiceRow = RowDataPacket & {
  id: number;
  barber_id: number | null;
  name: string;
  duration_minutes: number;
  price_cents: number;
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

  const url = new URL(req.url);
  const barberIdRaw = url.searchParams.get("barberId");
  const barberId = barberIdRaw ? Number(barberIdRaw) : null;
  if (barberIdRaw && !Number.isFinite(barberId)) {
    return jsonError(400, "barberId inválido.");
  }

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

    let where = "tenant_id = ? AND active = 1";
    const params: unknown[] = [tenantId];
    if (barberIdRaw) {
      where += " AND barber_id = ?";
      params.push(barberId);
    }

    const rows = await queryMany<ServiceRow>(
      conn,
      `
        SELECT id, barber_id, name, duration_minutes, price_cents, active, created_at
        FROM services
        WHERE ${where}
        ORDER BY id DESC
      `,
      params,
    );

    const services = rows.map((s) => ({
      id: s.id,
      barberId: s.barber_id,
      name: s.name,
      durationMinutes: s.duration_minutes,
      priceCents: s.price_cents,
      active: Boolean(s.active),
      createdAt: s.created_at,
    }));

    return { ok: true as const, services };
  });

  if (!result.ok) return jsonError(404, "Barbearia não encontrada.");

  return jsonOk({ services: result.services });
}
