'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

type BarbersResponse = { barbers: Array<{ id: number; name: string; active: boolean }> } | { error: string };
type WorkingHoursResponse = { hours: Array<{ weekday: number; start: string; end: string }> } | { error: string };

const WEEKDAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];

export default function PerfilPage() {
  const router = useRouter();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? '';
  const [tenantId, setTenantId] = useState<number | null>(null);

  const [role, setRole] = useState<string | null>(null);
  const [barbers, setBarbers] = useState<Array<{ id: number; name: string; active: boolean }> | null>(null);
  const [selectedBarberId, setSelectedBarberId] = useState<string>('');
  const [hours, setHours] = useState<Array<{ weekday: number; start: string; end: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const fetchTenant = useCallback(async () => {
    const r = await fetch('/api/tenants', { credentials: 'include' });
    if (r.status === 401) {
      router.replace('/login');
      return null;
    }
    const j = (await r.json().catch(() => null)) as TenantsResponse | null;
    if (!j || !j.ok) return null;
    const id = Number(tenantKey);
    const m = Number.isFinite(id) ? j.tenants.find((t) => t.tenantId === id) : j.tenants.find((t) => t.slug === tenantKey);
    if (!m) return null;
    return { tenantId: m.tenantId, role: m.role, slug: m.slug };
  }, [router, tenantKey]);

  const fetchBarbers = useCallback(async (tenantIdOverride?: number) => {
    const id = tenantIdOverride ?? tenantId;
    if (id === null) return null;
    const r = await fetch(`/api/tenants/${id}/barbers`, { credentials: 'include' });
    if (r.status === 401) {
      router.replace('/login');
      return null;
    }
    const j = (await r.json().catch(() => null)) as BarbersResponse | null;
    return j;
  }, [router, tenantId]);

  const fetchHours = useCallback(
    async (barberIdNum: number, tenantIdOverride?: number) => {
      const id = tenantIdOverride ?? tenantId;
      if (id === null) return null;
      const r = await fetch(`/api/tenants/${id}/barbers/${barberIdNum}/working-hours`, {
        credentials: 'include',
      });
      if (r.status === 401) {
        router.replace('/login');
        return null;
      }
      const j = (await r.json().catch(() => null)) as WorkingHoursResponse | null;
      return j;
    },
    [router, tenantId],
  );

  useEffect(() => {
    if (!tenantKey.trim()) {
      router.replace('/app');
      return;
    }
    let canceled = false;
    (async () => {
      try {
        const t = await fetchTenant();
        if (canceled) return;
        if (!t) {
          router.replace('/app');
          return;
        }
        setTenantId(t.tenantId);
        setRole(t.role);
        localStorage.setItem('barbersaas:lastTenantId', String(t.tenantId));
        localStorage.setItem('barbersaas:lastTenantSlug', t.slug);
        if (!t.role) return;
        const bs = await fetchBarbers(t.tenantId);
        if (canceled) return;
        setError(null);
        if (bs && 'barbers' in bs) {
          const list = bs.barbers.map((b) => ({ id: b.id, name: b.name, active: b.active }));
          setBarbers(list);
          if (t.role === 'barber') {
            // if user is barber, preselect their own record by finding an active barber with same name (fallback)
            const firstActive = list.find((b) => b.active);
            if (firstActive) setSelectedBarberId(String(firstActive.id));
          }
        }
      } catch {
        if (canceled) return;
        setError('Falha ao carregar perfil.');
      }
    })();
    return () => {
      canceled = true;
    };
  }, [fetchBarbers, fetchTenant, router, tenantKey]);

  useEffect(() => {
    let canceled = false;
    const idNum = selectedBarberId.trim() ? Number(selectedBarberId) : NaN;
    if (!Number.isFinite(idNum)) {
      setHours([]);
      return;
    }
    fetchHours(idNum)
      .then((j) => {
        if (canceled || !j) return;
        setError(null);
        if ('hours' in j) {
          const map = new Map(j.hours.map((h) => [h.weekday, h]));
          const all = Array.from({ length: 7 }).map((_, i) => {
            const h = map.get(i);
            return { weekday: i, start: h?.start ?? '', end: h?.end ?? '' };
          });
          setHours(all);
        }
      })
      .catch(() => {
        if (canceled) return;
        setError('Falha ao carregar horários.');
      });
    return () => {
      canceled = true;
    };
  }, [fetchHours, selectedBarberId]);

  const setHour = useCallback(
    (weekday: number, field: 'start' | 'end', value: string) => {
      setHours((prev) => prev.map((h) => (h.weekday === weekday ? { ...h, [field]: value } : h)));
    },
    [],
  );

  const save = useCallback(async () => {
    if (tenantId === null) return;
    const idNum = selectedBarberId.trim() ? Number(selectedBarberId) : NaN;
    if (!Number.isFinite(idNum)) {
      setError('Selecione o barbeiro.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        hours: hours.map((h) => ({
          weekday: h.weekday,
          start: h.start?.trim() || undefined,
          end: h.end?.trim() || undefined,
        })),
      };
      const r = await fetch(`/api/tenants/${tenantId}/barbers/${idNum}/working-hours`, {
        method: 'PUT',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (r.status === 401) {
        router.replace('/login');
        return;
      }
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!r.ok) {
        setError(j?.error ?? 'Falha ao salvar.');
        return;
      }
    } finally {
      setSaving(false);
    }
  }, [hours, router, selectedBarberId, tenantId]);

  const content = useMemo(() => {
    if (!role) return <div>Carregando...</div>;
    if (error) return <div>{error}</div>;
    if (!barbers) return <div>Carregando...</div>;
    return (
      <div className="grid" style={{ gap: 12 }}>
        <div className="card">
          <div className="row-between" style={{ alignItems: 'center' }}>
            <div className="label">Perfil • Horário de trabalho</div>
            <button type="button" className={`btn btn-primary btn-small${saving ? ' btn-disabled' : ''}`} disabled={saving} onClick={save}>
              Salvar
            </button>
          </div>
          <div className="grid" style={{ gap: 10, marginTop: 12 }}>
            <div className="grid" style={{ gap: 6 }}>
              <div className="label">Barbeiro</div>
              <select
                className="select"
                value={selectedBarberId}
                onChange={(e) => setSelectedBarberId(e.target.value)}
                disabled={role === 'barber'}
              >
                <option value="">Selecione</option>
                {barbers.map((b) => (
                  <option key={b.id} value={String(b.id)}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid" style={{ gap: 10 }}>
              {hours.map((h) => (
                <div key={h.weekday} className="grid modal-grid-2">
                  <div className="grid" style={{ gap: 6 }}>
                    <div className="label">{WEEKDAYS[h.weekday]}</div>
                    <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <input type="time" className="input" value={h.start} onChange={(e) => setHour(h.weekday, 'start', e.target.value)} />
                      <span className="text-muted" style={{ fontSize: 12 }}>até</span>
                      <input type="time" className="input" value={h.end} onChange={(e) => setHour(h.weekday, 'end', e.target.value)} />
                      <span className="text-muted" style={{ fontSize: 12 }}>deixe em branco para não trabalhar neste dia</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }, [barbers, error, hours, role, save, saving, selectedBarberId, setHour]);

  return (
    <div className="grid">
      <div className="title">Perfil</div>
      {error ? <div className="alert alert-danger" style={{ fontSize: 13 }}>{error}</div> : null}
      <div>{content}</div>
    </div>
  );
}
