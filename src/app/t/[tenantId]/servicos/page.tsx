"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";

type Service = {
  id: number;
  barberId: number | null;
  name: string;
  durationMinutes: number;
  priceCents: number;
  active: boolean;
  createdAt: string;
};

type ServicesResponse =
  | { services: Service[] }
  | { error: string };

type BarbersResponse =
  | {
      barbers: Array<{
        id: number;
        name: string;
        email: string | null;
        phone: string | null;
        active: boolean;
        createdAt: string;
      }>;
    }
  | { error: string };

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

export default function ServicosPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [services, setServices] = useState<Service[] | null>(null);
  const [barbers, setBarbers] = useState<Array<{ id: number; name: string; active: boolean }> | null>(
    null,
  );
  const [role, setRole] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<string>("");
  const [price, setPrice] = useState<string>("");
  const [active, setActive] = useState(true);
  const [busyCreate, setBusyCreate] = useState(false);
  const [selectedBarberId, setSelectedBarberId] = useState<string>("");
  const [editing, setEditing] = useState<Service | null>(null);
  const [editName, setEditName] = useState("");
  const [editDurationMinutes, setEditDurationMinutes] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [editBusy, setEditBusy] = useState(false);

  const fetchServices = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const base = `/api/tenants/${id}/services`;
    const url =
      role === "owner" || role === "manager"
        ? selectedBarberId.trim()
          ? `${base}?barberId=${Number(selectedBarberId)}`
          : base
        : base;
    const r = await fetch(url, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as ServicesResponse | null;
    if (!j) return { error: "Falha ao carregar serviços." } as ServicesResponse;
    return j;
  }, [role, router, selectedBarberId, tenantId]);

  const fetchBarbers = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const r = await fetch(`/api/tenants/${id}/barbers`, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as BarbersResponse | null;
    if (!j) return { error: "Falha ao carregar barbeiros." } as BarbersResponse;
    return j;
  }, [router, tenantId]);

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

  useEffect(() => {
    if (!editing) return;
    setEditName(editing.name);
    setEditDurationMinutes(String(editing.durationMinutes));
    setEditPrice(String(editing.priceCents / 100));
    setEditActive(editing.active);
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditing(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [editing]);

  useEffect(() => {
    if (!tenantKey.trim()) {
      router.replace("/app");
      return;
    }
    let canceled = false;
    setLoading(true);
    setError(null);
    fetchTenant()
      .then(async (t) => {
        if (!t) return null;
        const [servicesRes, barbersRes] = await Promise.all([fetchServices(t.tenantId), fetchBarbers(t.tenantId)]);
        return { t, servicesRes, barbersRes };
      })
      .then((res) => {
        if (canceled) return;
        if (!res) {
          router.replace("/app");
          return;
        }

        setTenantId(res.t.tenantId);
        setRole(res.t.role);
        localStorage.setItem("barbersaas:lastTenantId", String(res.t.tenantId));
        localStorage.setItem("barbersaas:lastTenantSlug", res.t.slug);

        if (!res.servicesRes) return;
        if ("error" in res.servicesRes) {
          setError(res.servicesRes.error);
          setServices(null);
        } else {
          setError(null);
          setServices(res.servicesRes.services);
        }

        if (res.barbersRes && "barbers" in res.barbersRes) {
          const items = res.barbersRes.barbers.map((b) => ({
            id: b.id,
            name: b.name,
            active: b.active,
          }));
          setBarbers(items);
          if (!selectedBarberId && items.length === 1) {
            setSelectedBarberId(String(items[0].id));
          }
        } else {
          setBarbers(null);
        }
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar serviços.");
        setServices(null);
      })
      .finally(() => {
        if (canceled) return;
        setLoading(false);
      });
    return () => {
      canceled = true;
    };
  }, [fetchBarbers, fetchServices, fetchTenant, router, selectedBarberId, tenantKey]);

  const createService = useCallback(async () => {
    if (tenantId === null) return;
    const dRaw = durationMinutes.trim();
    if (!dRaw) {
      setError("Informe a duração (min).");
      return;
    }
    const d = Math.trunc(Number(dRaw.replace(",", ".")));
    const p = price.trim()
      ? Math.trunc(Number(price.replace(",", ".")) * 100)
      : 0;
    if (!name.trim()) {
      setError("Informe o nome do serviço.");
      return;
    }
    if (!Number.isFinite(d) || d < 1) {
      setError("Duração inválida.");
      return;
    }
    if (!Number.isFinite(p) || p < 0) {
      setError("Preço inválido.");
      return;
    }
    setBusyCreate(true);
    setError(null);
    try {
      const barberIdToSend =
        role === "owner" || role === "manager"
          ? selectedBarberId.trim()
            ? Number(selectedBarberId)
            : null
          : undefined;

      const r = await fetch(`/api/tenants/${tenantId}/services`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          durationMinutes: d,
          priceCents: p,
          active,
          barberId: barberIdToSend,
        }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { service?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao criar serviço.");
        return;
      }
      setName("");
      setDurationMinutes("");
      setPrice("");
      setActive(true);
      const j2 = await fetchServices();
      if (j2 && "services" in j2) setServices(j2.services);
    } finally {
      setBusyCreate(false);
    }
  }, [
    active,
    durationMinutes,
    fetchServices,
    name,
    price,
    role,
    router,
    selectedBarberId,
    tenantId,
  ]);

  const patchService = useCallback(async (id: number, data: Partial<{ name: string; durationMinutes: number; priceCents: number; active: boolean }>) => {
    if (tenantId === null) return;
    setError(null);
    const r = await fetch(`/api/tenants/${tenantId}/services/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    if (r.status === 401) {
      router.replace("/login");
      return;
    }
    const j = (await r.json().catch(() => null)) as { service?: { id: number }; error?: string } | null;
    if (!r.ok) {
      setError(j?.error ?? "Falha ao atualizar serviço.");
      return;
    }
    const j2 = await fetchServices();
    if (j2 && "services" in j2) setServices(j2.services);
  }, [fetchServices, router, tenantId]);

  const saveEdit = useCallback(async () => {
    if (!editing) return;
    const n = editName.trim();
    const d = Math.trunc(Number(editDurationMinutes.trim().replace(",", ".")));
    const p = Math.trunc(Number(editPrice.trim().replace(",", ".")) * 100);
    if (!n) {
      setError("Informe o nome do serviço.");
      return;
    }
    if (!Number.isFinite(d) || d < 1) {
      setError("Duração inválida.");
      return;
    }
    if (!Number.isFinite(p) || p < 0) {
      setError("Preço inválido.");
      return;
    }

    const data: Partial<{ name: string; durationMinutes: number; priceCents: number; active: boolean }> = {};
    if (n !== editing.name) data.name = n;
    if (d !== editing.durationMinutes) data.durationMinutes = d;
    if (p !== editing.priceCents) data.priceCents = p;
    if (editActive !== editing.active) data.active = editActive;

    if (!Object.keys(data).length) {
      setEditing(null);
      return;
    }

    setEditBusy(true);
    try {
      await patchService(editing.id, data);
      setEditing(null);
    } finally {
      setEditBusy(false);
    }
  }, [editActive, editDurationMinutes, editName, editPrice, editing, patchService]);

  const barberNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of barbers ?? []) map.set(b.id, b.name);
    return map;
  }, [barbers]);

  const list = useMemo(() => {
    if (loading) return <div className="text-muted">Carregando...</div>;
    if (error) return <div>{error}</div>;
    if (!services) return null;
    if (services.length === 0) return <div className="text-muted">Nenhum serviço cadastrado.</div>;
    return (
      <div className="grid" style={{ gap: 10 }}>
        {services.map((s) => (
          <div key={s.id} className="card">
            <div className="row-between" style={{ alignItems: "center" }}>
              <div>
                <div className="title">{s.name}</div>
                <div className="text-muted" style={{ fontSize: 12 }}>
                  Duração {s.durationMinutes} min • {(s.priceCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} • {s.active ? "Ativo" : "Inativo"}
                </div>
                {role === "owner" || role === "manager" ? (
                  <div className="text-muted" style={{ fontSize: 12 }}>
                    Barbeiro: {s.barberId ? (barberNameById.get(s.barberId) ?? `#${s.barberId}`) : "Todos"}
                  </div>
                ) : null}
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button
                  className="btn btn-secondary btn-small"
                  onClick={() => patchService(s.id, { active: !s.active })}
                >
                  {s.active ? "Desativar" : "Ativar"}
                </button>
                <button
                  className="btn btn-secondary btn-small"
                  onClick={() => setEditing(s)}
                >
                  Editar
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }, [barberNameById, error, loading, patchService, role, services]);

  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="title">{role === "barber" ? "Meus serviços" : "Serviços"}</div>
      {role === "barber" ? (
        <div className="text-muted" style={{ fontSize: 13 }}>
          Você gerencia apenas seus próprios serviços, com seus preços e durações.
        </div>
      ) : null}

      {error ? <div className="alert alert-danger" style={{ fontSize: 13 }}>{error}</div> : null}

      {editing ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditing(null);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Editar serviço</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setEditing(null)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Nome</div>
                <input
                  className="input"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Nome"
                />
              </div>

              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Duração (min)</div>
                  <input
                    className="input"
                    value={editDurationMinutes}
                    onChange={(e) => setEditDurationMinutes(e.target.value)}
                    inputMode="numeric"
                    placeholder="Ex: 30"
                  />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Preço (R$)</div>
                  <input
                    className="input"
                    value={editPrice}
                    onChange={(e) => setEditPrice(e.target.value)}
                    inputMode="decimal"
                    placeholder="Ex: 45,00"
                  />
                </div>
              </div>

              <label className="row" style={{ gap: 8, alignItems: "center" }}>
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                <span className="text-muted" style={{ fontSize: 13 }}>Ativo</span>
              </label>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={editBusy}
                  onClick={() => setEditing(null)}
                >
                  Descartar
                </button>
                <button
                  type="button"
                  className={`btn btn-primary${editBusy ? " btn-disabled" : ""}`}
                  disabled={editBusy}
                  onClick={saveEdit}
                >
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="label">{role === "barber" ? "Novo serviço (meu)" : "Novo serviço"}</div>
        <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
          {role === "owner" || role === "manager" ? (
            <select
              className="input"
              value={selectedBarberId}
              onChange={(e) => setSelectedBarberId(e.target.value)}
              style={{ width: 200, height: 42 }}
            >
              <option value="">Todos</option>
              {(barbers ?? []).map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
            </select>
          ) : null}
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome"
            className="input"
            style={{ width: 200 }}
          />
          <input
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
            inputMode="numeric"
            placeholder="Duração (min)"
            className="input"
            style={{ width: 150 }}
          />
          <input
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            placeholder="Preço (R$)"
            className="input"
            style={{ width: 150 }}
          />
          <label className="row" style={{ gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
            />
            <span className="text-muted" style={{ fontSize: 12 }}>Ativo</span>
          </label>
          <button
            onClick={createService}
            disabled={busyCreate}
            className={`btn btn-primary${busyCreate ? " btn-disabled" : ""}`}
          >
            Criar
          </button>
        </div>
      </div>

      <div>{list}</div>
    </div>
  );
}
