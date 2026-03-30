"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type LoginResponse =
  | {
      ok: true;
      user: { id: number; email: string; name: string };
      tenants: Array<{ tenantId: number; role: string; name: string }>;
    }
  | { ok: false; error: string };

type CreateTenantResponse =
  | {
      ok: true;
      tenant: { tenantId: number; userId: number; slug: string; planCode: string };
    }
  | { ok: false; error: string };

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tenantName, setTenantName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    !loading &&
    (mode === "login"
      ? email.trim().length > 0 && password.length > 0
      : tenantName.trim().length > 1 &&
        ownerName.trim().length > 1 &&
        signupEmail.trim().length > 0 &&
        signupPassword.length >= 8);

  const content = useMemo(() => {
    const topTabs = (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          borderRadius: 16,
          padding: 4,
          border: "1px solid rgba(148,163,184,0.18)",
          background: "rgba(2,6,23,0.25)",
        }}
      >
        <button
          type="button"
          onClick={() => {
            setMode("login");
            setError(null);
          }}
          style={{
            height: 40,
            borderRadius: 12,
            border: "1px solid transparent",
            background: mode === "login" ? "rgba(255,255,255,0.10)" : "transparent",
            color: mode === "login" ? "#fff" : "rgba(255,255,255,0.70)",
            fontWeight: 950,
          }}
        >
          Entrar
        </button>
        <button
          type="button"
          onClick={() => {
            setMode("signup");
            setError(null);
          }}
          style={{
            height: 40,
            borderRadius: 12,
            border: "1px solid transparent",
            background: mode === "signup" ? "rgba(255,255,255,0.10)" : "transparent",
            color: mode === "signup" ? "#fff" : "rgba(255,255,255,0.70)",
            fontWeight: 950,
          }}
        >
          Criar conta
        </button>
      </div>
    );

    if (mode === "login") {
      return (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!canSubmit) return;
            setLoading(true);
            setError(null);
            try {
              const res = await fetch("/api/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ email, password }),
              });
              const data = (await res.json().catch(() => null)) as LoginResponse | null;
              if (!data || !("ok" in data)) {
                setError("Falha ao fazer login.");
                return;
              }
              if (!data.ok) {
                setError(data.error || "Credenciais inválidas.");
                return;
              }
              router.replace("/app");
            } catch {
              setError("Falha ao fazer login.");
            } finally {
              setLoading(false);
            }
          }}
          style={{ display: "grid", gap: 12 }}
        >
          {topTabs}

          <div style={{ display: "grid", gap: 7 }}>
            <label style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
              Email
            </label>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              inputMode="email"
              autoComplete="email"
              placeholder="seu@email.com"
              style={{
                height: 48,
                padding: "0 14px",
                borderRadius: 14,
                border: "1px solid rgba(148,163,184,0.22)",
                background: "rgba(2,6,23,0.35)",
                color: "#fff",
                fontSize: 16,
                outline: "none",
              }}
            />
          </div>

          <div style={{ display: "grid", gap: 7 }}>
            <label style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
              Senha
            </label>
            <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <input
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="••••••••"
                style={{
                  height: 48,
                  padding: "0 14px",
                  borderRadius: 14,
                  border: "1px solid rgba(148,163,184,0.22)",
                  background: "rgba(2,6,23,0.35)",
                  color: "#fff",
                  fontSize: 16,
                  outline: "none",
                  flex: 1,
                  minWidth: 0,
                }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                style={{
                  height: 48,
                  padding: "0 12px",
                  borderRadius: 14,
                  border: "1px solid rgba(148,163,184,0.22)",
                  background: "rgba(2,6,23,0.35)",
                  color: "rgba(255,255,255,0.82)",
                  fontWeight: 900,
                  whiteSpace: "nowrap",
                }}
              >
                {showPassword ? "Ocultar" : "Mostrar"}
              </button>
            </div>
          </div>

          {error ? (
            <div
              style={{
                padding: 10,
                borderRadius: 14,
                background: "rgba(239,68,68,0.14)",
                border: "1px solid rgba(239,68,68,0.25)",
                color: "rgba(254,226,226,0.95)",
                fontSize: 14,
              }}
            >
              {error}
            </div>
          ) : null}
          <button
            type="submit"
            disabled={!canSubmit}
            style={{
              height: 50,
              borderRadius: 16,
              border: "1px solid rgba(99,102,241,0.55)",
              background:
                "linear-gradient(135deg, rgba(99,102,241,0.95) 0%, rgba(17,24,39,0.95) 55%, rgba(2,6,23,0.95) 100%)",
              color: "#fff",
              fontSize: 16,
              fontWeight: 900,
              opacity: canSubmit ? 1 : 0.55,
            }}
          >
            {loading ? "Entrando..." : "Entrar"}
          </button>
          <div style={{ textAlign: "center", marginTop: 2, color: "rgba(255,255,255,0.55)", fontSize: 12 }}>
            Ao entrar, você acessa sua barbearia no app.
          </div>
        </form>
      );
    }

    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!canSubmit) return;
          setLoading(true);
          setError(null);
          try {
            const res = await fetch("/api/tenants", {
              method: "POST",
              headers: { "content-type": "application/json" },
              credentials: "include",
              body: JSON.stringify({
                tenantName,
                ownerName,
                ownerEmail: signupEmail,
                ownerPassword: signupPassword,
                planCode: "starter",
              }),
            });
            const data = (await res.json().catch(() => null)) as CreateTenantResponse | null;
            if (!data || !("ok" in data)) {
              setError("Falha ao criar conta.");
              return;
            }
            if (!data.ok) {
              setError(data.error || "Não foi possível criar a conta.");
              return;
            }
            const tenantId = Number(data.tenant.tenantId);
            if (Number.isFinite(tenantId)) {
              localStorage.setItem("barbersaas:lastTenantId", String(tenantId));
              router.replace(`/t/${tenantId}`);
              return;
            }
            router.replace("/app");
          } catch {
            setError("Falha ao criar conta.");
          } finally {
            setLoading(false);
          }
        }}
        style={{ display: "grid", gap: 12 }}
      >
        {topTabs}

        <div style={{ display: "grid", gap: 7 }}>
          <label style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
            Nome da barbearia
          </label>
          <input
            value={tenantName}
            onChange={(e) => setTenantName(e.target.value)}
            autoComplete="organization"
            placeholder="Ex.: Barber do João"
            style={{
              height: 48,
              padding: "0 14px",
              borderRadius: 14,
              border: "1px solid rgba(148,163,184,0.22)",
              background: "rgba(2,6,23,0.35)",
              color: "#fff",
              fontSize: 16,
              outline: "none",
            }}
          />
        </div>

        <div style={{ display: "grid", gap: 7 }}>
          <label style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
            Seu nome
          </label>
          <input
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
            autoComplete="name"
            placeholder="Ex.: João"
            style={{
              height: 48,
              padding: "0 14px",
              borderRadius: 14,
              border: "1px solid rgba(148,163,184,0.22)",
              background: "rgba(2,6,23,0.35)",
              color: "#fff",
              fontSize: 16,
              outline: "none",
            }}
          />
        </div>

        <div style={{ display: "grid", gap: 7 }}>
          <label style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
            Email
          </label>
          <input
            value={signupEmail}
            onChange={(e) => setSignupEmail(e.target.value)}
            inputMode="email"
            autoComplete="email"
            placeholder="seu@email.com"
            style={{
              height: 48,
              padding: "0 14px",
              borderRadius: 14,
              border: "1px solid rgba(148,163,184,0.22)",
              background: "rgba(2,6,23,0.35)",
              color: "#fff",
              fontSize: 16,
              outline: "none",
            }}
          />
        </div>

        <div style={{ display: "grid", gap: 7 }}>
          <label style={{ fontSize: 12, color: "rgba(255,255,255,0.72)", fontWeight: 800 }}>
            Senha (mínimo 8)
          </label>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <input
              value={signupPassword}
              onChange={(e) => setSignupPassword(e.target.value)}
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="••••••••"
              style={{
                height: 48,
                padding: "0 14px",
                borderRadius: 14,
                border: "1px solid rgba(148,163,184,0.22)",
                background: "rgba(2,6,23,0.35)",
                color: "#fff",
                fontSize: 16,
                outline: "none",
                flex: 1,
                minWidth: 0,
              }}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              style={{
                height: 48,
                padding: "0 12px",
                borderRadius: 14,
                border: "1px solid rgba(148,163,184,0.22)",
                background: "rgba(2,6,23,0.35)",
                color: "rgba(255,255,255,0.82)",
                fontWeight: 900,
                whiteSpace: "nowrap",
              }}
            >
              {showPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </div>

        {error ? (
          <div
            style={{
              padding: 10,
              borderRadius: 14,
              background: "rgba(239,68,68,0.14)",
              border: "1px solid rgba(239,68,68,0.25)",
              color: "rgba(254,226,226,0.95)",
              fontSize: 14,
            }}
          >
            {error}
          </div>
        ) : null}
        <button
          type="submit"
          disabled={!canSubmit}
          style={{
            height: 50,
            borderRadius: 16,
            border: "1px solid rgba(16,185,129,0.40)",
            background:
              "linear-gradient(135deg, rgba(16,185,129,0.90) 0%, rgba(99,102,241,0.75) 55%, rgba(2,6,23,0.95) 100%)",
            color: "#fff",
            fontSize: 16,
            fontWeight: 900,
            opacity: canSubmit ? 1 : 0.55,
          }}
        >
          {loading ? "Criando..." : "Criar conta"}
        </button>
        <div style={{ textAlign: "center", marginTop: 2, color: "rgba(255,255,255,0.55)", fontSize: 12 }}>
          Você já entra logado e vai direto para sua barbearia.
        </div>
      </form>
    );
  }, [
    canSubmit,
    email,
    error,
    loading,
    mode,
    ownerName,
    password,
    router,
    showPassword,
    signupEmail,
    signupPassword,
    tenantName,
  ]);

  return (
    <div style={{ minHeight: "100dvh", background: "#050814" }}>
      <div
        style={{
          minHeight: "100dvh",
          paddingLeft: 18,
          paddingRight: 18,
          paddingTop: "calc(18px + env(safe-area-inset-top))",
          paddingBottom: "calc(18px + env(safe-area-inset-bottom))",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background:
            "radial-gradient(900px 500px at 20% 10%, rgba(99,102,241,0.30) 0%, rgba(5,8,20,0) 60%), radial-gradient(900px 500px at 80% 20%, rgba(16,185,129,0.10) 0%, rgba(5,8,20,0) 60%), linear-gradient(180deg, rgba(5,8,20,1) 0%, rgba(0,0,0,1) 100%)",
        }}
      >
        <div style={{ width: "100%", maxWidth: 420 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, justifyContent: "center" }}>
            <div
              aria-hidden
              style={{
                width: 46,
                height: 46,
                borderRadius: 16,
                background: "linear-gradient(135deg, rgba(99,102,241,0.95) 0%, rgba(17,24,39,1) 100%)",
                boxShadow: "0 18px 40px rgba(99,102,241,0.25)",
              }}
            />
          </div>

          <div style={{ textAlign: "center", marginTop: 14 }}>
            <div style={{ fontSize: 24, letterSpacing: -0.6, fontWeight: 950, color: "#fff" }}>BarberSaaS</div>
            <div style={{ marginTop: 6, color: "rgba(255,255,255,0.70)", fontSize: 14, lineHeight: 1.4 }}>
              {mode === "login" ? "Entre para acessar sua barbearia." : "Crie sua barbearia e comece a usar."}
            </div>
          </div>

          <div
            style={{
              marginTop: 18,
              borderRadius: 22,
              padding: 16,
              border: "1px solid rgba(148,163,184,0.18)",
              background: "rgba(15,23,42,0.55)",
              boxShadow: "0 22px 70px rgba(0,0,0,0.45)",
              backdropFilter: "blur(10px)",
            }}
          >
            {content}
          </div>

          <div style={{ marginTop: 14, textAlign: "center", color: "rgba(255,255,255,0.45)", fontSize: 12 }}>
            Dica: no celular, adicione à tela inicial para usar como app.
          </div>
        </div>
      </div>
    </div>
  );
}
