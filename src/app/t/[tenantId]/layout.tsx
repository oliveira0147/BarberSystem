"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";

function TabLink({
  href,
  label,
  isActive,
}: {
  href: string;
  label: string;
  isActive: boolean;
}) {
  return (
    <Link href={href} className={`tablink${isActive ? " tablink-active" : ""}`}>
      {label}
    </Link>
  );
}

export default function TenantLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams<{ tenantId: string }>();
  const tenantKey = params?.tenantId ?? "";
  const base = `/t/${tenantKey}`;
  const [role, setRole] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    let canceled = false;
    fetch("/api/tenants", { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) return null;
        const j = (await r.json().catch(() => null)) as
          | { ok: true; tenants: Array<{ tenantId: number; role: string; slug: string }> }
          | null;
        return j;
      })
      .then((j) => {
        if (canceled) return;
        const id = Number(tenantKey);
        const found = Number.isFinite(id)
          ? j?.tenants.find((t) => t.tenantId === id)
          : j?.tenants.find((t) => t.slug === tenantKey);
        setRole(found?.role ?? null);

        if (Number.isFinite(id) && found?.slug && pathname.startsWith(`/t/${tenantKey}`)) {
          const rest = pathname.slice(`/t/${tenantKey}`.length);
          router.replace(`/t/${found.slug}${rest}`);
        }
      })
      .catch(() => {});
    return () => {
      canceled = true;
    };
  }, [pathname, router, tenantKey]);

  return (
    <div className="app-shell">
      <div className="app-container">{children}</div>
      <div className="tabbar">
        <div className="tablinks" style={{ alignItems: "center" }}>
          <TabLink href={base} label="Início" isActive={pathname === base} />
          <TabLink
            href={`${base}/agenda`}
            label="Agenda"
            isActive={pathname.startsWith(`${base}/agenda`)}
          />
          <TabLink
            href={`${base}/servicos`}
            label="Serviços"
            isActive={pathname.startsWith(`${base}/servicos`)}
          />
          {role !== "barber" ? (
            <TabLink
              href={`${base}/caixa`}
              label="Caixa"
              isActive={pathname.startsWith(`${base}/caixa`)}
            />
          ) : null}
          <button
            type="button"
            className="btn btn-secondary btn-small hamburger-btn"
            aria-label="Menu"
            onClick={() => setMenuOpen(true)}
            style={{ marginLeft: 8 }}
          >
            ☰
          </button>
        </div>
      </div>
      {menuOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="drawer-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMenuOpen(false);
          }}
        >
          <div className="card drawer-panel">
            <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <div className="title">Menus</div>
                <button type="button" className="btn btn-secondary btn-small" onClick={() => setMenuOpen(false)}>
                  Fechar
                </button>
              </div>
              <div className="grid" style={{ gap: 8, marginTop: 12 }}>
                <Link href={`${base}/perfil`} className="tablink tablink-active" onClick={() => setMenuOpen(false)}>
                  Perfil
                </Link>
                {role !== "barber" ? (
                  <Link href={`${base}/barbeiros`} className="tablink tablink-active" onClick={() => setMenuOpen(false)}>
                    Barbeiros
                  </Link>
                ) : null}
                {role !== "barber" ? (
                  <Link href={`${base}/estoque`} className="tablink tablink-active" onClick={() => setMenuOpen(false)}>
                    Estoque
                  </Link>
                ) : null}
                {role !== "barber" ? (
                  <Link href={`${base}/despesas`} className="tablink tablink-active" onClick={() => setMenuOpen(false)}>
                    Despesas
                  </Link>
                ) : null}
                {role !== "barber" ? (
                  <Link
                    href={`${base}/faturamento`}
                    className="tablink tablink-active"
                    onClick={() => setMenuOpen(false)}
                  >
                    Faturamento
                  </Link>
                ) : null}
              </div>
              <div style={{ flex: 1 }} />
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={async () => {
                  await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
                  setMenuOpen(false);
                  router.replace("/login");
                }}
              >
                Sair
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
