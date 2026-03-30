export default function Home() {
  return (
    <main style={{ width: "100%", background: "#fff", color: "#111827" }}>
      <div style={{ padding: 18, borderBottom: "1px solid #e5e7eb", background: "#fff" }}>
        <div
          style={{
            maxWidth: 1100,
            margin: "0 auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div
              aria-hidden
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                background: "linear-gradient(135deg, #111827 0%, #4f46e5 100%)",
              }}
            />
            <div style={{ fontWeight: 900, letterSpacing: -0.3 }}>BarberSaaS</div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <a href="#recursos" style={{ fontWeight: 700, color: "#111827" }}>
              Recursos
            </a>
            <a href="#precos" style={{ fontWeight: 700, color: "#111827" }}>
              Preços
            </a>
            <a href="#faq" style={{ fontWeight: 700, color: "#111827" }}>
              FAQ
            </a>
            <a href="/login" style={{ fontWeight: 800, color: "#111827" }}>
              Entrar
            </a>
            <a
              href="#contato"
              style={{
                fontWeight: 900,
                padding: "10px 12px",
                borderRadius: 12,
                border: "1px solid #111827",
                background: "#111827",
                color: "#fff",
                whiteSpace: "nowrap",
              }}
            >
              Quero uma demo
            </a>
          </div>
        </div>
      </div>

      <div
        style={{
          backgroundColor: "#fff",
          background:
            "radial-gradient(1200px 600px at 10% 0%, rgba(79,70,229,0.18) 0%, rgba(255,255,255,0) 60%), radial-gradient(1200px 600px at 90% 0%, rgba(17,24,39,0.12) 0%, rgba(255,255,255,0) 55%)",
        }}
      >
        <div style={{ padding: "56px 18px 32px" }}>
          <div
            style={{
              maxWidth: 1100,
              margin: "0 auto",
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
              gap: 22,
              alignItems: "center",
            }}
          >
            <div>
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "6px 10px",
                  borderRadius: 999,
                  border: "1px solid #e5e7eb",
                  background: "#fff",
                  fontSize: 12,
                  fontWeight: 800,
                  color: "#111827",
                }}
              >
                PWA para celular • Caixa • Agenda • Estoque
              </div>

              <h1
                style={{
                  marginTop: 14,
                  fontSize: 44,
                  lineHeight: 1.05,
                  letterSpacing: -1.2,
                  fontWeight: 950,
                  color: "#111827",
                }}
              >
                Venda mais e organize sua barbearia com um sistema simples
              </h1>

              <div style={{ marginTop: 12, color: "#4b5563", fontSize: 16, lineHeight: 1.5 }}>
                Controle de agenda, vendas no caixa, estoque e relatórios. Funciona no celular como app (PWA) e no
                computador.
              </div>

              <div style={{ marginTop: 18, display: "flex", gap: 10, flexWrap: "wrap" }}>
                <a
                  href="/login"
                  style={{
                    fontWeight: 900,
                    padding: "12px 14px",
                    borderRadius: 14,
                    border: "1px solid #111827",
                    background: "#111827",
                    color: "#fff",
                  }}
                >
                  Acessar painel
                </a>
                <a
                  href="#precos"
                  style={{
                    fontWeight: 900,
                    padding: "12px 14px",
                    borderRadius: 14,
                    border: "1px solid #e5e7eb",
                    background: "#fff",
                    color: "#111827",
                  }}
                >
                  Ver preços
                </a>
                <a
                  href="/docs"
                  style={{
                    fontWeight: 800,
                    padding: "12px 14px",
                    borderRadius: 14,
                    border: "1px solid #e5e7eb",
                    background: "transparent",
                    color: "#111827",
                  }}
                >
                  API
                </a>
              </div>

              <div style={{ marginTop: 14, display: "flex", gap: 14, flexWrap: "wrap", color: "#6b7280" }}>
                <div style={{ fontSize: 13 }}>
                  <span style={{ fontWeight: 900, color: "#111827" }}>✓</span> Sem instalação
                </div>
                <div style={{ fontSize: 13 }}>
                  <span style={{ fontWeight: 900, color: "#111827" }}>✓</span> Multi-unidade (tenants)
                </div>
                <div style={{ fontSize: 13 }}>
                  <span style={{ fontWeight: 900, color: "#111827" }}>✓</span> Suporte para PIX
                </div>
              </div>
            </div>

            <div
              style={{
                borderRadius: 20,
                border: "1px solid #e5e7eb",
                background: "#fff",
                padding: 16,
                boxShadow: "0 12px 30px rgba(17,24,39,0.10)",
              }}
            >
              <div style={{ fontWeight: 900, color: "#111827" }}>Visão rápida</div>
              <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
                <div style={{ padding: 12, borderRadius: 14, border: "1px solid #e5e7eb" }}>
                  <div style={{ fontSize: 12, color: "#6b7280" }}>Hoje</div>
                  <div style={{ fontSize: 22, fontWeight: 950, marginTop: 2 }}>Agenda</div>
                </div>
                <div style={{ padding: 12, borderRadius: 14, border: "1px solid #e5e7eb" }}>
                  <div style={{ fontSize: 12, color: "#6b7280" }}>Vendas</div>
                  <div style={{ fontSize: 22, fontWeight: 950, marginTop: 2 }}>Caixa</div>
                </div>
                <div style={{ padding: 12, borderRadius: 14, border: "1px solid #e5e7eb" }}>
                  <div style={{ fontSize: 12, color: "#6b7280" }}>Alertas</div>
                  <div style={{ fontSize: 22, fontWeight: 950, marginTop: 2 }}>Estoque</div>
                </div>
                <div style={{ padding: 12, borderRadius: 14, border: "1px solid #e5e7eb" }}>
                  <div style={{ fontSize: 12, color: "#6b7280" }}>Gestão</div>
                  <div style={{ fontSize: 22, fontWeight: 950, marginTop: 2 }}>Relatórios</div>
                </div>
              </div>
              <div style={{ marginTop: 12, color: "#6b7280", fontSize: 13, lineHeight: 1.45 }}>
                Um painel completo para acompanhar o dia a dia da barbearia.
              </div>
            </div>
          </div>
        </div>
      </div>

      <section id="recursos" style={{ padding: "40px 18px" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          <div style={{ display: "grid", gap: 10 }}>
            <h2 style={{ fontSize: 28, letterSpacing: -0.6, fontWeight: 950, color: "#111827" }}>
              Recursos feitos para operação de barbearia
            </h2>
            <div style={{ color: "#6b7280", lineHeight: 1.55 }}>
              Tudo o que você precisa para organizar atendimento, vender produtos e controlar o financeiro.
            </div>
          </div>

          <div
            style={{
              marginTop: 18,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: 12,
            }}
          >
            {[
              { title: "Agenda", desc: "Gerencie compromissos e visão do dia." },
              { title: "Caixa", desc: "Registre vendas com método de pagamento e histórico." },
              { title: "Estoque", desc: "Alertas de mínimo, movimentações e baixa automática por venda." },
              { title: "Clientes", desc: "Cadastro e histórico de atendimentos e compras." },
              { title: "Relatórios", desc: "Acompanhe receita, despesas e evolução por período." },
              { title: "PWA", desc: "Funciona como app no celular, ideal para o balcão." },
            ].map((x) => (
              <div
                key={x.title}
                style={{
                  border: "1px solid #e5e7eb",
                  borderRadius: 18,
                  padding: 14,
                  background: "#fff",
                }}
              >
                <div style={{ fontWeight: 950, color: "#111827" }}>{x.title}</div>
                <div style={{ marginTop: 6, color: "#6b7280", lineHeight: 1.5 }}>{x.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="precos" style={{ padding: "40px 18px", background: "#0b1220" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", color: "#fff" }}>
          <div style={{ display: "grid", gap: 10 }}>
            <h2 style={{ fontSize: 28, letterSpacing: -0.6, fontWeight: 950 }}>Planos</h2>
            <div style={{ color: "rgba(255,255,255,0.72)", lineHeight: 1.55 }}>
              Escolha o plano ideal para o tamanho da sua operação. Fale com a gente para ajustar limites e módulos.
            </div>
          </div>

          <div
            style={{
              marginTop: 18,
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 12,
            }}
          >
            {[
              {
                name: "Start",
                price: "R$ 49/mês",
                bullets: ["Agenda e clientes", "Caixa e vendas", "Estoque básico", "Suporte padrão"],
              },
              {
                name: "Pro",
                price: "R$ 99/mês",
                bullets: ["Tudo do Start", "Relatórios financeiros", "Alertas avançados de estoque", "Suporte prioritário"],
                highlight: true,
              },
              {
                name: "Multi",
                price: "Sob consulta",
                bullets: ["Multi-unidade", "Usuários e permissões", "Integrações", "Onboarding assistido"],
              },
            ].map((p) => (
              <div
                key={p.name}
                style={{
                  borderRadius: 18,
                  padding: 16,
                  border: p.highlight ? "1px solid rgba(99,102,241,0.9)" : "1px solid rgba(255,255,255,0.16)",
                  background: p.highlight
                    ? "linear-gradient(180deg, rgba(99,102,241,0.25) 0%, rgba(17,24,39,0.2) 100%)"
                    : "rgba(255,255,255,0.06)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "center" }}>
                  <div style={{ fontWeight: 950, fontSize: 16 }}>{p.name}</div>
                  {p.highlight ? (
                    <div
                      style={{
                        fontSize: 12,
                        fontWeight: 900,
                        padding: "4px 8px",
                        borderRadius: 999,
                        background: "rgba(99,102,241,0.25)",
                        border: "1px solid rgba(99,102,241,0.6)",
                      }}
                    >
                      Mais escolhido
                    </div>
                  ) : null}
                </div>
                <div style={{ marginTop: 10, fontWeight: 950, fontSize: 24 }}>{p.price}</div>
                <div style={{ marginTop: 10, display: "grid", gap: 8, color: "rgba(255,255,255,0.82)" }}>
                  {p.bullets.map((b) => (
                    <div key={b} style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                      <div style={{ fontWeight: 950 }}>✓</div>
                      <div style={{ lineHeight: 1.4 }}>{b}</div>
                    </div>
                  ))}
                </div>
                <a
                  href="#contato"
                  style={{
                    display: "inline-block",
                    marginTop: 14,
                    fontWeight: 950,
                    padding: "10px 12px",
                    borderRadius: 12,
                    border: "1px solid #fff",
                    background: "transparent",
                    color: "#fff",
                  }}
                >
                  Falar com vendas
                </a>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" style={{ padding: "40px 18px" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          <h2 style={{ fontSize: 28, letterSpacing: -0.6, fontWeight: 950, color: "#111827" }}>FAQ</h2>
          <div style={{ marginTop: 14, display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
            {[
              {
                q: "Funciona no celular?",
                a: "Sim. Você pode instalar como app (PWA) e usar no balcão.",
              },
              {
                q: "Tem controle de caixa e vendas?",
                a: "Sim. Registra vendas por forma de pagamento e mantém histórico.",
              },
              {
                q: "O estoque baixa automaticamente?",
                a: "Sim. Ao finalizar uma venda, o sistema dá baixa e registra movimentação.",
              },
              {
                q: "Consigo usar em mais de uma unidade?",
                a: "Sim. O sistema é multi-tenant e permite separar unidades/negócios.",
              },
            ].map((x) => (
              <div key={x.q} style={{ border: "1px solid #e5e7eb", borderRadius: 18, padding: 14, background: "#fff" }}>
                <div style={{ fontWeight: 950, color: "#111827" }}>{x.q}</div>
                <div style={{ marginTop: 6, color: "#6b7280", lineHeight: 1.5 }}>{x.a}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="contato" style={{ padding: "40px 18px", background: "#111827" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto", color: "#fff" }}>
          <div style={{ display: "grid", gap: 10 }}>
            <h2 style={{ fontSize: 28, letterSpacing: -0.6, fontWeight: 950 }}>Pronto para começar?</h2>
            <div style={{ color: "rgba(255,255,255,0.8)", lineHeight: 1.55 }}>
              Peça uma demonstração e configure o sistema para sua barbearia.
            </div>
          </div>

          <div style={{ marginTop: 16, display: "flex", gap: 10, flexWrap: "wrap" }}>
            <a
              href="/login"
              style={{
                fontWeight: 950,
                padding: "12px 14px",
                borderRadius: 14,
                border: "1px solid #fff",
                background: "#fff",
                color: "#111827",
              }}
            >
              Entrar / testar
            </a>
            <a
              href="mailto:contato@barbersaas.com?subject=Quero%20uma%20demo%20do%20BarberSaaS"
              style={{
                fontWeight: 950,
                padding: "12px 14px",
                borderRadius: 14,
                border: "1px solid rgba(255,255,255,0.22)",
                background: "transparent",
                color: "#fff",
              }}
            >
              contato@barbersaas.com
            </a>
            <a
              href="https://wa.me/5500000000000?text=Quero%20uma%20demo%20do%20BarberSaaS"
              style={{
                fontWeight: 950,
                padding: "12px 14px",
                borderRadius: 14,
                border: "1px solid rgba(255,255,255,0.22)",
                background: "transparent",
                color: "#fff",
              }}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
          </div>

          <div style={{ marginTop: 18, color: "rgba(255,255,255,0.55)", fontSize: 12 }}>
            © {new Date().getFullYear()} BarberSaaS
          </div>
        </div>
      </section>
    </main>
  );
}
