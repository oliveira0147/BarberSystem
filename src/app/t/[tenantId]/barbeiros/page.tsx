"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";

type Barber = {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  createdAt: string;
};

type BarbersResponse = { barbers: Barber[] } | { error: string };

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

export default function BarbeirosPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);

  const [role, setRole] = useState<string | null>(null);
  const canManage = role === "owner" || role === "manager";

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [barbers, setBarbers] = useState<Barber[] | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [active, setActive] = useState(true);
  const [busyCreate, setBusyCreate] = useState(false);

  const [editing, setEditing] = useState<Barber | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editActive, setEditActive] = useState(true);
  const [editBusy, setEditBusy] = useState(false);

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
        const barbersRes = await fetchBarbers(t.tenantId);
        return { t, barbersRes };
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

        if (!res.barbersRes) return;
        if ("error" in res.barbersRes) {
          setError(res.barbersRes.error);
          setBarbers(null);
        } else {
          setError(null);
          setBarbers(res.barbersRes.barbers);
        }
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar barbeiros.");
        setBarbers(null);
      })
      .finally(() => {
        if (canceled) return;
        setLoading(false);
      });
    return () => {
      canceled = true;
    };
  }, [fetchBarbers, fetchTenant, router, tenantKey]);

  useEffect(() => {
    if (!editing) return;
    setEditName(editing.name);
    setEditEmail(editing.email ?? "");
    setEditPhone(editing.phone ?? "");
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

  const refresh = useCallback(async () => {
    const j = await fetchBarbers();
    if (j && "barbers" in j) setBarbers(j.barbers);
  }, [fetchBarbers]);

  const createBarber = useCallback(async () => {
    if (tenantId === null) return;
    if (!canManage) {
      setError("Sem permissão.");
      return;
    }
    if (!name.trim()) {
      setError("Informe o nome do barbeiro.");
      return;
    }
    if (!email.trim()) {
      setError("Informe o email do barbeiro.");
      return;
    }
    setBusyCreate(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/barbers`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          active,
        }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { barber?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao criar barbeiro.");
        return;
      }
      setName("");
      setEmail("");
      setPhone("");
      setActive(true);
      await refresh();
    } finally {
      setBusyCreate(false);
    }
  }, [active, canManage, email, name, phone, refresh, router, tenantId]);

  const patchBarber = useCallback(
    async (id: number, data: Partial<{ name: string; email: string | null; phone: string | null; active: boolean }>) => {
      if (tenantId === null) return;
      if (!canManage) {
        setError("Sem permissão.");
        return;
      }
      setError(null);
      const r = await fetch(`/api/tenants/${tenantId}/barbers/${id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { barber?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao atualizar barbeiro.");
        return;
      }
      await refresh();
    },
    [canManage, refresh, router, tenantId],
  );

  const saveEdit = useCallback(async () => {
    if (!editing) return;
    const n = editName.trim();
    if (!n) {
      setError("Informe o nome do barbeiro.");
      return;
    }
    const e = editEmail.trim();
    if (!e) {
      setError("Informe o email do barbeiro.");
      return;
    }
    const p = editPhone.trim() || null;

    const data: Partial<{ name: string; email: string | null; phone: string | null; active: boolean }> = {};
    if (n !== editing.name) data.name = n;
    if ((editing.email ?? null) !== e) data.email = e;
    if ((editing.phone ?? null) !== p) data.phone = p;
    if (editActive !== editing.active) data.active = editActive;

    if (!Object.keys(data).length) {
      setEditing(null);
      return;
    }

    setEditBusy(true);
    try {
      await patchBarber(editing.id, data);
      setEditing(null);
    } finally {
      setEditBusy(false);
    }
  }, [editActive, editEmail, editName, editPhone, editing, patchBarber]);

  const list = useMemo(() => {
    if (loading) return <div className="text-muted">Carregando...</div>;
    if (error) return <div>{error}</div>;
    if (!barbers) return null;
    if (barbers.length === 0) return <div className="text-muted">Nenhum barbeiro cadastrado.</div>;
    return (
      <div className="grid" style={{ gap: 10 }}>
        {barbers.map((b) => (
          <div key={b.id} className="card">
            <div className="row-between" style={{ alignItems: "center" }}>
              <div className="grid" style={{ gap: 2 }}>
                <div className="title">{b.name}</div>
                <div className="text-muted" style={{ fontSize: 12 }}>
                  {b.active ? "Ativo" : "Inativo"} • {b.email ? `Email: ${b.email}` : "Sem email"} •{" "}
                  {b.phone ? `Tel: ${b.phone}` : "Sem telefone"}
                </div>
              </div>
              {canManage ? (
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-secondary btn-small" onClick={() => patchBarber(b.id, { active: !b.active })}>
                    {b.active ? "Desativar" : "Ativar"}
                  </button>
                  <button className="btn btn-secondary btn-small" onClick={() => setEditing(b)}>
                    Editar
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    );
  }, [barbers, canManage, error, loading, patchBarber]);

  return (
    <div className="grid" style={{ gap: 12 }}>
      <div className="title">Barbeiros</div>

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
              <div className="title">Editar barbeiro</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setEditing(null)}>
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
                  <div className="label">Email</div>
                  <input
                    className="input"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    inputMode="email"
                    autoComplete="email"
                    placeholder="Obrigatório"
                  />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Telefone</div>
                  <input className="input" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="Opcional" />
                </div>
              </div>

              <label className="row" style={{ gap: 8, alignItems: "center" }}>
                <input type="checkbox" checked={editActive} onChange={(e) => setEditActive(e.target.checked)} />
                <span className="text-muted" style={{ fontSize: 13 }}>Ativo</span>
              </label>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={editBusy} onClick={() => setEditing(null)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${editBusy ? " btn-disabled" : ""}`} disabled={editBusy} onClick={saveEdit}>
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {canManage ? (
        <div className="card">
          <div className="label">Novo barbeiro</div>
          <div className="grid" style={{ gap: 10, marginTop: 10 }}>
            <div className="grid" style={{ gap: 6 }}>
              <div className="label">Nome</div>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do barbeiro" />
            </div>

            <div className="grid modal-grid-2">
              <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Email</div>
                  <input
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    inputMode="email"
                    autoComplete="email"
                    placeholder="Obrigatório"
                  />
              </div>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Telefone</div>
                <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Opcional" />
              </div>
            </div>

            <label className="row" style={{ gap: 8, alignItems: "center" }}>
              <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
              <span className="text-muted" style={{ fontSize: 13 }}>Ativo</span>
            </label>

            <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button type="button" className={`btn btn-primary${busyCreate ? " btn-disabled" : ""}`} disabled={busyCreate} onClick={createBarber}>
                Criar barbeiro
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="text-muted" style={{ fontSize: 13 }}>
            Você tem acesso apenas para visualizar.
          </div>
        </div>
      )}

      <div>{list}</div>
    </div>
  );
}
