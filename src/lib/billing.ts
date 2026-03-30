import type { RowDataPacket } from "mysql2";
import type { SqlConnection } from "@/lib/sql";
import { queryOne } from "@/lib/sql";

type SubscriptionRow = RowDataPacket & {
  seats_override: number | null;
  included_barbers: number;
};

export async function getAllowedActiveBarbers(
  conn: SqlConnection,
  tenantId: number,
): Promise<number> {
  const row = await queryOne<SubscriptionRow>(
    conn,
    `
      SELECT s.seats_override, p.included_barbers
      FROM subscriptions s
      INNER JOIN plans p ON p.id = s.plan_id
      WHERE s.tenant_id = ?
      LIMIT 1
    `,
    [tenantId],
  );

  if (!row) return 0;
  if (row.seats_override !== null) return row.seats_override;
  return row.included_barbers;
}

type StatusRow = RowDataPacket & {
  status: "trialing" | "active" | "past_due" | "canceled";
  current_period_start: Date;
  current_period_end: Date | null;
};

export async function ensureTenantSubscriptionAllowed(
  conn: SqlConnection,
  tenantId: number,
): Promise<{ ok: true } | { ok: false; error: "Assinatura expirada." }> {
  const row = await queryOne<StatusRow>(
    conn,
    `
      SELECT status, current_period_start, current_period_end
      FROM subscriptions
      WHERE tenant_id = ?
      LIMIT 1
    `,
    [tenantId],
  );
  if (!row) return { ok: false, error: "Assinatura expirada." };
  const status = row.status;
  const start = row.current_period_start;
  const end = row.current_period_end;
  const now = new Date();
  const trialEnd =
    end ??
    new Date(new Date(start).getTime() + 7 * 24 * 60 * 60 * 1000);
  const inTrial =
    status === "trialing" && trialEnd.getTime() > now.getTime();
  const active = status === "active";
  if (inTrial || active) return { ok: true };
  return { ok: false, error: "Assinatura expirada." };
}
