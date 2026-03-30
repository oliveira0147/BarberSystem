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

type Barber = { id: number; name: string; active: boolean };
type Service = { id: number; name: string; durationMinutes: number; barberId: number | null; active: boolean };
type Appointment = {
  id: number;
  barberId: number;
  customerId: number;
  customerName: string;
  serviceId: number;
  startAt: string;
  endAt: string;
  status: "scheduled" | "confirmed" | "completed" | "canceled" | "no_show";
  notes: string | null;
};

type AppointmentsResponse =
  | { appointments: Appointment[]; pagination: { limit: number; offset: number } }
  | { error: string };
type BarbersResponse = { barbers: Array<{ id: number; name: string; active: boolean }> } | { error: string };
type ServicesResponse = { services: Service[] } | { error: string };
type AvailabilityResponse =
  | { slots: Array<{ time: string; available: boolean }> }
  | { error: string };

function formatTime(d: Date) {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function minutesOfDay(d: Date) {
  return d.getHours() * 60 + d.getMinutes();
}

export default function AgendaPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const [tenantId, setTenantId] = useState<number | null>(null);

  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [barbers, setBarbers] = useState<Barber[] | null>(null);
  const [services, setServices] = useState<Service[] | null>(null);
  const [appointments, setAppointments] = useState<AppointmentsResponse | null>(null);

  const [barberId, setBarberId] = useState<string>("");
  const [date, setDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [offset, setOffset] = useState(0);
  const limit = 200;

  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<{
    id: number;
    time: string;
    customerName: string;
    barberName: string;
    serviceName: string;
    status: Appointment["status"];
  } | null>(null);
  const [payment, setPayment] = useState<{ paid: boolean; method: string | null; orderId: number | null } | null>(null);
  const [paymentPaid, setPaymentPaid] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<string>("");
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [busyCreate, setBusyCreate] = useState(false);
  const [createServiceId, setCreateServiceId] = useState<string>("");
  const [createBarberId, setCreateBarberId] = useState<string>("");
  const [createDate, setCreateDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [createTime, setCreateTime] = useState<string>("");
  const [availableSlots, setAvailableSlots] = useState<Array<{ time: string; available: boolean }>>([]);
  const [createCustomerId, setCreateCustomerId] = useState<string>("");
  const [createNotes, setCreateNotes] = useState<string>("");

  const canManage = role && ["owner", "manager", "reception", "barber"].includes(role);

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
    return j;
  }, [router, tenantId]);

  const fetchServices = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const r = await fetch(`/api/tenants/${id}/services`, { credentials: "include" });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as ServicesResponse | null;
    return j;
  }, [router, tenantId]);

  const fetchAppointments = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const qs: string[] = [`limit=${limit}`, `offset=${offset}`, `date=${encodeURIComponent(date)}`];
    if (barberId.trim()) qs.push(`barberId=${Number(barberId)}`);
    const r = await fetch(`/api/tenants/${id}/appointments?${qs.join("&")}`, {
      credentials: "include",
    });
    if (r.status === 401) {
      router.replace("/login");
      return null;
    }
    const j = (await r.json().catch(() => null)) as AppointmentsResponse | null;
    return j;
  }, [barberId, date, limit, offset, router, tenantId]);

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
        if (!t.role) return;
        const [bs, ss, appts] = await Promise.all([
          fetchBarbers(t.tenantId),
          fetchServices(t.tenantId),
          fetchAppointments(t.tenantId),
        ]);
        if (canceled) return;
        setError(null);
        if (bs && "barbers" in bs) setBarbers(bs.barbers.map((b) => ({ id: b.id, name: b.name, active: b.active })));
        if (ss && "services" in ss) setServices(ss.services);
        if (appts) setAppointments(appts);
      } catch {
        if (canceled) return;
        setError("Falha ao carregar agenda.");
      }
    })();
    return () => {
      canceled = true;
    };
  }, [fetchAppointments, fetchBarbers, fetchServices, fetchTenant, router, tenantKey]);

  useEffect(() => {
    let canceled = false;
    if (tenantId === null) return;
    fetchAppointments()
      .then((j) => {
        if (canceled || !j) return;
        setAppointments(j);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar agenda.");
      });
    return () => {
      canceled = true;
    };
  }, [fetchAppointments, tenantId]);

  const loadAvailability = useCallback(async (barberId2: number, serviceId2: number, date2: string) => {
    if (tenantId === null) return;
    const r = await fetch(
      `/api/tenants/${tenantId}/barbers/${barberId2}/availability?date=${encodeURIComponent(
        date2,
      )}&serviceId=${serviceId2}`,
      { credentials: "include" },
    );
    const j = (await r.json().catch(() => null)) as AvailabilityResponse | null;
    if (!j || "error" in j) {
      setAvailableSlots([]);
      return;
    }
    setAvailableSlots(j.slots);
  }, [tenantId]);

  const openCreate = useCallback(() => {
    if (!canManage) return;
    setError(null);
    setCreateServiceId("");
    setCreateBarberId("");
    setCreateDate(new Date().toISOString().slice(0, 10));
    setCreateTime("");
    setCreateCustomerId("");
    setCreateNotes("");
    setAvailableSlots([]);
    setCreating(true);
  }, [canManage]);

  const openDetails = useCallback(async (apptId: number) => {
    if (tenantId === null) return;
    if (!appointments || "error" in appointments) return;
    const a = appointments.appointments.find((x) => x.id === apptId);
    if (!a) return;
    const start = new Date(a.startAt);
    const end = new Date(a.endAt);
    const timeStr = `${formatTime(start)} - ${formatTime(end)}`;
    const barberName = (barbers ?? []).find((b) => b.id === a.barberId)?.name ?? `#${a.barberId}`;
    const serviceName = (services ?? []).find((s) => s.id === a.serviceId)?.name ?? `#${a.serviceId}`;
    const customerName = a.customerName?.trim() ? a.customerName.trim() : `Cliente #${a.customerId}`;
    setSelected({ id: a.id, time: timeStr, customerName, barberName, serviceName, status: a.status });
    setPayment(null);
    setPaymentPaid(false);
    setPaymentMethod("");
    try {
      const r = await fetch(`/api/tenants/${tenantId}/appointments/${a.id}/payment`, { credentials: "include" });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { payment?: { paid: boolean; method: string | null; orderId: number | null }; error?: string } | null;
      if (j?.payment) {
        setPayment(j.payment);
        setPaymentPaid(Boolean(j.payment.paid));
        setPaymentMethod(j.payment.method ?? "");
      }
    } catch {
    }
  }, [appointments, barbers, router, services, tenantId]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selected]);

  const savePayment = useCallback(async () => {
    if (!selected) return;
    if (tenantId === null) return;
    if (!paymentPaid) {
      setError("Marque como pago para registrar no faturamento.");
      return;
    }
    if (!paymentMethod) {
      setError("Selecione a forma de pagamento.");
      return;
    }
    setPaymentBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/appointments/${selected.id}/payment`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ paid: true, method: paymentMethod }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { payment?: { paid: boolean; method: string | null; orderId: number | null }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao salvar pagamento.");
        return;
      }
      if (j?.payment) {
        setPayment(j.payment);
        setPaymentPaid(Boolean(j.payment.paid));
        setPaymentMethod(j.payment.method ?? "");
      }
    } finally {
      setPaymentBusy(false);
    }
  }, [paymentMethod, paymentPaid, router, selected, tenantId]);

  useEffect(() => {
    if (!creating) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCreating(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [creating]);

  const onChangeCreateFields = useCallback((next: Partial<{ barberId: string; serviceId: string; date: string }>) => {
    const bId = next.barberId ?? createBarberId;
    const sId = next.serviceId ?? createServiceId;
    const d = next.date ?? createDate;
    setCreateBarberId(bId);
    setCreateServiceId(sId);
    setCreateDate(d);
    setCreateTime("");
    setAvailableSlots([]);
    const bNum = bId.trim() ? Number(bId) : NaN;
    const sNum = sId.trim() ? Number(sId) : NaN;
    if (Number.isFinite(bNum) && Number.isFinite(sNum) && d.trim()) {
      loadAvailability(bNum, sNum, d);
    }
  }, [createBarberId, createDate, createServiceId, loadAvailability]);

  const createAppointment = useCallback(async () => {
    if (!canManage) return;
    if (tenantId === null) return;
    const barberIdNum = createBarberId.trim() ? Number(createBarberId) : NaN;
    const serviceIdNum = createServiceId.trim() ? Number(createServiceId) : NaN;
    const customerIdNum = createCustomerId.trim() ? Number(createCustomerId) : NaN;
    if (!Number.isFinite(barberIdNum)) {
      setError("Selecione o barbeiro.");
      return;
    }
    if (!Number.isFinite(serviceIdNum)) {
      setError("Selecione o serviço.");
      return;
    }
    if (!Number.isFinite(customerIdNum)) {
      setError("Informe o cliente (ID).");
      return;
    }
    if (!createDate.trim() || !createTime.trim()) {
      setError("Selecione data e horário.");
      return;
    }
    const startAt = new Date(`${createDate}T${createTime}:00`);
    if (Number.isNaN(startAt.getTime())) {
      setError("Data/Horário inválido.");
      return;
    }
    setBusyCreate(true);
    setError(null);
    try {
      const r = await fetch(`/api/tenants/${tenantId}/appointments`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          barberId: barberIdNum,
          serviceId: serviceIdNum,
          customerId: customerIdNum,
          startAt: startAt.toISOString(),
          notes: createNotes || null,
        }),
      });
      if (r.status === 401) {
        router.replace("/login");
        return;
      }
      const j = (await r.json().catch(() => null)) as { appointment?: { id: number }; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? "Falha ao agendar.");
        return;
      }
      setCreating(false);
      const appts = await fetchAppointments();
      if (appts) setAppointments(appts);
    } finally {
      setBusyCreate(false);
    }
  }, [canManage, createBarberId, createCustomerId, createDate, createNotes, createServiceId, createTime, fetchAppointments, router, tenantId]);

  const content = useMemo(() => {
    if (!role) return <div>Carregando...</div>;
    if (!canManage) return <div className="text-muted">Sem acesso à agenda.</div>;
    if (error) return <div>{error}</div>;
    if (!appointments || !barbers) return <div>Carregando...</div>;
    if ("error" in appointments) return <div>{appointments.error}</div>;

    const barberNameById = new Map<number, string>();
    for (const b of barbers) barberNameById.set(b.id, b.name);
    const serviceNameById = new Map<number, string>();
    for (const s of services ?? []) serviceNameById.set(s.id, s.name);

    const startHour = 7;
    const endHour = 22;
    const hourHeight = 64;
    const dayStartMin = startHour * 60;
    const dayEndMin = endHour * 60;
    const totalHeight = ((dayEndMin - dayStartMin) / 60) * hourHeight;

    const blocks = appointments.appointments
      .map((a) => {
        const start = new Date(a.startAt);
        const end = new Date(a.endAt);
        const startMin = minutesOfDay(start);
        const endMin = minutesOfDay(end);
        const topMin = Math.max(dayStartMin, startMin);
        const bottomMin = Math.min(dayEndMin, endMin);
        if (bottomMin <= dayStartMin || topMin >= dayEndMin) return null;
        const top = ((topMin - dayStartMin) / 60) * hourHeight;
        const height = Math.max(28, ((bottomMin - topMin) / 60) * hourHeight);
        const barberName = barberNameById.get(a.barberId) ?? `#${a.barberId}`;
        const serviceName = serviceNameById.get(a.serviceId) ?? `#${a.serviceId}`;
        const timeLabel = `${formatTime(start)} - ${formatTime(end)}`;
        const customerName = a.customerName?.trim() ? a.customerName.trim() : `Cliente #${a.customerId}`;
        const title = customerName;
        const sub = `${timeLabel} • ${serviceName} • ${barberName}`;
        const bg =
          a.status === "canceled"
            ? "rgba(148,163,184,0.10)"
            : a.status === "completed"
              ? "rgba(16,185,129,0.12)"
              : a.status === "confirmed"
                ? "rgba(99,102,241,0.16)"
                : "rgba(2,6,23,0.35)";
        const border =
          a.status === "canceled"
            ? "1px solid rgba(148,163,184,0.22)"
            : a.status === "completed"
              ? "1px solid rgba(16,185,129,0.25)"
              : a.status === "confirmed"
                ? "1px solid rgba(99,102,241,0.30)"
                : "1px solid rgba(148,163,184,0.18)";
        return { id: a.id, top, height, title, sub, status: a.status, bg, border };
      })
      .filter(Boolean) as Array<{
      id: number;
      top: number;
      height: number;
      title: string;
      sub: string;
      status: Appointment["status"];
      bg: string;
      border: string;
    }>;

    return (
      <div className="grid" style={{ gap: 12 }}>
        <div className="card">
          <div className="row-between" style={{ alignItems: "center" }}>
            <div className="label">Agenda</div>
            <button type="button" className="btn btn-secondary btn-small" onClick={openCreate} style={{ width: 34 }}>
              +
            </button>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
            <select className="select" value={barberId} onChange={(e) => { setOffset(0); setBarberId(e.target.value); }} style={{ width: 200 }}>
              <option value="">Todos os barbeiros</option>
              {barbers.map((b) => (
                <option key={b.id} value={String(b.id)}>{b.name}</option>
              ))}
            </select>
            <input type="date" className="input" value={date} onChange={(e) => { setOffset(0); setDate(e.target.value); }} />
          </div>

          <div className="grid" style={{ gap: 10, marginTop: 12 }}>
            {appointments.appointments.length ? (
              <div style={{ position: "relative", height: totalHeight, borderRadius: 14, border: "1px solid rgba(148,163,184,0.18)", overflow: "hidden" }}>
                {Array.from({ length: endHour - startHour + 1 }).map((_, i) => {
                  const h = startHour + i;
                  const top = ((h * 60 - dayStartMin) / 60) * hourHeight;
                  if (top < 0 || top > totalHeight) return null;
                  return (
                    <div key={h} style={{ position: "absolute", left: 0, right: 0, top, height: 0 }}>
                      <div style={{ position: "absolute", left: 10, top: -8, fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
                        {String(h).padStart(2, "0")}:00
                      </div>
                      <div style={{ position: "absolute", left: 64, right: 0, top: 0, borderTop: "1px solid rgba(148,163,184,0.14)" }} />
                    </div>
                  );
                })}
                {blocks.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      position: "absolute",
                      left: 64,
                      right: 10,
                      top: b.top + 8,
                      height: b.height - 12,
                      borderRadius: 12,
                      border: b.border,
                      background: b.bg,
                      padding: 10,
                      overflow: "hidden",
                      cursor: "pointer",
                    }}
                    role="button"
                    tabIndex={0}
                    onClick={() => openDetails(b.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") openDetails(b.id);
                    }}
                  >
                    <div className="row-between" style={{ alignItems: "baseline" }}>
                      <div className="title" style={{ fontSize: 14 }}>{b.title}</div>
                      <div className="text-muted" style={{ fontSize: 12 }}>{b.status}</div>
                    </div>
                    <div className="text-muted" style={{ fontSize: 12, marginTop: 4 }}>
                      {b.sub}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-muted" style={{ fontSize: 13 }}>Nenhum agendamento encontrado.</div>
            )}
          </div>
        </div>
      </div>
    );
  }, [appointments, barbers, barberId, canManage, date, error, openCreate, openDetails, role, services]);

  return (
    <div className="grid">
      <div className="title">Agenda</div>
      {error ? <div className="alert alert-danger" style={{ fontSize: 13 }}>{error}</div> : null}

      {creating ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setCreating(false);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Novo agendamento</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setCreating(false)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Barbeiro</div>
                <select className="select" value={createBarberId} onChange={(e) => onChangeCreateFields({ barberId: e.target.value })}>
                  <option value="">Selecione</option>
                  {barbers?.map((b) => (
                    <option key={b.id} value={String(b.id)}>{b.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Serviço</div>
                <select className="select" value={createServiceId} onChange={(e) => onChangeCreateFields({ serviceId: e.target.value })}>
                  <option value="">Selecione</option>
                  {services?.filter((s) => s.active).map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid modal-grid-2">
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Data</div>
                  <input type="date" className="input" value={createDate} onChange={(e) => onChangeCreateFields({ date: e.target.value })} />
                </div>
                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Horário</div>
                  <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                    {availableSlots.length ? availableSlots.map((s) => (
                      <button
                        key={s.time}
                        type="button"
                        className={`btn btn-small${createTime === s.time ? " btn-primary" : " btn-secondary"}${!s.available ? " btn-disabled" : ""}`}
                        disabled={!s.available}
                        onClick={() => setCreateTime(s.time)}
                      >
                        {s.time}
                      </button>
                    )) : (
                      <div className="text-muted" style={{ fontSize: 13 }}>Selecione barbeiro, serviço e data.</div>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Cliente (ID)</div>
                <input className="input" value={createCustomerId} onChange={(e) => setCreateCustomerId(e.target.value)} placeholder="Ex: 123" />
              </div>

              <div className="grid" style={{ gap: 6 }}>
                <div className="label">Observações</div>
                <input className="input" value={createNotes} onChange={(e) => setCreateNotes(e.target.value)} placeholder="Opcional" />
              </div>

              <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                <button type="button" className="btn btn-secondary" disabled={busyCreate} onClick={() => setCreating(false)}>
                  Descartar
                </button>
                <button type="button" className={`btn btn-primary${busyCreate ? " btn-disabled" : ""}`} disabled={busyCreate} onClick={createAppointment}>
                  Agendar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {selected ? (
        <div
          role="dialog"
          aria-modal="true"
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <div className="card modal-card">
            <div className="row-between" style={{ alignItems: "baseline" }}>
              <div className="title">Agendamento</div>
              <button type="button" className="btn btn-secondary btn-small" onClick={() => setSelected(null)}>
                Fechar
              </button>
            </div>

            <div className="grid" style={{ gap: 10, marginTop: 12 }}>
              <div className="card-ghost">
                <div className="grid" style={{ gap: 4 }}>
                  <div className="title" style={{ fontSize: 16 }}>{selected.customerName}</div>
                  <div className="text-muted" style={{ fontSize: 13 }}>
                    {selected.time} • {selected.serviceName} • {selected.barberName} • {selected.status}
                  </div>
                </div>
              </div>

              <div className="card-ghost">
                <div className="label">Pagamento</div>
                <div className="grid" style={{ gap: 10, marginTop: 10 }}>
                  <label className="row" style={{ gap: 8, alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={paymentPaid}
                      onChange={(e) => setPaymentPaid(e.target.checked)}
                      disabled={Boolean(payment?.paid)}
                    />
                    <span className="text-muted" style={{ fontSize: 13 }}>
                      Pago
                    </span>
                  </label>
                  <select
                    className="select"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    disabled={!paymentPaid || Boolean(payment?.paid)}
                  >
                    <option value="">Forma de pagamento</option>
                    <option value="cash">Dinheiro</option>
                    <option value="pix">Pix</option>
                    <option value="card">Cartão</option>
                    <option value="other">Outros</option>
                  </select>
                  <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className={`btn btn-primary${paymentBusy || Boolean(payment?.paid) ? " btn-disabled" : ""}`}
                      disabled={paymentBusy || Boolean(payment?.paid)}
                      onClick={savePayment}
                    >
                      {payment?.paid ? "Registrado" : "Salvar pagamento"}
                    </button>
                  </div>
                  {payment?.paid ? (
                    <div className="text-muted" style={{ fontSize: 12 }}>
                      Registrado no faturamento (pedido #{payment.orderId ?? "-"}).
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div>{content}</div>
    </div>
  );
}
