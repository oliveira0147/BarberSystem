'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';

type Service = { id: number; name: string; durationMinutes: number; priceCents: number; barberId: number | null };
type Barber = { id: number; name: string };
type ServicesResponse = { services: Service[] } | { error: string };
type BarbersResponse = { barbers: Barber[] } | { error: string };
type AvailabilityResponse = { slots: Array<{ time: string; available: boolean }> } | { error: string };

function centsToBRL(cents: number) {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function normalizePhone(input: string) {
  return input.replace(/\D/g, '');
}

export default function AgendarPage() {
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";

  const [services, setServices] = useState<Service[] | null>(null);
  const [barbers, setBarbers] = useState<Barber[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [serviceId, setServiceId] = useState<string>('');
  const [barberId, setBarberId] = useState<string>('');
  const [date, setDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [slots, setSlots] = useState<Array<{ time: string; available: boolean }>>([]);
  const [time, setTime] = useState<string>('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [successId, setSuccessId] = useState<number | null>(null);

  const fetchServices = useCallback(async (forBarberId?: number) => {
    const qs = forBarberId ? `?barberId=${forBarberId}` : "";
    const r = await fetch(`/api/public/tenants/${tenantKey}/services${qs}`);
    const j = (await r.json().catch(() => null)) as ServicesResponse | null;
    return j;
  }, [tenantKey]);

  const fetchBarbers = useCallback(async () => {
    const r = await fetch(`/api/public/tenants/${tenantKey}/barbers`);
    const j = (await r.json().catch(() => null)) as BarbersResponse | null;
    return j;
  }, [tenantKey]);

  const fetchAvailability = useCallback(
    async (barberId2: number, serviceId2: number, date2: string) => {
      const r = await fetch(
        `/api/public/tenants/${tenantKey}/barbers/${barberId2}/availability?date=${encodeURIComponent(date2)}&serviceId=${serviceId2}`,
      );
      const j = (await r.json().catch(() => null)) as AvailabilityResponse | null;
      if (!j || 'error' in j) {
        setSlots([]);
        return;
      }
      setSlots(j.slots);
    },
    [tenantKey],
  );

  useEffect(() => {
    if (!tenantKey.trim()) return;
    let canceled = false;
    fetchBarbers()
      .then(async (bb) => {
        if (canceled) return;
        if (bb && 'barbers' in bb) {
          setBarbers(bb.barbers);
        }
        setError(null);
      })
      .catch(() => {
        if (canceled) return;
        setError('Falha ao carregar barbeiros.');
      });
    return () => {
      canceled = true;
    };
  }, [fetchBarbers, tenantKey]);

  const onChangeFields = useCallback(
    (next: Partial<{ barberId: string; serviceId: string; date: string }>) => {
      const bId = next.barberId ?? barberId;
      const sId = next.serviceId ?? serviceId;
      const d = next.date ?? date;
      setBarberId(bId);
      setServiceId(sId);
      setDate(d);
      setTime('');
      setSlots([]);
      const bNum = bId.trim() ? Number(bId) : NaN;
      const sNum = sId.trim() ? Number(sId) : NaN;
      if (Number.isFinite(bNum)) {
        fetchServices(bNum).then((res) => {
          if (res && 'services' in res) setServices(res.services);
        });
      } else {
        setServices(null);
      }
      if (Number.isFinite(bNum) && Number.isFinite(sNum) && d.trim()) {
        fetchAvailability(bNum, sNum, d);
      }
    },
    [barberId, date, fetchAvailability, fetchServices, serviceId],
  );

  const submit = useCallback(async () => {
    const barberIdNum = barberId.trim() ? Number(barberId) : NaN;
    const serviceIdNum = serviceId.trim() ? Number(serviceId) : NaN;
    if (!customerName.trim()) {
      setError('Informe seu nome.');
      return;
    }
    const phoneDigits = normalizePhone(customerPhone);
    if (phoneDigits.length !== 11 || phoneDigits[2] !== '9') {
      setError('Informe seu telefone com DDD no formato (99)999999999.');
      return;
    }
    if (!customerEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setError('Informe seu email.');
      return;
    }
    if (!Number.isFinite(barberIdNum)) {
      setError('Selecione o barbeiro.');
      return;
    }
    if (!Number.isFinite(serviceIdNum)) {
      setError('Selecione o serviço.');
      return;
    }
    if (!date.trim() || !time.trim()) {
      setError('Selecione data e horário.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await fetch(`/api/public/tenants/${tenantKey}/appointments`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          barberId: barberIdNum,
          serviceId: serviceIdNum,
          customerName: customerName.trim(),
          customerPhone: phoneDigits,
          customerEmail: customerEmail.trim(),
          date,
          time,
          notes: notes.trim() || null,
        }),
      });
      const j = (await r.json().catch(() => null)) as
        | { appointment?: { id: number }; emailSent?: boolean; emailError?: string; error?: string }
        | null;
      if (!r.ok) {
        setError(j?.error ?? 'Falha ao agendar.');
        return;
      }
      setSuccessId(j?.appointment?.id ?? null);
      if (j && j.emailSent === false) {
        setError(j.emailError ?? 'Agendado, mas falha ao enviar email de confirmação.');
      }
    } finally {
      setBusy(false);
    }
  }, [barberId, customerEmail, customerName, customerPhone, date, notes, serviceId, tenantKey, time]);

  const content = useMemo(() => {
    if (error) return <div>{error}</div>;
    if (!barbers) return <div>Carregando...</div>;
    if (successId) {
      return (
        <div className="card">
          <div className="title">Agendamento confirmado!</div>
          <div className="text-muted" style={{ fontSize: 13 }}>
            Número do agendamento: {successId}
          </div>
        </div>
      );
    }
    return (
      <div className="grid" style={{ gap: 12 }}>
        <div className="card">
          <div className="label">Escolha o barbeiro e o serviço</div>
          <div className="row" style={{ gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              className="select"
              value={barberId}
              onChange={(e) => onChangeFields({ barberId: e.target.value })}
              style={{ minWidth: 200 }}
            >
              <option value="">Barbeiro</option>
              {barbers.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
            </select>
            <select
              className="select"
              value={serviceId}
              onChange={(e) => onChangeFields({ serviceId: e.target.value })}
              style={{ minWidth: 220 }}
              disabled={!barberId.trim()}
            >
              <option value="">{barberId.trim() ? 'Selecione' : 'Selecione o barbeiro'}</option>
              {(services ?? []).map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name} • {centsToBRL(s.priceCents)}
                </option>
              ))}
            </select>
            <input type="date" className="input" value={date} onChange={(e) => onChangeFields({ date: e.target.value })} />
          </div>

          <div className="grid" style={{ gap: 6, marginTop: 12 }}>
            <div className="label">Horários disponíveis</div>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              {slots.length ? (
                slots.map((s) => (
                  <button
                    key={s.time}
                    type="button"
                    className={`btn btn-small${time === s.time ? ' btn-primary' : ' btn-secondary'}${!s.available ? ' btn-disabled' : ''}`}
                    disabled={!s.available}
                    aria-pressed={time === s.time}
                    onClick={() => setTime(s.time)}
                  >
                    {s.time}
                  </button>
                ))
              ) : (
                <div className="text-muted" style={{ fontSize: 13 }}>
                  Selecione serviço, barbeiro e data para ver horários.
                </div>
              )}
            </div>
            {time ? (
              <div className="text-muted" style={{ fontSize: 12 }}>
                Horário selecionado: <span style={{ fontWeight: 900, color: "#fff" }}>{time}</span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="card">
          <div className="label">Seus dados</div>
          <div className="grid" style={{ gap: 10, marginTop: 10 }}>
            <input className="input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Seu nome" />
            <input
              className="input"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="Telefone (DDD) (99)999999999"
            />
            <input
              className="input"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              inputMode="email"
              autoComplete="email"
              placeholder="Email"
            />
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Observações (opcional)" />
            <div className="row" style={{ gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" className={`btn btn-primary${busy ? ' btn-disabled' : ''}`} disabled={busy} onClick={submit}>
                Agendar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }, [barberId, barbers, busy, customerEmail, customerName, customerPhone, date, error, notes, onChangeFields, serviceId, services, slots, submit, successId, time]);

  return (
    <div className="grid">
      <div className="title">Agendar</div>
      {error ? <div className="alert alert-danger" style={{ fontSize: 13 }}>{error}</div> : null}
      <div>{content}</div>
    </div>
  );
}
