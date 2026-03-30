import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function GET() {
  const spec = {
    openapi: "3.0.3",
    info: {
      title: "BarberSaaS API",
      version: "0.1.0",
    },
    servers: [{ url: "http://localhost:3000" }],
    components: {
      securitySchemes: {
        cookieAuth: {
          type: "apiKey",
          in: "cookie",
          name: "bs_session",
        },
      },
    },
    paths: {
      "/api/health/db": {
        get: {
          summary: "Healthcheck do banco",
          responses: {
            "200": { description: "OK" },
            "500": { description: "Erro ao conectar no banco" },
          },
        },
      },
      "/api/plans": {
        get: {
          summary: "Listar planos",
          responses: {
            "200": { description: "OK" },
          },
        },
      },
      "/api/auth/login": {
        post: {
          summary: "Login (cria sessão em cookie httpOnly)",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    email: { type: "string" },
                    password: { type: "string" },
                  },
                  required: ["email", "password"],
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Credenciais inválidas" },
          },
        },
      },
      "/api/auth/logout": {
        post: {
          summary: "Logout (revoga sessão)",
          security: [{ cookieAuth: [] }],
          responses: {
            "200": { description: "OK" },
          },
        },
      },
      "/api/tenants": {
        get: {
          summary: "Listar barbearias do usuário",
          security: [{ cookieAuth: [] }],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
          },
        },
        post: {
          summary: "Criar barbearia + dono + assinatura",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    tenantName: { type: "string" },
                    tenantSlug: { type: "string" },
                    ownerName: { type: "string" },
                    ownerEmail: { type: "string" },
                    ownerPassword: { type: "string" },
                    planCode: { type: "string", example: "starter" },
                  },
                  required: ["tenantName", "ownerName", "ownerEmail", "ownerPassword"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "409": { description: "Conflito (slug/email já existe)" },
          },
        },
      },
      "/api/tenants/{tenantId}/barbers": {
        get: {
          summary: "Listar barbeiros da barbearia",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "tenantId inválido" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar barbeiro (valida limite do plano)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    email: { type: ["string", "null"] },
                    phone: { type: ["string", "null"] },
                    active: { type: "boolean", default: true },
                  },
                  required: ["name"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "409": { description: "Limite atingido" },
          },
        },
      },
      "/api/tenants/{tenantId}/barbers/{barberId}": {
        patch: {
          summary: "Atualizar barbeiro (inclui ativar/desativar com validação)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    active: { type: "boolean" },
                    name: { type: "string" },
                    email: { type: ["string", "null"] },
                    phone: { type: ["string", "null"] },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Limite atingido" },
          },
        },
      },
      "/api/tenants/{tenantId}/barbers/{barberId}/working-hours": {
        get: {
          summary: "Listar horário de trabalho do barbeiro",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        put: {
          summary: "Substituir horário de trabalho do barbeiro",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    items: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          weekday: { type: "integer", minimum: 0, maximum: 6 },
                          startTime: { type: "string", example: "09:00" },
                          endTime: { type: "string", example: "18:00" },
                        },
                        required: ["weekday", "startTime", "endTime"],
                      },
                    },
                  },
                  required: ["items"],
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/tenants/{tenantId}/barbers/{barberId}/availability": {
        get: {
          summary: "Listar horários disponíveis para agendamento",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
            { name: "date", in: "query", required: true, schema: { type: "string", example: "2026-01-31" } },
            { name: "serviceId", in: "query", required: true, schema: { type: "integer" } },
            { name: "stepMinutes", in: "query", required: false, schema: { type: "integer", default: 15 } },
            { name: "includePast", in: "query", required: false, schema: { type: "boolean", default: false } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/tenants/{tenantId}/barbers/{barberId}/time-off": {
        get: {
          summary: "Listar ausências do barbeiro",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
            { name: "from", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "to", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 50 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        post: {
          summary: "Criar ausência do barbeiro",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    startAt: { type: "string", format: "date-time" },
                    endAt: { type: "string", format: "date-time" },
                    reason: { type: ["string", "null"] },
                  },
                  required: ["startAt", "endAt"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/barbers/{barberId}/time-off/{timeOffId}": {
        delete: {
          summary: "Excluir ausência do barbeiro",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "path", required: true, schema: { type: "integer" } },
            { name: "timeOffId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/tenants/{tenantId}/services": {
        get: {
          summary: "Listar serviços da barbearia",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar serviço",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    durationMinutes: { type: "integer" },
                    priceCents: { type: "integer", default: 0 },
                    active: { type: "boolean", default: true },
                  },
                  required: ["name", "durationMinutes"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/services/{serviceId}": {
        patch: {
          summary: "Atualizar serviço",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "serviceId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    durationMinutes: { type: "integer" },
                    priceCents: { type: "integer" },
                    active: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/tenants/{tenantId}/products": {
        get: {
          summary: "Listar produtos com paginação e busca",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "q", in: "query", required: false, schema: { type: "string" } },
            {
              name: "active",
              in: "query",
              required: false,
              schema: { type: "string", example: "true" },
            },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar produto",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    description: { type: "string", nullable: true },
                    sku: { type: "string", nullable: true },
                    priceCents: { type: "integer", default: 0 },
                    stockQty: { type: "integer", default: 0 },
                    stockMinQty: { type: "integer", nullable: true },
                    active: { type: "boolean", default: true },
                  },
                  required: ["name"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "409": { description: "Conflito (SKU já cadastrado)" },
          },
        },
      },
      "/api/tenants/{tenantId}/products/{productId}": {
        get: {
          summary: "Obter produto",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "productId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        patch: {
          summary: "Atualizar produto",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "productId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    description: { type: "string", nullable: true },
                    sku: { type: "string", nullable: true },
                    priceCents: { type: "integer" },
                    stockQty: { type: "integer" },
                    stockMinQty: { type: "integer", nullable: true },
                    active: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito (SKU já cadastrado)" },
          },
        },
        delete: {
          summary: "Excluir produto",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "productId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/tenants/{tenantId}/orders": {
        get: {
          summary: "Listar pedidos/vendas com paginação",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            {
              name: "status",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["open", "paid", "canceled"] },
            },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar pedido/venda (baixa estoque)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    customerId: { type: "integer", nullable: true },
                    channel: { type: "string", enum: ["in_store", "online"], default: "in_store" },
                    items: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          productId: { type: "integer" },
                          qty: { type: "integer", minimum: 1 },
                        },
                        required: ["productId", "qty"],
                      },
                      minItems: 1,
                    },
                  },
                  required: ["items"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito (estoque insuficiente/produto inativo)" },
          },
        },
      },
      "/api/tenants/{tenantId}/orders/{orderId}": {
        get: {
          summary: "Obter pedido/venda com itens",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "orderId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        patch: {
          summary: "Atualizar status do pedido (pagar/cancelar)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "orderId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", enum: ["paid", "canceled"] },
                  },
                  required: ["status"],
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/orders/{orderId}/payments/pix": {
        post: {
          summary: "Gerar BR Code PIX (copia e cola) para o pedido",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "orderId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/orders/{orderId}/payments/asaas/pix": {
        post: {
          summary: "Gerar PIX via Asaas (QR dinâmico) para o pedido",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "orderId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/sales": {
        get: {
          summary: "Listar vendas pagas",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "start", in: "query", required: false, schema: { type: "string" } },
            { name: "end", in: "query", required: false, schema: { type: "string" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Registrar venda paga (baixa estoque e lança no caixa)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    customerId: { type: "integer", nullable: true },
                    channel: { type: "string", enum: ["in_store", "online"], default: "in_store" },
                    payment: {
                      type: "object",
                      properties: {
                        method: { type: "string", enum: ["cash", "card", "pix", "other"], default: "cash" },
                      },
                    },
                    items: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          productId: { type: "integer" },
                          qty: { type: "integer", minimum: 1 },
                        },
                        required: ["productId", "qty"],
                      },
                      minItems: 1,
                    },
                  },
                  required: ["items"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito (caixa fechado/estoque insuficiente/produto inativo)" },
          },
        },
      },
      "/api/tenants/{tenantId}/payment-settings": {
        get: {
          summary: "Obter configurações de pagamento do tenant (PIX)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        put: {
          summary: "Atualizar configurações de pagamento (PIX/Asaas)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    provider: { type: "string", enum: ["local_pix", "asaas"] },
                    pixKey: { type: "string", nullable: true },
                    merchantName: { type: "string", nullable: true },
                    merchantCity: { type: "string", nullable: true },
                    asaasApiKey: { type: "string", nullable: true },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/admin/overview": {
        get: {
          summary: "Dashboard: métricas do tenant",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "lowStockThreshold", in: "query", required: false, schema: { type: "integer", default: 5 } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/admin/reports/financial": {
        get: {
          summary: "Relatório financeiro (receitas x despesas)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "start", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "end", in: "query", required: false, schema: { type: "string", format: "date-time" } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/admin/stock/overview": {
        get: {
          summary: "Visão geral de estoque (dashboard)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/push/subscriptions": {
        get: {
          summary: "Listar assinaturas de push do usuário atual",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Registrar/atualizar assinatura de push",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    endpoint: { type: "string" },
                    keys: {
                      type: "object",
                      properties: {
                        p256dh: { type: "string" },
                        auth: { type: "string" },
                      },
                      required: ["p256dh", "auth"],
                    },
                    userAgent: { type: "string", nullable: true },
                  },
                  required: ["endpoint", "keys"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        delete: {
          summary: "Desativar uma assinatura de push",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    endpoint: { type: "string" },
                  },
                  required: ["endpoint"],
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/cash-sessions": {
        get: {
          summary: "Listar caixas (abertos/fechados)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "status", in: "query", required: false, schema: { type: "string", enum: ["open", "closed"] } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Abrir caixa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    openingBalanceCents: { type: "integer" },
                    notes: { type: "string", nullable: true },
                  },
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/cash-sessions/current": {
        get: {
          summary: "Obter caixa atual (aberto)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/cash-sessions/{sessionId}": {
        get: {
          summary: "Obter caixa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "sessionId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        patch: {
          summary: "Fechar caixa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "sessionId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", enum: ["closed"] },
                    closingBalanceCents: { type: "integer", nullable: true },
                    notes: { type: "string", nullable: true },
                  },
                  required: ["status"],
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/cash-sessions/{sessionId}/movements": {
        get: {
          summary: "Listar lançamentos do caixa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "sessionId", in: "path", required: true, schema: { type: "integer" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 50 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        post: {
          summary: "Criar lançamento no caixa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "sessionId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    direction: { type: "string", enum: ["in", "out"] },
                    method: { type: "string", enum: ["cash", "pix", "card", "other"] },
                    description: { type: "string" },
                    amountCents: { type: "integer" },
                    occurredAt: { type: "string", format: "date-time" },
                  },
                  required: ["direction", "description", "amountCents"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/stock-movements": {
        get: {
          summary: "Listar movimentações de estoque",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "productId", in: "query", required: false, schema: { type: "integer" } },
            { name: "start", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "end", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 50 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar movimentação de estoque",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    productId: { type: "integer" },
                    action: { type: "string", enum: ["in", "out", "set"] },
                    qty: { type: "integer" },
                    stockQty: { type: "integer" },
                    reason: {
                      type: "string",
                      nullable: true,
                      enum: ["purchase", "loss", "correction", "return", "sale", "other"],
                    },
                    description: { type: "string", nullable: true },
                    occurredAt: { type: "string", format: "date-time" },
                  },
                  required: ["productId", "action"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/stock-movements/{movementId}": {
        get: {
          summary: "Obter movimentação de estoque",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "movementId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        delete: {
          summary: "Remover movimentação de estoque (reverte o estoque)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "movementId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/stock-alerts": {
        get: {
          summary: "Listar alertas de estoque (abaixo do mínimo)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "q", in: "query", required: false, schema: { type: "string" } },
            {
              name: "active",
              in: "query",
              required: false,
              schema: { type: "string", example: "true" },
            },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 50 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
      },
      "/api/tenants/{tenantId}/expense-categories": {
        get: {
          summary: "Listar categorias de despesas",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar categoria de despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { name: { type: "string" } },
                  required: ["name"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/expense-categories/{categoryId}": {
        patch: {
          summary: "Editar categoria de despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "categoryId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { name: { type: "string" } },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
        delete: {
          summary: "Remover categoria de despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "categoryId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/tenants/{tenantId}/expenses": {
        get: {
          summary: "Listar despesas",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "q", in: "query", required: false, schema: { type: "string" } },
            { name: "categoryId", in: "query", required: false, schema: { type: "integer" } },
            { name: "start", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "end", in: "query", required: false, schema: { type: "string", format: "date-time" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    categoryId: { type: "integer", nullable: true },
                    description: { type: "string" },
                    amountCents: { type: "integer" },
                    occurredAt: { type: "string", format: "date-time" },
                  },
                  required: ["description", "amountCents"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/expenses/{expenseId}": {
        get: {
          summary: "Obter despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "expenseId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        patch: {
          summary: "Editar despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "expenseId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    categoryId: { type: "integer", nullable: true },
                    description: { type: "string" },
                    amountCents: { type: "integer" },
                    occurredAt: { type: "string", format: "date-time" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
        delete: {
          summary: "Remover despesa",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "expenseId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
      },
      "/api/webhooks/asaas": {
        post: {
          summary: "Webhook Asaas (atualiza pedido como pago)",
          responses: {
            "200": { description: "OK" },
            "401": { description: "Token inválido" },
          },
        },
      },
      "/api/tenants/{tenantId}/customers": {
        get: {
          summary: "Listar clientes com paginação e busca",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "q", in: "query", required: false, schema: { type: "string" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar cliente",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    phone: { type: "string", nullable: true },
                    email: { type: "string", nullable: true },
                  },
                  required: ["name"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "409": { description: "Conflito (telefone já cadastrado)" },
          },
        },
      },
      "/api/tenants/{tenantId}/customers/{customerId}": {
        get: {
          summary: "Obter cliente",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "customerId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
          },
        },
        patch: {
          summary: "Atualizar cliente",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "customerId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    name: { type: "string" },
                    phone: { type: "string", nullable: true },
                    email: { type: "string", nullable: true },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito (telefone já cadastrado)" },
          },
        },
        delete: {
          summary: "Excluir cliente",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "customerId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito (cliente possui agendamentos)" },
          },
        },
      },
      "/api/tenants/{tenantId}/users": {
        get: {
          summary: "Listar membros da barbearia",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Adicionar membro (cria usuário se necessário)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    email: { type: "string" },
                    name: { type: "string" },
                    password: { type: "string" },
                    role: { type: "string", enum: ["owner", "manager", "reception"], default: "reception" },
                  },
                  required: ["email"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/users/{userId}": {
        patch: {
          summary: "Alterar role do membro",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "userId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    role: { type: "string", enum: ["owner", "manager", "reception"] },
                  },
                  required: ["role"],
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
        delete: {
          summary: "Remover membro da barbearia",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "userId", in: "path", required: true, schema: { type: "integer" } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito" },
          },
        },
      },
      "/api/tenants/{tenantId}/appointments": {
        get: {
          summary: "Listar agendamentos com filtros e paginação",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "barberId", in: "query", required: false, schema: { type: "integer" } },
            {
              name: "from",
              in: "query",
              required: false,
              schema: { type: "string", example: "2026-01-31T00:00:00" },
            },
            {
              name: "to",
              in: "query",
              required: false,
              schema: { type: "string", example: "2026-02-07T00:00:00" },
            },
            { name: "date", in: "query", required: false, schema: { type: "string", example: "2026-01-31" } },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 20 } },
            { name: "offset", in: "query", required: false, schema: { type: "integer", default: 0 } },
          ],
          responses: {
            "200": { description: "OK" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
          },
        },
        post: {
          summary: "Criar agendamento (com verificação de conflitos e horários)",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    barberId: { type: "integer" },
                    serviceId: { type: "integer" },
                    customerId: { type: "integer" },
                    startAt: { type: "string", format: "date-time" },
                    endAt: { type: "string", format: "date-time", nullable: true },
                    notes: { type: "string", nullable: true },
                  },
                  required: ["barberId", "serviceId", "customerId", "startAt"],
                },
              },
            },
          },
          responses: {
            "201": { description: "Criado" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito/fora do horário/indisponível" },
          },
        },
      },
      "/api/tenants/{tenantId}/appointments/{appointmentId}": {
        patch: {
          summary: "Atualizar agendamento (horário, status, notas) com validações",
          security: [{ cookieAuth: [] }],
          parameters: [
            { name: "tenantId", in: "path", required: true, schema: { type: "integer" } },
            { name: "appointmentId", in: "path", required: true, schema: { type: "integer" } },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    startAt: { type: "string", format: "date-time" },
                    endAt: { type: "string", format: "date-time" },
                    status: {
                      type: "string",
                      enum: ["scheduled", "confirmed", "completed", "canceled", "no_show"],
                    },
                    notes: { type: "string", nullable: true },
                    cancelReason: { type: "string", nullable: true },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "OK" },
            "400": { description: "Dados inválidos" },
            "401": { description: "Não autenticado" },
            "403": { description: "Sem permissão" },
            "404": { description: "Não encontrado" },
            "409": { description: "Conflito/fora do horário/indisponível" },
          },
        },
      },
    },
  } as const;

  return NextResponse.json(spec);
}
