"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type TenantsResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string; slug: string }>;
    }
  | { ok: false; error: string };

export default function AppHomePage() {
  const router = useRouter();
  const [data, setData] = useState<TenantsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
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
        if (canceled || !j) return;
        setData(j);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar.");
      });
    return () => {
      canceled = true;
    };
  }, [router]);

  useEffect(() => {
    if (!data || !data.ok) return;
    const lastTenantSlug = localStorage.getItem("barbersaas:lastTenantSlug") || "";
    if (lastTenantSlug.trim()) {
      const existsSlug = data.tenants.some((t) => t.slug === lastTenantSlug);
      if (existsSlug) {
        router.replace(`/t/${lastTenantSlug}`);
        return;
      }
    }

    const lastTenantId = Number(localStorage.getItem("barbersaas:lastTenantId") || "");
    if (!Number.isFinite(lastTenantId)) return;
    const existsId = data.tenants.some((t) => t.tenantId === lastTenantId);
    if (!existsId) return;
    const slug = data.tenants.find((t) => t.tenantId === lastTenantId)?.slug;
    router.replace(`/t/${slug || lastTenantId}`);
  }, [data, router]);

  const content = useMemo(() => {
    if (error) return <div>{error}</div>;
    if (!data) return <div>Carregando...</div>;
    if (!data.ok) return <div>{data.error}</div>;
    if (!data.tenants.length) return <div>Você não tem tenants associados.</div>;

    return (
      <div style={{ display: "grid", gap: 10 }}>
        {data.tenants.map((t) => (
          <Link
            key={t.tenantId}
            href={`/t/${t.slug}`}
            onClick={() => {
              localStorage.setItem("barbersaas:lastTenantId", String(t.tenantId));
              localStorage.setItem("barbersaas:lastTenantSlug", t.slug);
            }}
            style={{
              padding: 14,
              borderRadius: 14,
              border: "1px solid #e5e7eb",
              background: "#fff",
              display: "grid",
              gap: 2,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 16 }}>{t.name}</div>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Acesso: {t.role}</div>
          </Link>
        ))}
      </div>
    );
  }, [data, error]);

  return (
    <div
      style={{
        padding: 20,
        paddingTop: 22,
        maxWidth: 520,
        margin: "0 auto",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <div style={{ display: "grid", gap: 2 }}>
          <div style={{ fontSize: 12, color: "#6b7280" }}>Selecione a barbearia</div>
          <div style={{ fontSize: 18, fontWeight: 800 }}>BarberSaaS</div>
        </div>
        <button
          type="button"
          onClick={async () => {
            await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
            router.replace("/login");
          }}
          style={{
            height: 36,
            padding: "0 12px",
            borderRadius: 10,
            border: "1px solid #e5e7eb",
            background: "#fff",
            fontSize: 14,
          }}
        >
          Sair
        </button>
      </div>
      <div style={{ marginTop: 16 }}>{content}</div>
    </div>
  );
}
