import type { RowDataPacket } from "mysql2";
import { jsonOk } from "@/lib/http";
import { withTransaction, queryMany } from "@/lib/sql";

export const runtime = "nodejs";

type PlanRow = RowDataPacket & {
  id: number;
  code: string;
  name: string;
  included_barbers: number;
  price_cents: number;
  extra_barber_price_cents: number;
  billing_interval: "month" | "year";
  status: "active" | "inactive";
};

export async function GET() {
  const plans = await withTransaction(async (conn) => {
    const rows = await queryMany<PlanRow>(
      conn,
      `
        SELECT id, code, name, included_barbers, price_cents, extra_barber_price_cents, billing_interval, status
        FROM plans
        WHERE status = 'active'
        ORDER BY price_cents ASC
      `,
    );

    return rows.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      includedBarbers: p.included_barbers,
      priceCents: p.price_cents,
      extraBarberPriceCents: p.extra_barber_price_cents,
      billingInterval: p.billing_interval,
    }));
  });

  return jsonOk({ plans });
}

