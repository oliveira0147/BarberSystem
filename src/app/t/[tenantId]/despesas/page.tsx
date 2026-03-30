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

type CategoriesResponse =
  | {
      categories: Array<{ id: number; name: string; createdAt: string }>;
    }
  | { error: string };

type ExpensesResponse =
  | {
      expenses: Array<{
        id: number;
        categoryId: number | null;
        categoryName: string | null;
        description: string;
        isRecurring: boolean;
        installmentsCount: number | null;
        amountCents: number;
        occurredAt: string;
        createdAt: string;
      }>;
      pagination: { total: number; limit: number; offset: number };
    }
  | { error: string };

function centsToBRL(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function parseCentsFromBRL(value: string): number | null {
  const raw = value.trim();
  if (!raw) return null;
  const normalized = raw.replace(/\./g, "").replace(",", ".");
  const n = Number(normalized);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.trunc(n * 100);
}

export default function DespesasPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);
  const [role, setRole] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [categories, setCategories] = useState<Array<{ id: number; name: string }> | null>(null);
  const [expenses, setExpenses] = useState<ExpensesResponse | null>(null);

  const [q, setQ] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const [newCatName, setNewCatName] = useState("");
  const [busyCat, setBusyCat] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);

  const [newDesc, setNewDesc] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newCategoryId, setNewCategoryId] = useState<string>("");
  const [newOccurredAt, setNewOccurredAt] = useState("");
  const [newIsRecurring, setNewIsRecurring] = useState(false);
  const [newIsInstallments, setNewIsInstallments] = useState(false);
  const [newInstallmentsCount, setNewInstallmentsCount] = useState("");
  const [busyExpense, setBusyExpense] = useState(false);
  const [creatingExpense, setCreatingExpense] = useState(false);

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

  const fetchCategories = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const r = await fetch(`/api/tenants/${id}/expense-categories`, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as CategoriesResponse | null;
    if (!j) return { error: "Falha ao carregar categorias." } as CategoriesResponse;
    return j;
  }, [router, tenantId]);

  const fetchExpenses = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const params: string[] = [];
    params.push(`limit=${limit}`, `offset=${offset}`, `q=${encodeURIComponent(q)}`);
    if (categoryId.trim()) params.push(`categoryId=${Number(categoryId)}`);
    if (start.trim()) params.push(`start=${encodeURIComponent(start)}`);
    if (end.trim()) params.push(`end=${encodeURIComponent(end)}`);
    const url = `/api/tenants/${id}/expenses?${params.join("&")}`;
    const r = await fetch(url, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as ExpensesResponse | null;
    if (!j) return { error: "Falha ao carregar despesas." } as ExpensesResponse;
    return j;
  }, [categoryId, end, limit, offset, q, router, start, tenantId]);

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
          setCategories(null);
          setExpenses(null);
          return;
        }
        const [cats, exps] = await Promise.all([fetchCategories(t.tenantId), fetchExpenses(t.tenantId)]);
        if (canceled) return;
        setError(null);
        if (cats && "categories" in cats) setCategories(cats.categories.map((c) => ({ id: c.id, name: c.name })));
        if (exps) setExpenses(exps);
      } catch {
        if (canceled) return;
        setError("Falha ao carregar despesas.");
      }
    })();
    return () => {
      canceled = true;
    };
  }, [fetchCategories, fetchExpenses, fetchTenant, router, tenantKey]);

  useEffect(() => {
    if (tenantId === null) return;
    if (role === "barber") return;
    let canceled = false;
    fetchExpenses()
      .then((j) => {
        if (canceled || !j) return;
        setExpenses(j);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar despesas.");
      });
    return () => {
      canceled = true;
    };
  }, [fetchExpenses, role, tenantId]);

  useEffect(() => {
    if (!creatingExpense && !creatingCategory) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCreatingExpense(false);
        setCreatingCategory(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [creatingCategory, creatingExpense]);

  const openCreateCategory = useCallback(() => {
    if (!canManage) return;
    setError(null);
    setNewCatName("");
    setCreatingCategory(true);
  }, [canManage]);

  const openCreateExpense = useCallback(() => {
    if (!canManage) return;
    setError(null);
    setNewDesc("");
    setNewAmount("");
    setNewCategoryId("");
    setNewOccurredAt("");
    setNewIsRecurring(false);
    setNewIsInstallments(false);
    setNewInstallmentsCount("");
    setCreatingExpense(true);
  }, [canManage]);

  const createCategory = useCallback(async () => {
    if (!canManage) return;
    if (tenantId === null) return;
    const name = newCatName.trim();
    if (!name) {
      setError("Informe o nome da categoria.");
      return;
    }
    setBusyCat(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/expense-categories`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { category?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao criar categoria.");
        return;
      }
      setNewCatName("");
      const cats = await fetchCategories();
      if (cats && "categories" in cats) setCategories(cats.categories.map((c) => ({ id: c.id, name: c.name })));
      setCreatingCategory(false);
    } finally {
      setBusyCat(false);
    }
  }, [canManage, fetchCategories, newCatName, router, tenantId]);

  const createExpense = useCallback(async () => {
    if (!canManage) return;
    if (tenantId === null) return;
    const description = newDesc.trim();
    if (!description) {
      setError("Informe a descrição.");
      return;
    }
    const amountCents = parseCentsFromBRL(newAmount);
    if (amountCents === null) {
      setError("Valor inválido.");
      return;
    }
    const occurredAt = newOccurredAt.trim();
    const categoryIdToSend = newCategoryId.trim() ? Number(newCategoryId) : null;
    if (occurredAt && !Number.isFinite(new Date(occurredAt).getTime())) {
      setError("Data inválida.");
      return;
    }
    const installmentsCount = newIsInstallments
      ? (() => {
          const raw = newInstallmentsCount.trim();
          if (!raw) return null;
          const n = Math.trunc(Number(raw.replace(",", ".")));
          if (!Number.isFinite(n) || n < 2) return null;
          return n;
        })()
      : null;
    if (newIsInstallments && installmentsCount === null) {
      setError("Informe a quantidade de parcelas (mínimo 2).");
      return;
    }
    setBusyExpense(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/expenses`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          description,
          amountCents,
          categoryId: categoryIdToSend,
          occurredAt: occurredAt || undefined,
          isRecurring: newIsRecurring,
          installmentsCount: installmentsCount ?? undefined,
        }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { expense?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao criar despesa.");
        return;
      }
      setNewDesc("");
      setNewAmount("");
      setNewCategoryId("");
      setNewOccurredAt("");
      setNewIsRecurring(false);
      setNewIsInstallments(false);
      setNewInstallmentsCount("");
      setCreatingExpense(false);
      const exps = await fetchExpenses();
      if (exps) setExpenses(exps);
    } finally {
      setBusyExpense(false);
    }
  }, [
    canManage,
    fetchExpenses,
    newAmount,
    newCategoryId,
    newDesc,
    newInstallmentsCount,
    newIsInstallments,
    newIsRecurring,
    newOccurredAt,
    router,
    tenantId,
  ]);

  const content = useMemo(() => {
    if (role === "barber") return <div className="text-muted">Sem acesso às despesas.</div>;
    if (error) return <div>{error}</div>;
    if (!expenses || !categories) return <div>Carregando...</div>;
    if ("error" in expenses) return <div>{expenses.error}</div>;

    const totalPages = Math.max(1, Math.ceil(expenses.pagination.total / expenses.pagination.limit));
    const currentPage = Math.floor(expenses.pagination.offset / expenses.pagination.limit) + 1;

    return (
      <div className="grid" style={{ gap: 12 }}>
        {canManage ? (
          <div className="card">
            <div className="row-between" style={{ alignItems: "center" }}>
              <div className="label">Categorias</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={openCreateCategory}>
                Criar categoria
              </button>
            </div>
          </div>
        ) : null}

        <div className="card">
          <div className="row-between" style={{ alignItems: "center" }}>
            <div className="label">Despesas</div>
            {canManage ? (
              <button type="button" className="btn btn-secondary btn-small" onClick={openCreateExpense} style={{ width: 34 }}>
                +
              </button>
            ) : null}
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
            <input className="input" value={q} onChange={(e) => { setOffset(0); setQ(e.target.value); }} placeholder="Buscar descrição" style={{ width: 240 }} />
            <select className="select" value={categoryId} onChange={(e) => { setOffset(0); setCategoryId(e.target.value); }} style={{ width: 200 }}>
              <option value="">Todas as categorias</option>
              {categories.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
            <input className="input" value={start} onChange={(e) => { setOffset(0); setStart(e.target.value); }} placeholder="Início (YYYY-MM-DD)" style={{ width: 160 }} />
            <input className="input" value={end} onChange={(e) => { setOffset(0); setEnd(e.target.value); }} placeholder="Fim (YYYY-MM-DD)" style={{ width: 160 }} />
            <div className="text-muted" style={{ fontSize: 12 }}>
              {expenses.pagination.total} itens • Página {currentPage}/{totalPages}
            </div>
          </div>

          <div className="grid" style={{ gap: 10, marginTop: 12 }}>
            {expenses.expenses.length ? (
              expenses.expenses.map((e) => (
                <div key={e.id} className="card-ghost">
                  <div className="row-between" style={{ alignItems: "center" }}>
                    <div className="grid" style={{ gap: 2 }}>
                      <div className="title" style={{ fontSize: 15 }}>{e.description}</div>
                      <div className="text-muted" style={{ fontSize: 12 }}>
                    {e.categoryName ?? "Sem categoria"} • {new Date(e.occurredAt).toLocaleDateString("pt-BR")}
                    {e.isRecurring ? " • Recorrente" : ""}
                    {e.installmentsCount !== null ? ` • ${e.installmentsCount}x` : ""}
                      </div>
                    </div>
                    <div style={{ fontWeight: 900 }}>{centsToBRL(e.amountCents)}</div>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-muted" style={{ fontSize: 13 }}>Nenhuma despesa encontrada.</div>
            )}
          </div>

          <div className="row" style={{ gap: 10, marginTop: 12, justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={expenses.pagination.offset <= 0}
              onClick={() => setOffset((o) => Math.max(0, o - limit))}
            >
              Anterior
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              disabled={expenses.pagination.offset + expenses.pagination.limit >= expenses.pagination.total}
              onClick={() => setOffset((o) => o + limit)}
            >
              Próximo
            </button>
          </div>
        </div>
      </div>
    );
  }, [
    canManage,
    categories,
    categoryId,
    end,
    error,
    expenses,
    limit,
    openCreateCategory,
    openCreateExpense,
    q,
    role,
    start,
  ]);

  return (
    <div className="grid">
      <div className="title">Despesas</div>
      {error ? <div className="alert alert-danger" style={{ fontSize: 13 }}>{error}</div> : null}

      {creatingCategory ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreatingCategory(false);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Nova categoria</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setCreatingCategory(false)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Nome</div>
                <input className="input" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="Ex: Aluguel" />
              </div>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={busyCat} onClick={() => setCreatingCategory(false)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${busyCat ? " btn-disabled" : ""}`} disabled={busyCat} onClick={createCategory}>
                  Criar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {creatingExpense ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreatingExpense(false);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Nova despesa</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setCreatingExpense(false)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Categoria</div>
                <select className="select" value={newCategoryId} onChange={(e) => setNewCategoryId(e.target.value)}>
                  <option value="">Sem categoria</option>
                  {categories?.map((c) => (
                    <option key={c.id} value={String(c.id)}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Descrição</div>
                <input className="input" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Ex: Aluguel" />
              </div>

              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Valor (R$)</div>
                  <input className="input" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} inputMode="decimal" placeholder="Ex: 1200,00" />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Data</div>
                  <input type="date" className="input" value={newOccurredAt} onChange={(e) => setNewOccurredAt(e.target.value)} />
                </div>
              </div>

              <label className="row" style={{ gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={newIsRecurring} onChange={(e) => setNewIsRecurring(e.target.checked)} />
                <span className="text-muted" style={{ fontSize: 13 }}>Recorrente (todo mês)</span>
              </label>

              <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <label className="row" style={{ gap: 8, alignItems: "center" }}>
                  <input type="checkbox" checked={newIsInstallments} onChange={(e) => setNewIsInstallments(e.target.checked)} />
                  <span className="text-muted" style={{ fontSize: 13 }}>Parcelado</span>
                </label>
                <input
                  className="input"
                  value={newInstallmentsCount}
                  onChange={(e) => setNewInstallmentsCount(e.target.value)}
                  inputMode="numeric"
                  placeholder="Parcelas (ex: 6)"
                  disabled={!newIsInstallments}
                  style={{ width: "min(180px, 100%)" }}
                />
              </div>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={busyExpense} onClick={() => setCreatingExpense(false)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${busyExpense ? " btn-disabled" : ""}`} disabled={busyExpense} onClick={createExpense}>
                  Adicionar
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
