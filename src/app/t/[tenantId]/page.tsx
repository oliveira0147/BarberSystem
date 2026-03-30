"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

type AdminOverviewResponse =
  | {
      overview: {
        barbers: { active: number; allowed: number };
        customers: { total: number };
        appointments: { today: number; next7Days: number };
        orders: { open: number; paidLast30DaysTotalCents: number };
        inventory: { lowStockThreshold: number; lowStock: Array<{ id: number; name: string; stockQty: number }> };
      };
    }
  | { error: string };

type StockOverviewResponse =
  | {
      overview: {
        totals: {
          productsActive: number;
          productsInactive: number;
          alertsBelowMin: number;
          inventoryValueCents: number;
        };
        topCritical: Array<{
          productId: number;
          name: string;
          sku: string | null;
          stockQty: number;
          stockMinQty: number | null;
          missingQty: number | null;
        }>;
      };
    }
  | { error: string };

function centsToBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function urlBase64ToUint8Array(base64String: string) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

export default function TenantHomePage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);
  const [tenantName, setTenantName] = useState<string | null>(null);
  const [tenantRole, setTenantRole] = useState<string | null>(null);
  const [admin, setAdmin] = useState<AdminOverviewResponse | null>(null);
  const [stock, setStock] = useState<StockOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pushSupported, setPushSupported] = useState<boolean | null>(null);
  const [pushEnabled, setPushEnabled] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);

  const bookingLink = useMemo(() => {
    if (tenantId === null) return "";
    try {
      return `${window.location.origin}/agendar/${tenantKey}`;
    } catch {
      return `/agendar/${tenantKey}`;
    }
  }, [tenantId, tenantKey]);

  const shareBookingLink = useCallback(async () => {
    if (!bookingLink) return;
    setShareFeedback(null);
    try {
      const nav = navigator as Navigator & { share?: (data: { title?: string; text?: string; url?: string }) => Promise<void> };
      if (typeof nav.share === "function") {
        await nav.share({
          title: "Agendamento",
          text: "Agende seu horário por aqui:",
          url: bookingLink,
        });
        setShareFeedback("Link compartilhado.");
        return;
      }
      await navigator.clipboard.writeText(bookingLink);
      setShareFeedback("Link copiado.");
    } catch {
      setShareFeedback("Não foi possível compartilhar.");
    } finally {
      window.setTimeout(() => setShareFeedback(null), 2500);
    }
  }, [bookingLink]);

  useEffect(() => {
    if (!tenantKey.trim()) {
      router.replace("/app");
      return;
    }

    let canceled = false;

    (async () => {
      try {
        const meRes = await fetch("/api/tenants", { credentials: "include" });
        if (meRes.status === 401) {
          router.replace("/login");
          return;
        }
        const me = (await meRes.json().catch(() => null)) as TenantsResponse | null;
        if (canceled) return;
        const found = (() => {
          if (!me || !me.ok) return null;
          const id = Number(tenantKey);
          if (Number.isFinite(id)) return me.tenants.find((t) => t.tenantId === id) ?? null;
          return me.tenants.find((t) => t.slug === tenantKey) ?? null;
        })();

        if (!found) {
          router.replace("/app");
          return;
        }

        setTenantId(found.tenantId);
        setTenantName(found.name);
        setTenantRole(found.role);
        localStorage.setItem("barbersaas:lastTenantId", String(found.tenantId));
        localStorage.setItem("barbersaas:lastTenantSlug", found.slug);

        if (found.role === "barber") {
          setError(null);
          setAdmin(null);
          setStock(null);
          return;
        }

        fetch(`/api/tenants/${found.tenantId}/admin/overview`, { credentials: "include" })
          .then(async (r) => {
            if (r.status === 401) {
              router.replace("/login");
              return null;
            }
            if (r.status === 402) {
              const msg = "Assinatura expirada. Ative um plano para continuar.";
              setError(msg);
              return { error: msg } as AdminOverviewResponse;
            }
            const j = (await r.json().catch(() => null)) as AdminOverviewResponse | null;
            return j;
          })
          .then((j) => {
            if (canceled || !j) return;
            setAdmin(j);
            if ("error" in j) setError(j.error);
            else setError(null);
          })
          .catch(() => {
            if (canceled) return;
            const msg = "Falha ao carregar visão geral.";
            setError(msg);
            setAdmin({ error: msg });
          });

        fetch(`/api/tenants/${found.tenantId}/admin/stock/overview`, { credentials: "include" })
          .then(async (r) => {
            if (r.status === 402) {
              return { error: "Assinatura expirada." } as StockOverviewResponse;
            }
            const j = (await r.json().catch(() => null)) as StockOverviewResponse | null;
            return j;
          })
          .then((j) => {
            if (canceled || !j) return;
            setStock(j);
          })
          .catch(() => {});
      } catch {
        if (canceled) return;
        setTenantRole(null);
      }
    })();

    const supported = (() => {
      try {
        return "serviceWorker" in navigator && "Notification" in window;
      } catch {
        return false;
      }
    })();

    setPushSupported(supported);

    if (supported) {
      if (tenantId === null) return;
      fetch(`/api/tenants/${tenantId}/push/subscriptions`, { credentials: "include" })
        .then(async (r) => {
          if (!r.ok) return null;
          const j = (await r.json().catch(() => null)) as
            | { subscriptions?: Array<{ isActive?: boolean }> }
            | null;
          return j;
        })
        .then((j) => {
          if (canceled || !j?.subscriptions) return;
          setPushEnabled(j.subscriptions.some((s) => Boolean(s.isActive)));
        })
        .catch(() => {});
    } else {
      setPushEnabled(false);
    }

    return () => {
      canceled = true;
    };
  }, [router, tenantId, tenantKey]);

  const cards = useMemo(() => {
    if (tenantRole === "barber") {
      return (
        <div className="grid">
          <div className="card">
            <div className="label">Perfil</div>
            <div className="title">Barbeiro</div>
            <div className="text-muted" style={{ fontSize: 13 }}>
              Você vê apenas seus agendamentos e seus serviços.
            </div>
            <div className="row" style={{ gap: 10, marginTop: 10, flexWrap: "wrap" }}>
              <Link href={`/t/${tenantKey}/agenda`} className="btn btn-primary">
                Ir para Agenda
              </Link>
              <Link href={`/t/${tenantKey}/servicos`} className="btn btn-secondary">
                Ir para Serviços
              </Link>
            </div>
          </div>
        </div>
      );
    }
    if (error) return <div>{error}</div>;
    if (!admin) return <div>Carregando...</div>;
    if ("error" in admin) return <div>{admin.error}</div>;

    return (
      <div className="grid">
        <div className="grid-2">
          <div className="card">
            <div className="label">Agenda hoje</div>
            <div className="metric">{admin.overview.appointments.today}</div>
          </div>
          <div className="card">
            <div className="label">Próximos 7 dias</div>
            <div className="metric">{admin.overview.appointments.next7Days}</div>
          </div>
          <div className="card">
            <div className="label">Pedidos abertos</div>
            <div className="metric">{admin.overview.orders.open}</div>
          </div>
          <div className="card">
            <div className="label">Receita 30 dias</div>
            <div className="title">{centsToBRL(admin.overview.orders.paidLast30DaysTotalCents)}</div>
          </div>
        </div>
      </div>
    );
  }, [admin, error, tenantKey, tenantRole]);

  const stockBlock = useMemo(() => {
    if (!stock || "error" in stock) return null;

    return (
      <div className="grid">
        <div className="row-between" style={{ alignItems: "baseline" }}>
          <div className="title">Estoque</div>
          <Link href={`/t/${tenantKey}/estoque`} className="link-accent" style={{ fontSize: 13 }}>
            Ver tudo
          </Link>
        </div>
        <div className="grid-2">
          <div className="card">
            <div className="label">Produtos ativos</div>
            <div className="metric">{stock.overview.totals.productsActive}</div>
          </div>
          <div className="card">
            <div className="label">Abaixo do mínimo</div>
            <div className="metric">{stock.overview.totals.alertsBelowMin}</div>
          </div>
        </div>
        {stock.overview.topCritical.length ? (
          <div className="card">
            <div className="label" style={{ marginBottom: 8 }}>Itens críticos</div>
            <div className="grid" style={{ gap: 8 }}>
              {stock.overview.topCritical.slice(0, 5).map((p) => (
                <div key={p.productId} className="row-between">
                  <div className="grid" style={{ gap: 2 }}>
                    <div className="title" style={{ fontSize: 14 }}>{p.name}</div>
                    <div className="text-muted" style={{ fontSize: 12 }}>
                      Qtd: {p.stockQty} / Min: {p.stockMinQty ?? "-"}
                    </div>
                  </div>
                  <div style={{ fontWeight: 950, color: "#f87171", alignSelf: "center" }}>
                    {p.missingQty !== null ? `-${p.missingQty}` : ""}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    );
  }, [stock, tenantKey]);

  const pushBlock = useMemo(() => {
    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";
    const supported = pushSupported === true;
    const checkingSupport = pushSupported === null;
    const enabled = pushEnabled === true;

    return (
      <div className="grid">
        <div className="title">Notificações</div>
        <div className="card">
          <div className="grid" style={{ gap: 10 }}>
            <div className="text-muted" style={{ fontSize: 13 }}>
              {checkingSupport
                ? "Verificando suporte..."
                : supported
                  ? enabled
                    ? "Ativadas neste dispositivo."
                    : pushEnabled === null
                      ? "Carregando status..."
                      : "Ative para receber avisos no PWA."
                  : "Seu navegador não suporta notificações/push."}
            </div>
            {pushError ? (
              <div className="alert alert-danger" style={{ fontSize: 13 }}>
                {pushError}
              </div>
            ) : null}
            <div className="row" style={{ gap: 10 }}>
              <button
                type="button"
                disabled={!supported || pushBusy || !vapidPublicKey}
                onClick={async () => {
                  setPushBusy(true);
                  setPushError(null);
                  try {
                    if (!vapidPublicKey) {
                      setPushError("VAPID não configurado no ambiente.");
                      return;
                    }
                    const permission = await Notification.requestPermission();
                    if (permission !== "granted") {
                      setPushError("Permissão de notificação negada.");
                      return;
                    }
                    const reg = await navigator.serviceWorker.ready;
                    const existing = await reg.pushManager.getSubscription();
                    const sub =
                      existing ??
                      (await reg.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
                      }));

                    const json = sub.toJSON() as {
                      endpoint?: string;
                      keys?: { p256dh?: string; auth?: string };
                    };

                    await fetch(`/api/tenants/${tenantId}/push/subscriptions`, {
                      method: "POST",
                      credentials: "include",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({
                        endpoint: json.endpoint,
                        keys: json.keys,
                        userAgent: navigator.userAgent,
                      }),
                    });

                    setPushEnabled(true);
                  } catch {
                    setPushError("Falha ao ativar notificações.");
                  } finally {
                    setPushBusy(false);
                  }
                }}
                className={`btn btn-primary btn-block${!supported || pushBusy || !vapidPublicKey ? " btn-disabled" : ""}`}
              >
                {pushBusy ? "Ativando..." : "Ativar"}
              </button>
              <button
                type="button"
                disabled={!supported || pushBusy || !enabled}
                onClick={async () => {
                  setPushBusy(true);
                  setPushError(null);
                  try {
                    const reg = await navigator.serviceWorker.ready;
                    const sub = await reg.pushManager.getSubscription();
                    const endpoint = sub?.endpoint;
                    if (sub) await sub.unsubscribe();
                    if (endpoint) {
                      await fetch(`/api/tenants/${tenantId}/push/subscriptions`, {
                        method: "DELETE",
                        credentials: "include",
                        headers: { "content-type": "application/json" },
                        body: JSON.stringify({ endpoint }),
                      });
                    }
                    setPushEnabled(false);
                  } catch {
                    setPushError("Falha ao desativar notificações.");
                  } finally {
                    setPushBusy(false);
                  }
                }}
                className={`btn btn-secondary${!supported || pushBusy || !pushEnabled ? " btn-disabled" : ""}`}
                style={{ width: 120 }}
              >
                Desativar
              </button>
            </div>
            {!vapidPublicKey ? (
              <div className="text-muted" style={{ fontSize: 12 }}>
                Defina NEXT_PUBLIC_VAPID_PUBLIC_KEY para habilitar a inscrição de push.
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }, [pushBusy, pushEnabled, pushError, pushSupported, tenantId]);

  return (
    <div>
      <div className="row-between">
        <div className="grid" style={{ gap: 2 }}>
          <div className="title">{tenantName || tenantKey}</div>
        </div>
      </div>

      <div className="grid" style={{ marginTop: 18, gap: 18 }}>
        <div className="card">
          <div className="label">Link de agendamento</div>
          <div className="grid" style={{ gap: 10, marginTop: 10 }}>
            <div className="text-muted" style={{ fontSize: 13, wordBreak: "break-all" }}>
              {bookingLink || "/agendar/..."}
            </div>
            {shareFeedback ? (
              <div className="text-muted" style={{ fontSize: 12 }}>
                {shareFeedback}
              </div>
            ) : null}
            <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-secondary" onClick={shareBookingLink} disabled={!bookingLink}>
                Compartilhar link
              </button>
              <Link href={tenantKey ? `/agendar/${tenantKey}` : "/agendar"} className="btn btn-primary">
                Abrir
              </Link>
            </div>
          </div>
        </div>
        {error === "Assinatura expirada. Ative um plano para continuar." ? (
          <div className="card">
            <div className="title" style={{ fontSize: 16 }}>Sua assinatura trial expirou</div>
            <div className="text-muted" style={{ marginTop: 6, fontSize: 13 }}>
              Ative um plano para continuar usando o app.
            </div>
            <div className="row" style={{ gap: 10, marginTop: 10 }}>
              <Link href={tenantId ? `/admin/tenants/${tenantId}` : "/admin"} className="btn btn-primary">
                Ativar plano
              </Link>
            </div>
          </div>
        ) : null}
        {cards}
        {stockBlock}
        {pushBlock}
      </div>
    </div>
  );
}
