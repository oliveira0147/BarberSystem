"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type MeResponse =
  | { ok: true; user: { id: number; email: string; name: string }; tenants: Array<{ tenantId: number; role: string; name: string }> }
  | { ok: false; error: string };

export default function AdminHomePage() {
  const [data, setData] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let canceled = false;
    fetch("/api/tenants", { credentials: "include" })
      .then((r) => r.json())
      .then((j) => {
        if (canceled) return;
        setData(j as MeResponse);
      })
      .catch(() => {
        if (canceled) return;
        setError("Falha ao carregar.");
      });
    return () => {
      canceled = true;
    };
  }, []);

  const content = useMemo(() => {
    if (error) return <div>{error}</div>;
    if (!data) return <div>Carregando...</div>;
    if (!data.ok) return <div>{data.error}</div>;
    if (!data.tenants.length) return <div>Você não tem tenants associados.</div>;

    return (
      <div style={{ display: "grid", gap: 12 }}>
        {data.tenants.map((t) => (
          <Link
            key={t.tenantId}
            href={`/admin/tenants/${t.tenantId}`}
            style={{
              padding: 12,
              border: "1px solid #e5e7eb",
              borderRadius: 8,
              textDecoration: "none",
              color: "inherit",
            }}
          >
            <div style={{ fontWeight: 600 }}>{t.name}</div>
            <div style={{ fontSize: 12, color: "#6b7280" }}>Role: {t.role}</div>
          </Link>
        ))}
      </div>
    );
  }, [data, error]);

  return (
    <div style={{ padding: 24, maxWidth: 900, margin: "0 auto" }}>
      <div style={{ display: "flex", gap: 12, alignItems: "baseline" }}>
        <h1 style={{ margin: 0 }}>Administração</h1>
        <Link href="/docs" style={{ fontSize: 14 }}>
          API Docs
        </Link>
      </div>
      <div style={{ marginTop: 16 }}>{content}</div>
    </div>
  );
}
