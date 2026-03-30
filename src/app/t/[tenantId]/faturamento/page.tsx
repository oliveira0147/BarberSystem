"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import dynamic from "next/dynamic";

const ReactApexChart = dynamic(() => import("react-apexcharts"), { ssr: false });

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

type PaymentMethod = "cash" | "pix" | "card" | "other" | null;

type SalesResponse =
  | {
      sales: Array<{
        id: number;
        customerId: number | null;
        customerName: string | null;
        channel: "in_store" | "online";
        totalCents: number;
        createdAt: string;
        paymentMethod: PaymentMethod;
      }>;
      summary: {
        totalCents: number;
        byMethod?: Array<{ method: PaymentMethod; count: number; totalCents: number }>;
        byDay?: Array<{ date: string; count: number; totalCents: number }>;
      };
      pagination: { total: number; limit: number; offset: number };
    }
  | { error: string };

function centsToBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function methodLabel(m: PaymentMethod) {
  if (m === "cash") return "Dinheiro";
  if (m === "pix") return "Pix";
  if (m === "card") return "Cartão";
  if (m === "other") return "Outros";
  return "—";
}

function toStartDateTime(date: string) {
  return `${date}T00:00:00`;
}

function toEndDateTime(date: string) {
  return `${date}T23:59:59`;
}

function shortDateLabel(isoDate: string) {
  const d = new Date(`${isoDate}T00:00:00`);
  if (!Number.isFinite(d.getTime())) return isoDate;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

export default function FaturamentoPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);

  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sales, setSales] = useState<SalesResponse | null>(null);

  const [start, setStart] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [end, setEnd] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const canSee = role === "owner" || role === "manager" || role === "reception";

  const fetchTenant = useCallback(async () => {
    const r = await fetch("/api/tenants", { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as TenantsResponse | null;
    if (!j || !j.ok) return null;
    const id = Number(tenantKey);
    const m = Number.isFinite(id)
      ? j.tenants.find((t) => t.tenantId === id)
      : j.tenants.find((t) => t.slug === tenantKey);
    if (!m) return null;
    return { tenantId: m.tenantId, role: m.role, slug: m.slug };
  }, [router, tenantKey]);

  const fetchSales = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const qs: string[] = [`limit=${limit}`, `offset=${offset}`];
    if (start.trim()) qs.push(`start=${encodeURIComponent(toStartDateTime(start.trim()))}`);
    if (end.trim()) qs.push(`end=${encodeURIComponent(toEndDateTime(end.trim()))}`);
    const r = await fetch(`/api/tenants/${id}/sales?${qs.join("&")}`, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as SalesResponse | null;
    if (!j) return { error: "Falha ao carregar faturamento." } as SalesResponse;
    return j;
  }, [end, limit, offset, router, start, tenantId]);

  useEffect(() => {
    if (!tenantKey.trim()) {
      router.replace("/app");
      return;
    }
    let canceled = false;
    (async () => {
      try {
        const t = await fetchTenant();
        if (canceled) return;
        if (!t) {
          router.replace("/app");
          return;
        }
        setTenantId(t.tenantId);
        setRole(t.role);
        localStorage.setItem("barbersaas:lastTenantId", String(t.tenantId));
        localStorage.setItem("barbersaas:lastTenantSlug", t.slug);
        if (t.role === "barber") {
          setSales(null);
          setError(null);
          return;
        }
        const s = await fetchSales(t.tenantId);
        if (canceled) return;
        setError(null);
        if (s) setSales(s);
      } catch {
        if (canceled) return;
        setError("Falha ao carregar faturamento.");
      }
    })();
    return () => {
      canceled = true;
    };
  }, [fetchSales, fetchTenant, router, tenantKey]);

  useEffect(() => {
    if (tenantId === null) return;
    if (!canSee) return;
    let canceled = false;
    fetchSales()
      .then((j) => {
        if (canceled || !j) return;
        setSales(j);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar faturamento.");
      });
    return () => {
      canceled = true;
    };
  }, [canSee, fetchSales, tenantId]);

  const summary = useMemo(() => {
    if (!sales || "error" in sales) return null;
    const byMethod = sales.summary.byMethod ?? [];
    const byDay = sales.summary.byDay ?? [];
    const dayLabels = byDay.map((d) => shortDateLabel(d.date));
    const daySeries = byDay.map((d) => Math.round(Number(d.totalCents ?? 0) / 100));
    const methodLabels = byMethod.map((m) => methodLabel(m.method));
    const methodSeries = byMethod.map((m) => Math.round(Number(m.totalCents ?? 0) / 100));
    return (
      <div className="grid" style={{ gap: 10 }}>
        <div className="grid cards">
          <div className="card">
            <div className="label">Total no período</div>
            <div className="title">{centsToBRL(sales.summary.totalCents)}</div>
          </div>
          <div className="card">
            <div className="label">Vendas</div>
            <div className="metric">{sales.pagination.total}</div>
          </div>
        </div>
        {byDay.length ? (
          <div className="card">
            <div className="label">Vendas por dia</div>
            <div style={{ marginTop: 10 }}>
              <ReactApexChart
                type="area"
                height={220}
                series={[{ name: "Vendas (R$)", data: daySeries }]}
                options={{
                  chart: {
                    background: "transparent",
                    toolbar: { show: false },
                    animations: { enabled: true },
                    foreColor: "rgba(255,255,255,0.75)",
                  },
                  theme: { mode: "dark" },
                  dataLabels: { enabled: false },
                  stroke: { curve: "smooth", width: 3 },
                  fill: {
                    type: "gradient",
                    gradient: { shadeIntensity: 0.4, opacityFrom: 0.35, opacityTo: 0.05, stops: [0, 90, 100] },
                  },
                  colors: ["#6366f1"],
                  grid: { borderColor: "rgba(148,163,184,0.14)" },
                  xaxis: {
                    categories: dayLabels,
                    labels: { style: { colors: "rgba(255,255,255,0.65)" } },
                    axisBorder: { color: "rgba(148,163,184,0.14)" },
                    axisTicks: { color: "rgba(148,163,184,0.14)" },
                  },
                  yaxis: {
                    labels: {
                      style: { colors: "rgba(255,255,255,0.65)" },
                      formatter: (v) => `R$ ${Math.round(v)}`,
                    },
                  },
                  tooltip: {
                    theme: "dark",
                    y: {
                      formatter: (v) => centsToBRL(Math.round(v) * 100),
                    },
                  },
                }}
              />
            </div>
          </div>
        ) : null}
        {byMethod.length ? (
          <div className="card">
            <div className="label">Por forma de pagamento</div>
            <div className="grid" style={{ gap: 10, marginTop: 10 }}>
              <ReactApexChart
                type="donut"
                height={260}
                series={methodSeries}
                options={{
                  chart: {
                    background: "transparent",
                    toolbar: { show: false },
                    animations: { enabled: true },
                    foreColor: "rgba(255,255,255,0.75)",
                  },
                  theme: { mode: "dark" },
                  labels: methodLabels,
                  legend: {
                    position: "bottom",
                    labels: { colors: "rgba(255,255,255,0.75)" },
                  },
                  colors: ["#22c55e", "#6366f1", "#f59e0b", "#94a3b8"],
                  dataLabels: { enabled: false },
                  stroke: { width: 0 },
                  plotOptions: {
                    pie: {
                      donut: {
                        size: "70%",
                        labels: {
                          show: true,
                          name: { show: true },
                          value: {
                            show: true,
                            formatter: (v) => centsToBRL(Math.round(Number(v)) * 100),
                          },
                          total: {
                            show: true,
                            label: "Total",
                            formatter: () => centsToBRL(sales.summary.totalCents),
                          },
                        },
                      },
                    },
                  },
                  tooltip: {
                    theme: "dark",
                    y: {
                      formatter: (v) => centsToBRL(Math.round(Number(v)) * 100),
                    },
                  },
                }}
              />
              <div className="grid" style={{ gap: 10 }}>
                {byMethod.map((m) => (
                  <div key={String(m.method)} className="row-between" style={{ alignItems: "baseline" }}>
                    <div className="text-muted" style={{ fontSize: 13 }}>
                      {methodLabel(m.method)} • {m.count}
                    </div>
                    <div style={{ fontWeight: 900 }}>{centsToBRL(m.totalCents)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }, [sales]);

  const table = useMemo(() => {
    if (!sales) return <div>Carregando...</div>;
    if ("error" in sales) return <div>{sales.error}</div>;
    if (!sales.sales.length) return <div className="text-muted">Nenhuma venda no período.</div>;

    return (
      <div className="grid" style={{ gap: 10 }}>
        {sales.sales.map((s) => (
          <div key={s.id} className="card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="grid" style={{ gap: 2 }}>
                <div className="title" style={{ fontSize: 15 }}>
                  {centsToBRL(s.totalCents)}
                </div>
                <div className="text-muted" style={{ fontSize: 12 }}>
                  #{s.id} • {new Date(s.createdAt).toLocaleDateString("pt-BR")} • {methodLabel(s.paymentMethod)}
                </div>
              </div>
              <div className="text-muted" style={{ fontSize: 12 }}>
                {s.customerName?.trim() ? s.customerName : s.customerId ? `Cliente #${s.customerId}` : "Sem cliente"}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }, [sales]);

  const pagination = useMemo(() => {
    if (!sales || "error" in sales) return null;
    const total = sales.pagination.total;
    const canPrev = offset > 0;
    const canNext = offset + limit < total;
    return (
      <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-secondary" disabled={!canPrev} onClick={() => setOffset(Math.max(0, offset - limit))}>
          Anterior
        </button>
        <button type="button" className="btn btn-secondary" disabled={!canNext} onClick={() => setOffset(offset + limit)}>
          Próximo
        </button>
      </div>
    );
  }, [limit, offset, sales]);

  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="title">Faturamento</div>
      {error ? (
        <div className="alert alert-danger" style={{ fontSize: 13 }}>
          {error}
        </div>
      ) : null}

      {!role ? <div>Carregando...</div> : null}
      {role === "barber" ? <div className="text-muted">Sem acesso ao faturamento.</div> : null}

      {canSee ? (
        <>
          <div className="card">
            <div className="label">Filtros</div>
            <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
              <input type="date" className="input" value={start} onChange={(e) => { setOffset(0); setStart(e.target.value); }} />
              <span className="text-muted" style={{ fontSize: 12 }}>até</span>
              <input type="date" className="input" value={end} onChange={(e) => { setOffset(0); setEnd(e.target.value); }} />
              <button type="button" className="btn btn-secondary" onClick={() => setOffset(0)}>
                Aplicar
              </button>
            </div>
          </div>

          {summary}
          {table}
          {pagination}
        </>
      ) : null}
    </div>
  );
}
