"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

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
        lastMovements: Array<{
          id: number;
          productId: number;
          productName: string;
          sku: string | null;
          action: "in" | "out" | "set";
          reason: string | null;
          qtyDelta: number;
          previousStockQty: number;
          resultingStockQty: number;
          occurredAt: string;
        }>;
      };
    }
  | { error: string };

type Product = {
  id: number;
  name: string;
  description: string | null;
  sku: string | null;
  priceCents: number;
  costCents: number;
  stockQty: number;
  stockMinQty: number | null;
  active: boolean;
  createdAt: string;
};

type ProductsResponse =
  | {
      products: Product[];
      pagination: { total: number; limit: number; offset: number };
    }
  | { error: string };

type StockAlertsResponse =
  | {
      alerts: Array<{
        productId: number;
        name: string;
        sku: string | null;
        stockQty: number;
        stockMinQty: number | null;
        missingQty: number | null;
      }>;
      pagination: { total: number; limit: number; offset: number };
    }
  | { error: string };

type StockMovementReason =
  | "purchase"
  | "loss"
  | "correction"
  | "return"
  | "sale"
  | "other";

function centsToBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function parseCentsFromBRL(value: string): number | null {
  const raw = value.trim();
  if (!raw) return 0;
  const normalized = raw.replace(/\./g, "").replace(",", ".");
  const n = Number(normalized);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.trunc(n * 100);
}

export default function EstoquePage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);
  const [role, setRole] = useState<string | null>(null);

  const [overview, setOverview] = useState<StockOverviewResponse | null>(null);
  const [products, setProducts] = useState<ProductsResponse | null>(null);
  const [alerts, setAlerts] = useState<StockAlertsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState("");
  const [activeFilter, setActiveFilter] = useState<"active" | "inactive" | "all">("active");
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const [createName, setCreateName] = useState("");
  const [createSku, setCreateSku] = useState("");
  const [createPrice, setCreatePrice] = useState("");
  const [createCost, setCreateCost] = useState("");
  const [createStockQty, setCreateStockQty] = useState("");
  const [createStockMinQty, setCreateStockMinQty] = useState("");
  const [createActive, setCreateActive] = useState(true);
  const [busyCreate, setBusyCreate] = useState(false);
  const [creatingProduct, setCreatingProduct] = useState(false);

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editName, setEditName] = useState("");
  const [editSku, setEditSku] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editCost, setEditCost] = useState("");
  const [editStockMinQty, setEditStockMinQty] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [busyEdit, setBusyEdit] = useState(false);

  const [movingProduct, setMovingProduct] = useState<Product | null>(null);
  const [moveAction, setMoveAction] = useState<"in" | "out" | "set">("in");
  const [moveQty, setMoveQty] = useState("");
  const [moveStockQty, setMoveStockQty] = useState("");
  const [moveReason, setMoveReason] = useState<StockMovementReason>("correction");
  const [moveDescription, setMoveDescription] = useState("");
  const [busyMove, setBusyMove] = useState(false);

  const canManage = role === "owner" || role === "manager";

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

  const fetchOverview = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const r = await fetch(`/api/tenants/${id}/admin/stock/overview`, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as StockOverviewResponse | null;
    if (!j) return { error: "Falha ao carregar overview." } as StockOverviewResponse;
    return j;
  }, [router, tenantId]);

  const fetchProducts = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const activeParam = activeFilter === "all" ? "" : `&active=${activeFilter === "active" ? "true" : "false"}`;
    const url = `/api/tenants/${id}/products?limit=${limit}&offset=${offset}&q=${encodeURIComponent(q)}${activeParam}`;
    const r = await fetch(url, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as ProductsResponse | null;
    if (!j) return { error: "Falha ao carregar produtos." } as ProductsResponse;
    return j;
  }, [activeFilter, limit, offset, q, router, tenantId]);

  const fetchAlerts = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const r = await fetch(`/api/tenants/${id}/stock-alerts?active=true&limit=20&offset=0`, {
      credentials: "include",
    });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as StockAlertsResponse | null;
    if (!j) return { error: "Falha ao carregar alertas." } as StockAlertsResponse;
    return j;
  }, [router, tenantId]);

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
          setError(null);
          setOverview(null);
          setProducts(null);
          setAlerts(null);
          return;
        }

        const [ov, prods, al] = await Promise.all([
          fetchOverview(t.tenantId),
          fetchProducts(t.tenantId),
          fetchAlerts(t.tenantId),
        ]);
        if (canceled) return;
        setError(null);
        if (ov) setOverview(ov);
        if (prods) setProducts(prods);
        if (al) setAlerts(al);
      } catch {
        if (canceled) return;
        setError("Falha ao carregar estoque.");
      }
    })();
    return () => {
      canceled = true;
    };
  }, [fetchAlerts, fetchOverview, fetchProducts, fetchTenant, router, tenantKey]);

  useEffect(() => {
    if (tenantId === null) return;
    if (role === "barber") return;
    let canceled = false;
    fetchProducts()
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
  }, [fetchProducts, role, tenantId]);

  useEffect(() => {
    if (!editingProduct) return;
    setEditName(editingProduct.name);
    setEditSku(editingProduct.sku ?? "");
    setEditPrice(String(editingProduct.priceCents / 100));
    setEditCost(String(editingProduct.costCents / 100));
    setEditStockMinQty(editingProduct.stockMinQty === null ? "" : String(editingProduct.stockMinQty));
    setEditActive(editingProduct.active);
  }, [editingProduct]);

  useEffect(() => {
    if (!movingProduct) return;
    setMoveAction("in");
    setMoveQty("");
    setMoveStockQty(String(movingProduct.stockQty));
    setMoveReason("correction");
    setMoveDescription("");
  }, [movingProduct]);

  useEffect(() => {
    if (!editingProduct && !movingProduct && !creatingProduct) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditingProduct(null);
        setMovingProduct(null);
        setCreatingProduct(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [creatingProduct, editingProduct, movingProduct]);

  const refreshOverview = useCallback(async () => {
    const ov = await fetchOverview();
    if (ov) setOverview(ov);
  }, [fetchOverview]);

  const refreshAlerts = useCallback(async () => {
    const al = await fetchAlerts();
    if (al) setAlerts(al);
  }, [fetchAlerts]);

  const refreshProducts = useCallback(async () => {
    const p = await fetchProducts();
    if (p) setProducts(p);
  }, [fetchProducts]);

  const openCreateProduct = useCallback(() => {
    if (!canManage) return;
    setError(null);
    setCreateName("");
    setCreateSku("");
    setCreatePrice("");
    setCreateCost("");
    setCreateStockQty("");
    setCreateStockMinQty("");
    setCreateActive(true);
    setCreatingProduct(true);
  }, [canManage]);

  const createProduct = useCallback(async () => {
    if (!canManage) return;
    if (tenantId === null) return;
    const name = createName.trim();
    if (!name) {
      setError("Informe o nome do produto.");
      return;
    }
    const priceCents = parseCentsFromBRL(createPrice);
    if (priceCents === null) {
      setError("Preço inválido.");
      return;
    }
    const costCents = parseCentsFromBRL(createCost);
    if (costCents === null) {
      setError("Preço de custo inválido.");
      return;
    }
    const stockQty = createStockQty.trim() ? Math.trunc(Number(createStockQty.trim().replace(",", "."))) : 0;
    if (!Number.isFinite(stockQty) || stockQty < 0) {
      setError("Estoque inválido.");
      return;
    }
    const stockMinQty =
      createStockMinQty.trim() === ""
        ? null
        : Math.trunc(Number(createStockMinQty.trim().replace(",", ".")));
    if (stockMinQty !== null && (!Number.isFinite(stockMinQty) || stockMinQty < 0)) {
      setError("Estoque mínimo inválido.");
      return;
    }

    setBusyCreate(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/products`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          sku: createSku.trim() || null,
          priceCents,
          costCents,
          stockQty,
          stockMinQty,
          active: createActive,
        }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { product?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao criar produto.");
        return;
      }
      setCreateName("");
      setCreateSku("");
      setCreatePrice("");
      setCreateCost("");
      setCreateStockQty("");
      setCreateStockMinQty("");
      setCreateActive(true);
      await Promise.all([refreshProducts(), refreshOverview(), refreshAlerts()]);
      setCreatingProduct(false);
    } finally {
      setBusyCreate(false);
    }
  }, [
    canManage,
    createActive,
    createName,
    createCost,
    createPrice,
    createSku,
    createStockMinQty,
    createStockQty,
    refreshAlerts,
    refreshOverview,
    refreshProducts,
    router,
    tenantId,
  ]);

  const saveProductEdit = useCallback(async () => {
    if (!editingProduct) return;
    if (!canManage) return;
    const name = editName.trim();
    if (!name) {
      setError("Informe o nome do produto.");
      return;
    }
    const priceCents = parseCentsFromBRL(editPrice);
    if (priceCents === null) {
      setError("Preço inválido.");
      return;
    }
    const costCents = parseCentsFromBRL(editCost);
    if (costCents === null) {
      setError("Preço de custo inválido.");
      return;
    }
    const stockMinQty = editStockMinQty.trim() === "" ? null : Math.trunc(Number(editStockMinQty.trim().replace(",", ".")));
    if (stockMinQty !== null && (!Number.isFinite(stockMinQty) || stockMinQty < 0)) {
      setError("Estoque mínimo inválido.");
      return;
    }

    const patch: Partial<{
      name: string;
      sku: string | null;
      priceCents: number;
      costCents: number;
      stockMinQty: number | null;
      active: boolean;
    }> = {};

    if (name !== editingProduct.name) patch.name = name;
    const sku = editSku.trim() || null;
    if (sku !== editingProduct.sku) patch.sku = sku;
    if (priceCents !== editingProduct.priceCents) patch.priceCents = priceCents;
    if (costCents !== editingProduct.costCents) patch.costCents = costCents;
    if (stockMinQty !== editingProduct.stockMinQty) patch.stockMinQty = stockMinQty;
    if (editActive !== editingProduct.active) patch.active = editActive;

    if (!Object.keys(patch).length) {
      setEditingProduct(null);
      return;
    }

    setBusyEdit(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/products/${editingProduct.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { product?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao atualizar produto.");
        return;
      }
      setEditingProduct(null);
      await Promise.all([refreshProducts(), refreshOverview(), refreshAlerts()]);
    } finally {
      setBusyEdit(false);
    }
  }, [
    canManage,
    editActive,
    editCost,
    editName,
    editPrice,
    editSku,
    editStockMinQty,
    editingProduct,
    refreshAlerts,
    refreshOverview,
    refreshProducts,
    router,
    tenantId,
  ]);

  const deleteProduct = useCallback(async (p: Product) => {
    if (!canManage) return;
    if (!confirm(`Remover o produto "${p.name}"?`)) return;
    setError(null);
    const r = await fetch(`/api/tenants/${tenantId}/products/${p.id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (r.status === 401) {
      router.replace("/login");
      return;
    }
    const j = (await r.json().catch(() => null)) as { ok?: true; error?: string } | null;
    if (!r.ok) {
      setError(j?.error ?? "Falha ao remover produto.");
      return;
    }
    await Promise.all([refreshProducts(), refreshOverview(), refreshAlerts()]);
  }, [canManage, refreshAlerts, refreshOverview, refreshProducts, router, tenantId]);

  const saveStockMovement = useCallback(async () => {
    if (!movingProduct) return;
    if (!canManage) return;
    setError(null);

    const payload: {
      productId: number;
      action: "in" | "out" | "set";
      qty?: number;
      stockQty?: number;
      reason: StockMovementReason;
      description?: string | null;
    } = {
      productId: movingProduct.id,
      action: moveAction,
      reason: moveReason,
      description: moveDescription.trim() ? moveDescription.trim() : null,
    };

    if (moveAction === "set") {
      const stockQty = Math.trunc(Number(moveStockQty.trim().replace(",", ".")));
      if (!Number.isFinite(stockQty) || stockQty < 0) {
        setError("Estoque inválido.");
        return;
      }
      payload.stockQty = stockQty;
    } else {
      const qty = Math.trunc(Number(moveQty.trim().replace(",", ".")));
      if (!Number.isFinite(qty) || qty <= 0) {
        setError("Quantidade inválida.");
        return;
      }
      payload.qty = qty;
    }

    setBusyMove(true);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/stock-movements`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { movement?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao movimentar estoque.");
        return;
      }
      setMovingProduct(null);
      await Promise.all([refreshProducts(), refreshOverview(), refreshAlerts()]);
    } finally {
      setBusyMove(false);
    }
  }, [
    canManage,
    moveAction,
    moveDescription,
    moveQty,
    moveReason,
    moveStockQty,
    movingProduct,
    refreshAlerts,
    refreshOverview,
    refreshProducts,
    router,
    tenantId,
  ]);

  const content = useMemo(() => {
    if (role === "barber") {
      return <div className="text-muted">Sem acesso ao estoque.</div>;
    }
    if (!overview || !products) return <div>Carregando...</div>;
    if ("error" in overview) return <div>{overview.error}</div>;
    if ("error" in products) return <div>{products.error}</div>;

    const totalPages = Math.max(1, Math.ceil(products.pagination.total / products.pagination.limit));
    const currentPage = Math.floor(products.pagination.offset / products.pagination.limit) + 1;

    return (
      <div className="grid" style={{ gap: 12 }}>
        <div className="grid-2">
          <div className="card">
            <div className="label">Produtos ativos</div>
            <div className="metric">{overview.overview.totals.productsActive}</div>
          </div>
          <div className="card">
            <div className="label">Produtos inativos</div>
            <div className="metric">{overview.overview.totals.productsInactive}</div>
          </div>
          <div className="card">
            <div className="label">Abaixo do mínimo</div>
            <div className="metric">{overview.overview.totals.alertsBelowMin}</div>
          </div>
          <div className="card">
            <div className="label">Valor do estoque</div>
            <div className="title">{centsToBRL(overview.overview.totals.inventoryValueCents)}</div>
          </div>
        </div>

        {alerts && !("error" in alerts) && alerts.alerts.length ? (
          <div className="card">
            <div className="label" style={{ marginBottom: 8 }}>Alertas (abaixo do mínimo)</div>
            <div className="grid" style={{ gap: 8 }}>
              {alerts.alerts.slice(0, 10).map((a) => (
                <div key={a.productId} className="row-between" style={{ gap: 12 }}>
                  <div className="grid" style={{ gap: 2 }}>
                    <div className="title" style={{ fontSize: 14 }}>{a.name}</div>
                    <div className="text-muted" style={{ fontSize: 12 }}>
                      SKU: {a.sku ?? "-"} • Qtd: {a.stockQty} • Min: {a.stockMinQty ?? "-"}
                    </div>
                  </div>
                  <div style={{ fontWeight: 950, color: "#f87171", alignSelf: "center" }}>
                    {a.missingQty !== null ? `-${a.missingQty}` : ""}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="card">
          <div className="row-between" style={{ alignItems: "center" }}>
            <div className="label">Produtos</div>
            {canManage ? (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={openCreateProduct}
                style={{ width: 34 }}
              >
                +
              </button>
            ) : null}
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
            <input
              className="input"
              value={q}
              onChange={(e) => {
                setOffset(0);
                setQ(e.target.value);
              }}
              placeholder="Buscar por nome/SKU"
              style={{ width: 240 }}
            />
            <select
              className="select"
              value={activeFilter}
              onChange={(e) => {
                setOffset(0);
                setActiveFilter(e.target.value as "active" | "inactive" | "all");
              }}
              style={{ width: 160 }}
            >
              <option value="active">Ativos</option>
              <option value="inactive">Inativos</option>
              <option value="all">Todos</option>
            </select>
            <div className="text-muted" style={{ fontSize: 12 }}>
              {products.pagination.total} itens • Página {currentPage}/{totalPages}
            </div>
          </div>

          <div className="grid" style={{ gap: 10, marginTop: 12 }}>
            {products.products.length ? (
              products.products.map((p) => (
                <div key={p.id} className="card-ghost">
                  <div className="row-between" style={{ alignItems: "center" }}>
                    <div className="grid" style={{ gap: 2 }}>
                      <div className="title" style={{ fontSize: 15 }}>{p.name}</div>
                      <div className="text-muted" style={{ fontSize: 12 }}>
                        SKU: {p.sku ?? "-"} • Venda: {centsToBRL(p.priceCents)} • Custo: {centsToBRL(p.costCents)} • Qtd: {p.stockQty} • Min: {p.stockMinQty ?? "-"} • {p.active ? "Ativo" : "Inativo"}
                      </div>
                    </div>
                    <div className="row" style={{ gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {canManage ? (
                        <button type="button" className="btn btn-secondary btn-small" onClick={() => setMovingProduct(p)}>
                          Estoque
                        </button>
                      ) : null}
                      {canManage ? (
                        <button type="button" className="btn btn-secondary btn-small" onClick={() => setEditingProduct(p)}>
                          Editar
                        </button>
                      ) : null}
                      {canManage ? (
                        <button type="button" className="btn btn-secondary btn-small" onClick={() => deleteProduct(p)}>
                          Remover
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-muted" style={{ fontSize: 13 }}>Nenhum produto encontrado.</div>
            )}
          </div>

          <div className="row" style={{ gap: 10, marginTop: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={products.pagination.offset <= 0}
              onClick={() => setOffset((o) => Math.max(0, o - limit))}
            >
              Anterior
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={products.pagination.offset + products.pagination.limit >= products.pagination.total}
              onClick={() => setOffset((o) => o + limit)}
            >
              Próximo
            </button>
          </div>
        </div>
      </div>
    );
  }, [
    activeFilter,
    alerts,
    canManage,
    deleteProduct,
    limit,
    openCreateProduct,
    overview,
    products,
    q,
    role,
  ]);

  return (
    <div className="grid">
      <div className="title">Estoque</div>
      {error ? <div className="alert alert-danger" style={{ fontSize: 13 }}>{error}</div> : null}

      {creatingProduct ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreatingProduct(false);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Novo produto</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setCreatingProduct(false)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Nome</div>
                <input className="input" value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="Nome" />
              </div>

              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">SKU</div>
                  <input className="input" value={createSku} onChange={(e) => setCreateSku(e.target.value)} placeholder="Opcional" />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Qtd inicial</div>
                  <input className="input" value={createStockQty} onChange={(e) => setCreateStockQty(e.target.value)} inputMode="numeric" placeholder="Ex: 10" />
                </div>
              </div>

              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Preço de venda (R$)</div>
                  <input className="input" value={createPrice} onChange={(e) => setCreatePrice(e.target.value)} inputMode="decimal" placeholder="Ex: 29,90" />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Preço de custo (R$)</div>
                  <input className="input" value={createCost} onChange={(e) => setCreateCost(e.target.value)} inputMode="decimal" placeholder="Ex: 15,00" />
                </div>
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Estoque mínimo</div>
                <input className="input" value={createStockMinQty} onChange={(e) => setCreateStockMinQty(e.target.value)} inputMode="numeric" placeholder="Opcional" />
              </div>

              <label className="row" style={{ gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={createActive} onChange={(e) => setCreateActive(e.target.checked)} />
                <span className="text-muted" style={{ fontSize: 13 }}>Ativo</span>
              </label>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={busyCreate} onClick={() => setCreatingProduct(false)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${busyCreate ? " btn-disabled" : ""}`} disabled={busyCreate} onClick={createProduct}>
                  Criar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {editingProduct ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditingProduct(null);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Editar produto</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setEditingProduct(null)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Nome</div>
                <input className="input" value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Nome" />
              </div>

              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">SKU</div>
                  <input className="input" value={editSku} onChange={(e) => setEditSku(e.target.value)} placeholder="Opcional" />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Preço (R$)</div>
                  <input className="input" value={editPrice} onChange={(e) => setEditPrice(e.target.value)} inputMode="decimal" placeholder="Ex: 29,90" />
                </div>
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Custo (R$)</div>
                <input className="input" value={editCost} onChange={(e) => setEditCost(e.target.value)} inputMode="decimal" placeholder="Ex: 15,00" />
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Estoque mínimo</div>
                <input className="input" value={editStockMinQty} onChange={(e) => setEditStockMinQty(e.target.value)} inputMode="numeric" placeholder="Opcional" />
              </div>

              <label className="row" style={{ gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} />
                <span className="text-muted" style={{ fontSize: 13 }}>Ativo</span>
              </label>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={busyEdit} onClick={() => setEditingProduct(null)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${busyEdit ? " btn-disabled" : ""}`} disabled={busyEdit} onClick={saveProductEdit}>
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {movingProduct ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMovingProduct(null);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Movimentar estoque</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setMovingProduct(null)}>
                Fechar
              </button>
            </div>

            <div className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>
              {movingProduct.name} • Atual: {movingProduct.stockQty}
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Ação</div>
                  <select className="select" value={moveAction} onChange={(e) => setMoveAction(e.target.value as "in" | "out" | "set")}>
                    <option value="in">Entrada</option>
                    <option value="out">Saída</option>
                    <option value="set">Ajustar</option>
                  </select>
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Motivo</div>
                  <select className="select" value={moveReason} onChange={(e) => setMoveReason(e.target.value as StockMovementReason)}>
                    <option value="purchase">Compra</option>
                    <option value="loss">Perda</option>
                    <option value="correction">Correção</option>
                    <option value="return">Devolução</option>
                    <option value="sale">Venda</option>
                    <option value="other">Outro</option>
                  </select>
                </div>
              </div>

              {moveAction === "set" ? (
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Novo estoque</div>
                  <input className="input" value={moveStockQty} onChange={(e) => setMoveStockQty(e.target.value)} inputMode="numeric" placeholder="Ex: 10" />
                </div>
              ) : (
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Quantidade</div>
                  <input className="input" value={moveQty} onChange={(e) => setMoveQty(e.target.value)} inputMode="numeric" placeholder="Ex: 2" />
                </div>
              )}

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Descrição</div>
                <input className="input" value={moveDescription} onChange={(e) => setMoveDescription(e.target.value)} placeholder="Opcional" />
              </div>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={busyMove} onClick={() => setMovingProduct(null)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${busyMove ? " btn-disabled" : ""}`} disabled={busyMove} onClick={saveStockMovement}>
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div>{content}</div>
    </div>
  );
}
