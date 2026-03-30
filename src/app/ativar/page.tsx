"use client";

import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

type ActivateResponse = { ok: true } | { error: string };

function AtivarClient() {
  const router = useRouter();
  const sp = useSearchParams();
  const token = sp.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const canSubmit = useMemo(() => {
    if (busy) return false;
    if (!token.trim()) return false;
    if (password.length < 8) return false;
    if (password !== password2) return false;
    return true;
  }, [busy, password, password2, token]);

  return (
    <div className="app-shell">
      <div className="app-container">
        <div className="grid" style={{ gap: 12 }}>
          <div className="title">Ativar conta</div>

          {error ? (
            <div className="alert alert-danger" style={{ fontSize: 13 }}>
              {error}
            </div>
          ) : null}

          {done ? (
            <div className="card">
              <div className="grid" style={{ gap: 10 }}>
                <div className="title">Conta ativada</div>
                <div className="text-muted" style={{ fontSize: 13 }}>
                  Sua senha foi definida. Você já pode entrar no sistema.
                </div>
                <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <Link href="/login" className="btn btn-primary">
                    Ir para login
                  </Link>
                </div>
              </div>
            </div>
          ) : (
            <form
              className="card"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!canSubmit) return;
                setBusy(true);
                setError(null);
                try {
                  const r = await fetch("/api/auth/activate", {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ token, password }),
                  });
                  const j = (await r.json().catch(() => null)) as ActivateResponse | null;
                  if (!r.ok) {
                    setError(j && "error" in j ? j.error : "Falha ao ativar conta.");
                    return;
                  }
                  setDone(true);
                } catch {
                  setError("Falha ao ativar conta.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className="grid" style={{ gap: 10 }}>
                <div className="text-muted" style={{ fontSize: 13 }}>
                  Defina sua senha para ativar sua conta.
                </div>

                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Nova senha</div>
                  <input
                    className="input"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    type="password"
                    autoComplete="new-password"
                    placeholder="mínimo 8 caracteres"
                  />
                </div>

                <div className="grid" style={{ gap: 6 }}>
                  <div className="label">Confirmar senha</div>
                  <input
                    className="input"
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    type="password"
                    autoComplete="new-password"
                    placeholder="repita a senha"
                  />
                </div>

                <div className="row" style={{ gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
                  <button type="submit" className={`btn btn-primary${busy ? " btn-disabled" : ""}`} disabled={!canSubmit}>
                    Ativar
                  </button>
                </div>
              </div>
            </form>
          )}

          {!token.trim() ? (
            <div className="card">
              <div className="text-muted" style={{ fontSize: 13 }}>
                Token não encontrado. Use o link do email de boas-vindas.
              </div>
            </div>
          ) : null}

          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              router.replace("/login");
            }}
          >
            Voltar
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AtivarPage() {
  return (
    <Suspense
      fallback={
        <div className="app-shell">
          <div className="app-container">
            <div className="grid" style={{ gap: 12 }}>
              <div className="title">Ativar conta</div>
              <div className="text-muted" style={{ fontSize: 13 }}>
                Carregando...
              </div>
            </div>
          </div>
        </div>
      }
    >
      <AtivarClient />
    </Suspense>
  );
}
