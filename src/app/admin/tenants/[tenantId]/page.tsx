"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";

type OverviewResponse =
  | {
      ok: true;
      overview: {
        barbers: { active: number; allowed: number };
        customers: { total: number };
        appointments: { today: number; next7Days: number };
        orders: { open: number; paidLast30DaysTotalCents: number };
        inventory: {
          lowStockThreshold: number;
          lowStock: Array<{ id: number; name: string; stockQty: number }>;
        };
      };
    }
  | { ok: false; error: string };

function formatMoneyBRL(cents: number) {
  const v = cents / 100;
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function TenantAdminPage() {
  const params = useParams<{ tenantId: string }>();
  const tenantId = Number(params?.tenantId);
  const tenantIdValid = Number.isFinite(tenantId);
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantIdValid) return;

    let canceled = false;
    fetch(`/api/tenants/${tenantId}/admin/overview`, { credentials: "include" })
      .then((r) => r.json())
      .then((j) => {
        if (canceled) return;
        setData(j as OverviewResponse);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar.");
      });

    return () => {
      canceled = true;
    };
  }, [tenantId, tenantIdValid]);

  const content = useMemo(() => {
    if (!tenantIdValid) return <div>tenantId inválido.</div>;
    if (error) return <div>{error}</div>;
    if (!data) return <div>Carregando...</div>;
    if (!data.ok) return <div>{data.error}</div>;

    const o = data.overview;

    return (
      <div style={{ display: "grid", gap: 16 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Barbeiros ativos</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>
              {o.barbers.active} / {o.barbers.allowed}
            </div>
          </div>
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Clientes</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{o.customers.total}</div>
          </div>
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Agendamentos hoje</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{o.appointments.today}</div>
          </div>
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Próximos 7 dias</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{o.appointments.next7Days}</div>
          </div>
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Pedidos em aberto</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{o.orders.open}</div>
          </div>
          <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Vendas (últimos 30 dias)</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{formatMoneyBRL(o.orders.paidLast30DaysTotalCents)}</div>
          </div>
        </div>

        <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <div style={{ fontWeight: 700 }}>Estoque baixo</div>
            <div style={{ fontSize: 12, color: "#6b7280" }}>≤ {o.inventory.lowStockThreshold}</div>
          </div>

          {o.inventory.lowStock.length === 0 ? (
            <div style={{ marginTop: 8, color: "#6b7280" }}>Nenhum produto com estoque baixo.</div>
          ) : (
            <div style={{ marginTop: 8, display: "grid", gap: 8 }}>
              {o.inventory.lowStock.map((p) => (
                <div
                  key={p.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: 10,
                    border: "1px solid #f3f4f6",
                    borderRadius: 8,
                  }}
                >
                  <div>{p.name}</div>
                  <div style={{ fontVariantNumeric: "tabular-nums", color: "#6b7280" }}>
                    {p.stockQty}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <Link href="/admin" style={{ fontSize: 14 }}>
            Voltar
          </Link>
          <Link href={`/docs`} style={{ fontSize: 14 }}>
            Docs
          </Link>
        </div>
      </div>
    );
  }, [data, error, tenantIdValid]);

  return (
    <div style={{ padding: 24, maxWidth: 900, margin: "0 auto" }}>
      <h1 style={{ margin: 0 }}>Dashboard</h1>
      <div style={{ marginTop: 16 }}>{content}</div>
    </div>
  );
}
