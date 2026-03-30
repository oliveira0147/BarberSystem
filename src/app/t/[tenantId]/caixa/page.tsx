"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

type Product = {
  id: number;
  name: string;
  sku: string | null;
  priceCents: number;
  stockQty: number;
  active: boolean;
};

type ProductsResponse = {
  products: Product[];
  pagination: { total: number; limit: number; offset: number };
};

type CustomersResponse = {
  customers: Array<{
    id: number;
    name: string;
    phone: string | null;
    email: string | null;
    createdAt: string;
  }>;
  pagination: { total: number; limit: number; offset: number };
};

type CashSessionCurrentResponse =
  | { session: null }
  | { session: { id: number; status: "open" | "closed" } };

function centsToBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function CaixaPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);

  const [cashSession, setCashSession] = useState<CashSessionCurrentResponse | null>(null);
  const [cashOpenInput, setCashOpenInput] = useState<string>("0");

  const [q, setQ] = useState("");
  const [products, setProducts] = useState<ProductsResponse | null>(null);
  const [cart, setCart] = useState<Map<number, { product: Product; qty: number }>>(
    () => new Map(),
  );
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card" | "pix" | "other">("cash");

  const [addCustomer, setAddCustomer] = useState(false);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerSuggestions, setCustomerSuggestions] = useState<CustomersResponse | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastOrderId, setLastOrderId] = useState<number | null>(null);

  const productsById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of products?.products ?? []) map.set(p.id, p);
    return map;
  }, [products]);

  useEffect(() => {
    if (!tenantKey.trim()) {
      router.replace("/app");
      return;
    }

    let canceled = false;
    fetch("/api/tenants", { credentials: "include" })
      .then(async (r) => {
        if (r.status === 401) {
          router.replace("/login");
          return null;
        }
        const j = (await r.json().catch(() => null)) as TenantsResponse | null;
        return j;
      })
      .then((j) => {
        if (canceled || !j || !j.ok) return;
        const id = Number(tenantKey);
        const found = Number.isFinite(id)
          ? j.tenants.find((t) => t.tenantId === id)
          : j.tenants.find((t) => t.slug === tenantKey);
        if (!found) {
          router.replace("/app");
          return;
        }
        setTenantId(found.tenantId);
        localStorage.setItem("barbersaas:lastTenantId", String(found.tenantId));
        localStorage.setItem("barbersaas:lastTenantSlug", found.slug);
      })
      .catch(() => {});

    return () => {
      canceled = true;
    };
  }, [router, tenantKey]);

  useEffect(() => {
    if (tenantId === null) return;

    let canceled = false;
    fetch(`/api/tenants/${tenantId}/cash-sessions/current`, { credentials: "include" })
      .then(async (r) => {
        if (r.status === 401) {
          router.replace("/login");
          return null;
        }
        const j = (await r.json().catch(() => null)) as CashSessionCurrentResponse | null;
        return j;
      })
      .then((j) => {
        if (canceled || !j) return;
        setCashSession(j);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar caixa.");
      });

    return () => {
      canceled = true;
    };
  }, [router, tenantId]);

  useEffect(() => {
    if (tenantId === null) return;

    let canceled = false;
    fetch(`/api/tenants/${tenantId}/products?active=true&limit=30&offset=0&q=${encodeURIComponent(q)}`, {
      credentials: "include",
    })
      .then(async (r) => {
        if (r.status === 401) {
          router.replace("/login");
          return null;
        }
        const j = (await r.json().catch(() => null)) as ProductsResponse | null;
        return j;
      })
      .then((j) => {
        if (canceled || !j) return;
        setProducts(j);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar produtos.");
      });

    return () => {
      canceled = true;
    };
  }, [router, tenantId, q, lastOrderId]);

  useEffect(() => {
    if (tenantId === null) return;
    if (!addCustomer) return;
    const q2 = customerQuery.trim();
    if (!q2) {
      setCustomerSuggestions(null);
      return;
    }

    let canceled = false;
    fetch(`/api/tenants/${tenantId}/customers?limit=6&offset=0&q=${encodeURIComponent(q2)}`, {
      credentials: "include",
    })
      .then(async (r) => {
        if (r.status === 401) {
          router.replace("/login");
          return null;
        }
        const j = (await r.json().catch(() => null)) as CustomersResponse | null;
        return j;
      })
      .then((j) => {
        if (canceled) return;
        setCustomerSuggestions(j);
      })
      .catch(() => {
        if (canceled) return;
        setCustomerSuggestions(null);
      });

    return () => {
      canceled = true;
    };
  }, [addCustomer, customerQuery, router, tenantId]);

  useEffect(() => {
    if (!products) return;
    setCart((prev) => {
      let changed = false;
      const next = new Map<number, { product: Product; qty: number }>();
      for (const [productId, item] of prev.entries()) {
        const latest = productsById.get(productId) ?? item.product;
        const available = Math.max(0, Math.trunc(Number(latest.stockQty)));
        const qty = Math.min(item.qty, available);
        if (qty <= 0) {
          changed = true;
          continue;
        }
        if (qty !== item.qty || latest !== item.product) changed = true;
        next.set(productId, { product: latest, qty });
      }
      return changed ? next : prev;
    });
  }, [products, productsById]);

  const cartTotalCents = useMemo(() => {
    let total = 0;
    for (const it of cart.values()) total += it.product.priceCents * it.qty;
    return total;
  }, [cart]);

  const canSell =
    !!cashSession &&
    "session" in cashSession &&
    cashSession.session !== null &&
    cashSession.session.status === "open";

  async function openCashSession() {
    if (tenantId === null) return;

    setError(null);
    setSubmitting(true);
    try {
      const openingBalanceCents = Math.trunc(Number(cashOpenInput.replace(",", ".")) * 100);
      const r = await fetch(`/api/tenants/${tenantId}/cash-sessions`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ openingBalanceCents }),
      });

      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao abrir caixa.");
        return;
      }

      const r2 = await fetch(`/api/tenants/${tenantId}/cash-sessions/current`, { credentials: "include" });
      const j2 = (await r2.json().catch(() => null)) as CashSessionCurrentResponse | null;
      if (j2) setCashSession(j2);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitSale() {
    if (tenantId === null) return;
    if (!canSell) {
      setError("Abra o caixa para registrar a venda.");
      return;
    }
    if (cart.size < 1) {
      setError("Adicione itens no carrinho.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const items = Array.from(cart.values()).map((it) => ({
        productId: it.product.id,
        qty: it.qty,
      }));

      let customerId: number | null = null;
      if (addCustomer) {
        if (selectedCustomerId) {
          customerId = selectedCustomerId;
        } else {
          const name = customerName.trim();
          if (!name) {
            setError("Informe o nome do cliente.");
            return;
          }
          const phone = customerPhone.trim() || null;
          const email = customerEmail.trim() || null;
          const r0 = await fetch(`/api/tenants/${tenantId}/customers`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name, phone, email }),
          });
          if (r0.status === 401) {
            router.replace("/login");
            return;
          }
          const j0 = (await r0.json().catch(() => null)) as
            | { customer?: { id: number }; error?: string }
            | null;
          if (!r0.ok) {
            setError(j0?.error ?? "Falha ao cadastrar cliente.");
            return;
          }
          const createdId = Number(j0?.customer?.id);
          if (!Number.isFinite(createdId)) {
            setError("Falha ao cadastrar cliente.");
            return;
          }
          customerId = createdId;
          setSelectedCustomerId(createdId);
        }
      }

      const r = await fetch(`/api/tenants/${tenantId}/sales`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ customerId, items, payment: { method: paymentMethod } }),
      });

      if (r.status === 401) {
        router.replace("/login");
        return;
      }

      const j = (await r.json().catch(() => null)) as
        | { sale?: { orderId: number }; error?: string }
        | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao registrar venda.");
        return;
      }

      const orderId = Number(j?.sale?.orderId);
      if (Number.isFinite(orderId)) setLastOrderId(orderId);
      setCart(new Map());
      setProducts(null);
      setError(null);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid" style={{ gap: 14 }}>
      <div className="title">Caixa (Vendas)</div>

      {error ? (
        <div className="alert alert-danger" style={{ fontSize: 13 }}>
          {error}
        </div>
      ) : null}

      <div className="card">
        <div className="row-between" style={{ flexWrap: "wrap", alignItems: "center" }}>
          <div>
            <div className="label">Status do caixa</div>
            <div className="title">
              {cashSession
                ? "session" in cashSession && cashSession.session
                  ? `Aberto (ID ${cashSession.session.id})`
                  : "Fechado"
                : "Carregando..."}
            </div>
          </div>

          {!canSell ? (
            <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
              <input
                value={cashOpenInput}
                onChange={(e) => setCashOpenInput(e.target.value)}
                inputMode="decimal"
                placeholder="Saldo inicial (R$)"
                className="input"
                style={{ width: "min(160px, 100%)" }}
              />
              <button
                onClick={openCashSession}
                disabled={submitting}
                className={`btn btn-primary${submitting ? " btn-disabled" : ""}`}
              >
                Abrir caixa
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid">
        <div className="card">
          <div className="row-between" style={{ flexWrap: "wrap", alignItems: "center" }}>
            <div className="title">Produtos</div>
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setProducts(null);
              }}
              placeholder="Buscar por nome/SKU..."
              className="input"
              style={{ width: "min(260px, 100%)" }}
            />
          </div>

          <div className="grid" style={{ marginTop: 10, gap: 10 }}>
            {!products ? (
              <div className="text-muted">Carregando...</div>
            ) : products.products.length === 0 ? (
              <div className="text-muted">Nenhum produto.</div>
            ) : (
              products.products.map((p) => {
                const inCartQty = cart.get(p.id)?.qty ?? 0;
                const available = Math.max(0, Math.trunc(Number(p.stockQty)));
                const canAdd = available > inCartQty;
                const stockLabel = available <= 0 ? "Sem estoque" : `Estoque ${available}`;
                return (
                  <div key={p.id} className="card-ghost row-between" style={{ alignItems: "center" }}>
                    <div>
                      <div className="title">{p.name}</div>
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        {p.sku ? `SKU ${p.sku} • ` : null}
                        {stockLabel} • {centsToBRL(p.priceCents)}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        if (available <= 0) {
                          setError(`"${p.name}" sem estoque disponível.`);
                          return;
                        }
                        setCart((prev) => {
                          const next = new Map(prev);
                          const cur = next.get(p.id);
                          const currentQty = cur?.qty ?? 0;
                          const nextQty = Math.min(currentQty + 1, available);
                          next.set(p.id, { product: p, qty: nextQty });
                          return next;
                        });
                        if (!canAdd) setError(`Quantidade limitada ao estoque disponível (${available}).`);
                        else setError(null);
                      }}
                      disabled={!canAdd}
                      className={`btn btn-secondary btn-small${!canAdd ? " btn-disabled" : ""}`}
                    >
                      Adicionar
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="card">
          <div className="row-between">
            <div className="title">Carrinho</div>
            <div className="title">{centsToBRL(cartTotalCents)}</div>
          </div>

          <div className="row" style={{ gap: 10, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
            <label className="row" style={{ gap: 8, alignItems: "center" }}>
              <input
                type="checkbox"
                checked={addCustomer}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setAddCustomer(checked);
                  setError(null);
                  if (!checked) {
                    setCustomerQuery("");
                    setCustomerSuggestions(null);
                    setSelectedCustomerId(null);
                    setCustomerName("");
                    setCustomerEmail("");
                    setCustomerPhone("");
                  }
                }}
              />
              <span className="label">Adicionar cliente (opcional)</span>
            </label>
          </div>

          {addCustomer ? (
            <div className="card-ghost" style={{ marginTop: 10 }}>
              <div className="grid" style={{ gap: 10 }}>
                <div className="row" style={{ gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <input
                    className="input"
                    value={customerQuery}
                    onChange={(e) => {
                      setCustomerQuery(e.target.value);
                      setSelectedCustomerId(null);
                    }}
                    placeholder="Buscar cliente por nome/telefone..."
                    style={{ width: "min(320px, 100%)" }}
                  />
                  {selectedCustomerId ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => {
                        setSelectedCustomerId(null);
                        setCustomerQuery("");
                        setCustomerSuggestions(null);
                        setCustomerName("");
                        setCustomerEmail("");
                        setCustomerPhone("");
                      }}
                    >
                      Limpar
                    </button>
                  ) : null}
                </div>

                {!selectedCustomerId && customerQuery.trim() && customerSuggestions?.customers?.length ? (
                  <div className="grid" style={{ gap: 6 }}>
                    {customerSuggestions.customers.slice(0, 6).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="btn btn-secondary"
                        style={{ height: "auto", padding: "10px 12px", textAlign: "left" }}
                        onClick={() => {
                          setSelectedCustomerId(c.id);
                          setCustomerName(c.name);
                          setCustomerEmail(c.email ?? "");
                          setCustomerPhone(c.phone ?? "");
                          setCustomerQuery(c.name);
                          setCustomerSuggestions(null);
                        }}
                      >
                        <div style={{ fontWeight: 900 }}>{c.name}</div>
                        <div className="text-muted" style={{ fontSize: 12 }}>
                          {(c.phone ? c.phone : "—") + " • " + (c.email ? c.email : "—")}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : null}

                <div className="grid" style={{ gap: 8 }}>
                  <input
                    className="input"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Nome (obrigatório)"
                    style={{ width: "min(360px, 100%)" }}
                  />
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <input
                      className="input"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="E-mail (opcional)"
                      inputMode="email"
                      style={{ width: "min(260px, 100%)" }}
                    />
                    <input
                      className="input"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="Telefone (opcional)"
                      inputMode="tel"
                      style={{ width: "min(200px, 100%)" }}
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {cart.size === 0 ? (
            <div className="text-muted" style={{ marginTop: 10 }}>
              Adicione produtos para registrar uma venda.
            </div>
          ) : (
            <div className="grid" style={{ marginTop: 10, gap: 10 }}>
              {Array.from(cart.values()).map((it) => {
                const latest = productsById.get(it.product.id) ?? it.product;
                const available = Math.max(0, Math.trunc(Number(latest.stockQty)));
                const canInc = it.qty < available;
                return (
                  <div key={it.product.id} className="card-ghost" style={{ padding: 12 }}>
                    <div className="row-between" style={{ gap: 12, alignItems: "flex-start" }}>
                      <div style={{ minWidth: 0 }}>
                        <div className="title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {it.product.name}
                        </div>
                        <div className="text-muted" style={{ fontSize: 12 }}>
                          {centsToBRL(it.product.priceCents)} • Estoque {available}
                        </div>
                      </div>

                      <div style={{ textAlign: "right", flexShrink: 0 }}>
                        <div className="title" style={{ fontSize: 14 }}>
                          {centsToBRL(it.product.priceCents * it.qty)}
                        </div>
                        <button
                          type="button"
                          className="btn btn-secondary btn-small"
                          onClick={() => {
                            setCart((prev) => {
                              const next = new Map(prev);
                              next.delete(it.product.id);
                              return next;
                            });
                            setError(null);
                          }}
                          style={{ marginTop: 6 }}
                        >
                          Remover
                        </button>
                      </div>
                    </div>

                    <div className="row-between" style={{ marginTop: 10, gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        Quantidade
                      </div>
                      <div className="row" style={{ gap: 8, alignItems: "center" }}>
                        <button
                          type="button"
                          onClick={() => {
                            setCart((prev) => {
                              const next = new Map(prev);
                              const cur = next.get(it.product.id);
                              if (!cur) return next;
                              const nextQty = cur.qty - 1;
                              if (nextQty <= 0) next.delete(it.product.id);
                              else next.set(it.product.id, { product: cur.product, qty: nextQty });
                              return next;
                            });
                            setError(null);
                          }}
                          className="btn btn-secondary btn-small"
                          style={{ width: 34 }}
                        >
                          -
                        </button>
                        <div style={{ width: 26, textAlign: "center", fontWeight: 900 }}>{it.qty}</div>
                        <button
                          type="button"
                          onClick={() => {
                            if (!canInc) {
                              setError(`Quantidade limitada ao estoque disponível (${available}).`);
                              return;
                            }
                            setCart((prev) => {
                              const next = new Map(prev);
                              const cur = next.get(it.product.id);
                              if (!cur) return next;
                              const currentQty = cur.qty;
                              const nextQty = Math.min(currentQty + 1, available);
                              const product = productsById.get(it.product.id) ?? cur.product;
                              next.set(it.product.id, { product, qty: nextQty });
                              return next;
                            });
                            setError(null);
                          }}
                          disabled={!canInc}
                          className={`btn btn-secondary btn-small${!canInc ? " btn-disabled" : ""}`}
                          style={{ width: 34 }}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="row-between" style={{ gap: 12, marginTop: 4, alignItems: "center", flexWrap: "wrap" }}>
                <div className="text-muted" style={{ fontSize: 12 }}>
                  {cart.size} item(ns)
                </div>
                <div className="title" style={{ fontSize: 14 }}>
                  Subtotal: {centsToBRL(cartTotalCents)}
                </div>
              </div>

              <div className="row" style={{ gap: 10, alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
                  className="select"
                  style={{ width: "min(220px, 100%)" }}
                >
                  <option value="cash">Dinheiro</option>
                  <option value="card">Cartão</option>
                  <option value="pix">PIX</option>
                  <option value="other">Outro</option>
                </select>
                <button
                  onClick={submitSale}
                  disabled={submitting || cart.size === 0}
                  className={`btn btn-primary${submitting || cart.size === 0 ? " btn-disabled" : ""}`}
                  style={{ width: "min(220px, 100%)" }}
                >
                  Finalizar venda
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
