# Arquitetura — BarbaFlow

## 1. Visão geral

BarbaFlow é um SaaS multi-tenant para barbearias com duas superfícies autenticadas e uma pública:

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ frontend (React 18 + TS + Vite)                                         │
│  /              landing + login           /privacidade                  │
│  /b/:slug       agendamento público       /meus-agendamentos           │
│  /app/*         painel da barbearia       /plataforma/* (superadmin)    │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ HTTPS JSON /api + X-Tenant-Id (tenant) + Bearer access
┌───────────────────────────────▼─────────────────────────────────────────┐
│ backend (FastAPI 0.115)                                                 │
│  middlewares: request_id, logs JSON, rate limit, security headers, CORS │
│  routers: auth, platform, barber, barber_catalog, appointments,        │
│           finance, barber_notifications, public, webhooks, health      │
│  services: booking, billing, notifications, audit, barber_helpers      │
│  core: config, security, rate_limit, timeutils, logging                │
└───────────────┬────────────────────────────────────┬────────────────────┘
                │ SQLAlchemy 2                       │ HTTP (httpx / smtplib)
        ┌───────▼─────────┐                  ┌───────▼──────────────────┐
        │ PostgreSQL (prod)│                  │ Stripe, SMTP, WhatsApp  │
        │ SQLite (dev/test)│                  │ Cloud API, Sentry (opc.) │
        └─────────────────┘                  └──────────────────────────┘
```

- Backend serve apenas `/api/*`, `/health`, `/health/ready` e, opcionalmente, o SPA compilado (`FRONTEND_DIST`, padrão `../frontend/dist`) com fallback de rotas do React Router. Em Docker, o Nginx serve o SPA e faz proxy de `/api`, `/health`, `/health/ready` para o backend.
- Contratos de API são tipados com Pydantic v2; dinheiro é sempre inteiro em centavos; datas são armazenadas em UTC naive e serializadas com sufixo `Z`.

## 2. Estrutura de pastas

```text
backend/
  app/
    main.py                  # create_app, middlewares, routers, SPA fallback
    cli.py                   # init-db, seed-plans, create-superadmin, reset-password,
                             # import-legacy, seed-demo, send-reminders, process-notifications
    core/                    # config, security, rate_limit, timeutils, logging
    db/                      # base (declarative), models (24 tabelas), session/engine/guards
    schemas/                 # common, auth, platform, barber, public
    services/                # booking, billing, notifications, audit, barber_helpers
    api/
      deps.py                # get_current_user, require_tenant, roles, superadmin
      routes/                # auth, platform, barber, barber_catalog, appointments,
                             # finance, barber_notifications, public, webhooks, health
  migrations/                # Alembic (env.py + versions/66bd6eb26592_initial_schema.py)
  tests/                     # 49 testes (unit, integração, segurança, isolamento)
  requirements.txt / requirements-dev.txt / pyproject.toml / alembic.ini
  Dockerfile

frontend/
  src/
    styles/index.css         # tokens e componentes do design system
    lib/                     # types, api (fetch), format, tenant
    context/                 # AuthContext, ToastContext
    components/              # ui (Button, Field, Modal, stat etc.), Shell, StatusBadge
    pages/
      Booking.tsx            # wizard público em 7 etapas (/b/:slug)
      Manage.tsx             # gerenciar/consultar/cancelar (/meus-agendamentos)
      barber/                # Dashboard, Agenda, Services, Professionals, Hours,
                             # Customers, Finance, Notifications, Settings, Audit
      platform/              # Overview, Tenants, Plans, Subscriptions, Users, Audit, Settings
      auth.tsx, Privacy.tsx
    App.tsx / main.tsx
  e2e/                       # barbaflow.spec.ts + start-backend.mjs (seed/servidor)
  playwright.config.ts
  Dockerfile / nginx.conf

docs/                        # esta documentação
docker-compose.yml / .env.example / DEPLOYMENT.md / README.md
```

## 3. Modelo de dados (24 tabelas)

| Tabela | Finalidade | Pontos-chave |
| --- | --- | --- |
| `users` | Contas globais (superadmin e membros de barbearias) | e-mail único, `password_hash`, `platform_role`, `is_active`, `last_login_at` |
| `refresh_tokens` | Sessões de refresh | somente hash SHA-256, `expires_at`, `revoked_at`, user agent/IP |
| `password_reset_tokens` | Redefinição de senha | hash, expiração, uso único (`used_at`) |
| `login_attempts` | Histórico de tentativas de login | e-mail, IP, `success`, base para lockout |
| `tenants` | Barbearias | `slug` único, dados cadastrais, timezone, regras de agendamento/cancelamento, `status` (`active`/`suspended`) |
| `tenant_members` | Vínculo usuário ↔ barbearia | papel `owner`/`manager`/`barber`, `is_active`, único `(tenant_id, user_id)` |
| `plans` | Planos SaaS | preço em centavos, intervalo, limites (`max_professionals`, `max_services`, `max_appointments_per_month`), `trial_days`, features JSON |
| `subscriptions` | Assinatura da barbearia | `tenant_id`, `plan_id`, status, período, gateway, ids Stripe |
| `subscription_payments` | Pagamentos de assinatura | manual ou Stripe, `gateway_ref`, valor, status |
| `professionals` | Profissionais | `tenant_id`, `user_id` opcional, ativo, cor, comissão |
| `services` | Serviços | `tenant_id`, nome único por tenant, duração, preço, ativo |
| `professional_services` | Serviços por profissional | PK composta `(professional_id, service_id)` |
| `business_hours` | Horário de funcionamento da barbearia | único `(tenant_id, weekday)`, abertura/fechamento/almoço |
| `professional_schedules` | Expediente por profissional | único `(professional_id, weekday)`, horários e pausa |
| `schedule_blocks` | Bloqueios de agenda | período do bloqueio, profissional opcional, motivo |
| `customers` | Clientes da barbearia | único `(tenant_id, phone)`, consentimentos, `anonymized_at`, e-mail opcional |
| `appointments` | Agendamentos | `reference` único (8 caracteres), `tenant_id`, cliente, serviço, profissional, preço congelado, status, `manage_token_hash`, origem (`public`/`panel`), notas, motivo de cancelamento |
| `appointment_status_history` | Histórico de transições | status anterior/novo, ator, motivo, timestamp |
| `payments` | Recebimentos do atendimento | `appointment_id`, valor em centavos, método, status (`paid`/`pending`), observações |
| `expenses` | Despesas da barbearia | categoria, descrição, valor ≥ 0, data de competência |
| `notifications` | Fila de notificações | canal (`email`/`whatsapp`), provedor, status (`pending`/`not_configured`/`sent`/`failed`), tentativas, `next_attempt_at`, `max_attempts` |
| `audit_logs` | Trilha de auditoria | `tenant_id` opcional, ator, ação, entidade, metadados JSON, IP, request id |
| `platform_settings` | Configurações globais | nome/descrição da plataforma, contato, trial padrão, domínio |
| `webhook_events` | Idempotência de webhooks | único `(provider, event_id)`, payload JSON, `processed` |

Todas as tabelas de negócio carregam `tenant_id` com indexação adequada. Restrições de integridade importantes:

- `appointments`: índice em `(tenant_id, start_at)`, `(professional_id, start_at)`, `(customer_id, start_at)`, `(tenant_id, status)`; `reference` único.
- Sobreposição de agenda: triggers SQLite (`trg_appointments_no_overlap_insert/update`) e, em PostgreSQL, constraint `excl_appointments_professional_overlap` (`EXCLUDE USING gist (professional_id WITH =, tsrange(start_at, end_at, '[)') WITH &&) WHERE status NOT IN ('cancelled','no_show')`) criada por `ensure_integrity_guards()`.
- Senhas: Argon2id (recomendado `pwdlib`); hashes legados `$2*$` (bcrypt) aceitos na verificação e re-hash no login.

## 4. Autenticação e sessão

1. `POST /api/auth/login` valida e-mail/senha (Argon2/bcrypt), verifica `is_active`, aplica lockout por e-mail (janela configurável), registra `login_attempts` + auditoria e retorna `access_token` JWT (15 min; claims `sub`, `role`, `type`, `iat`, `exp`, `jti`) + `user` + `tenants` (barbearias com papel). Emite refresh token opaco (48 bytes aleatórios) em cookie `httpOnly`, `SameSite=lax`, `Secure` conforme config, `path=/api/auth`; no banco só existe `hash_token(raw)`.
2. `POST /api/auth/refresh` valida o cookie, rotaciona (revoga o anterior e emite novo), e devolve novo access token.
3. `POST /api/auth/logout` revoga o refresh atual e limpa o cookie. `POST /api/auth/change-password` e `reset-password` revogam todos os refresh tokens ativos do usuário.
4. `POST /api/auth/forgot-password`: resposta genérica; quando SMTP configurado, gera token de uso único (hash em banco, expiração curta) e envia link com `FRONTEND_URL/redefinir-senha?token=...`. Sem SMTP, nada é simulado.
5. No frontend o access token fica **somente em memória** (não em `localStorage`); ao carregar a página o `AuthProvider` tenta `POST /api/auth/refresh` com `credentials: 'include'` para restaurar a sessão.

### Multi-tenancy

- O tenant ativo é escolhido dentre os vínculos retornados pelo backend e enviado no header `X-Tenant-Id`.
- `require_tenant()` no backend **nunca confia** no header por si só: valida que existe `TenantMember` ativo para `(tenant_id do header, user_id autenticado)` e que o tenant não está suspenso. Sem header → 400; sem vínculo → 403; tenant suspenso → 403/404 conforme operação.
- Toda consulta de recurso de negócio filtra por `tenant_id`; recursos acessados por ID (`service_id`, `customer_id`, `appointment_id`, `payment_id`, `block_id`…) são buscados com `tenant_id == tenant atual`, retornando 404 para recursos de outro tenant (evita IDOR e enumeração).
- Superadmin não acessa dados de negócio de tenants através das rotas `/api/barber/*`; usa `/api/platform/*`.

### RBAC

| Área | `owner` | `manager` | `barber` | Superadmin |
| --- | --- | --- | --- | --- |
| Dashboard, agenda, serviços/profissionais/horários/bloqueios (leitura), clientes (leitura/criação/edição) | ✅ | ✅ | ✅ | ❌ |
| Criar/editar serviços, profissionais, horários, bloqueios; configurar barbearia | ✅ | ✅ | ❌ | ❌ |
| Financeiro (resumo, pagamentos, despesas, CSV) | ✅ | ✅ | ❌ | ❌ |
| Notificações (status, fila, processar, lembretes) | ✅ | ✅ | ❌ | ❌ |
| Exportar/anonimizar cliente (LGPD) | ✅ | ❌ | ❌ | ❌ |
| Auditoria da barbearia | ✅ | ❌ | ❌ | ❌ |
| `/api/platform/*` (tenants, planos, assinaturas, usuários, auditoria global, configurações) | ❌ | ❌ | ❌ | ✅ |

No frontend, itens de navegação `ownerOnly` são ocultados para `barber`, mas a autorização efetiva é sempre do backend (testes em `tests/test_tenant_isolation.py` e `tests/test_barber_panel.py`).

## 5. Agendamento público e disponibilidade

Fluxo do wizard (`/b/:slug`, 7 etapas): serviço → profissional → data → horário → dados pessoais/consentimentos → revisão → confirmação.

- `GET /api/public/tenants/{slug}`: dados públicos da barbearia (nome, descrição, endereço, timezone, regras de cancelamento, serviços ativos e profissionais habilitados). Tenants suspensos não aparecem (404/403).
- `GET /api/public/tenants/{slug}/availability?service_id&professional_id&date`: calcula slots reais considerando duração do serviço, horário de funcionamento da barbearia, expediente do profissional, pausas, bloqueios (`schedule_blocks`), agendamentos ativos existentes e antecedência mínima. Datas são interpretadas no timezone da barbearia.
- `POST /api/public/tenants/{slug}/appointments`: revalida tudo dentro de transação; em PostgreSQL usa lock apropriado do profissional (`SELECT ... FOR UPDATE`) e ainda conta com a constraint de exclusão/trigger como última barreira. Conflito concorrente retorna HTTP 409 e apenas um agendamento vence (teste `concurrent_public_booking_only_one_wins`).
- Criação gera `reference` único de 8 caracteres (alfabeto seguro), `manage_token` opaco (apenas hash no banco), registra histórico inicial, enfileira notificações (e-mail/WhatsApp conforme consentimento e configuração) e devolve `manage_url` (`/meus-agendamentos?token=...`).
- Telefone é normalizado; cliente existente no tenant é reutilizado pelo telefone.

### Gerenciamento pelo cliente (`/meus-agendamentos`)

- `GET /api/public/appointments/manage?token=...`: localiza pelo hash do token; retorna dados do agendamento (sem reexpor token).
- `PATCH /api/public/appointments/manage`: edita dados pessoais/consentimentos dentro das regras (agendamentos terminais não são editáveis) e registra auditoria.
- `POST /api/public/appointments/manage/cancel`: cancela respeitando a janela mínima de antecedência configurada pela barbearia e o status atual; registra motivo e histórico.
- `POST /api/public/appointments/lookup`: busca por telefone + `reference` (resposta 404 genérica em caso de erro) e **rotaciona** o `manage_token_hash`, devolvendo um novo token — o link anterior deixa de funcionar por design; tokens nunca são retornados em texto claro novamente após a criação.

### Ciclo de vida do agendamento (painel)

```text
pending ──► confirmed ──► in_progress ──► completed
   │             │              │
   └─────────────┴──────────────┴──────► cancelled / no_show
```

- Transições validadas no backend (`appointments.py` + `booking.py`); estados terminais (`completed`, `cancelled`, `no_show`) não podem ser editados/reabertos.
- Alteração de status registra `appointment_status_history` + `audit_logs`. Concluir um atendimento permite registrar pagamentos no detalhe; pagamentos exigem atendimento `completed`, valor > 0 e soma dos pagamentos ≤ preço do agendamento.

## 6. Financeiro

- `GET /api/barber/finance/summary?date_from&date_to`: recebido (pagamentos `paid`), pendente (`pending`), despesas, lucro estimado (`recebido − despesas`), contagem de atendimentos concluídos.
- CRUD de pagamentos (`/finance/payments`) e despesas (`/finance/expenses`); pagamentos vinculados a agendamento concluído e com limite de valor; ao excluir pagamento o status do agendamento é reavaliado.
- `GET /api/barber/finance/export.csv`: exporta relatório CSV do período (com proteção contra fórmula CSV injection).
- Períodos são interpretados no timezone da barbearia e convertidos para UTC.

## 7. Planos, assinaturas, Stripe e limites

- Planos padrão (`seed-plans`): Essencial (R$ 79,90; 2 profissionais, 15 serviços, 300 atendimentos/mês), Profissional (R$ 149,90; 5, 50, 1200), Premium (R$ 299,90; 20, 200, 10000).
- `create_subscription_for_tenant()` cria assinatura `trialing` (ou `active` se `trial_days=0`).
- `check_plan_limit()` aplicado no backend ao criar profissional/serviço e ao criar agendamento (limite mensal por tenant); `ensure_subscription_writable()` bloqueia escritas se trial expirou ou status não está `trialing`/`active`; `ensure_tenant_operational()` bloqueia tenants suspensos.
- `POST /api/platform/subscriptions/{tenant_id}/checkout`: cria Stripe Checkout Session via API REST (`httpx`, modo `subscription`, BRL, metadata de `tenant_id`/`subscription_id`). Sem `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` retorna **503** explícito (`Pagamento online não configurado...`).
- `POST /api/webhooks/stripe`: exige configuração (senão 503), verifica assinatura HMAC-SHA256 (`t`/`v1`, tolerância 300s, comparação em tempo constante), registra o evento em `webhook_events` com unicidade `(provider, event_id)` e processa de forma idempotente (`checkout.session.completed`, atualizações de assinatura/fatura), criando `subscription_payments` sem duplicar por `gateway_ref`.
- `POST /api/platform/subscription-payments`: baixa manual de pagamento (Pix/boleto/transferência) registrada pelo superadmin.

## 8. Notificações

- `services/notifications.py`: enfileira notificações em eventos de agendamento (criado, confirmado, cancelado, concluído, lembrete) para os canais e-mail e WhatsApp, respeitando consentimentos (`consent_email`, `consent_whatsapp`).
- Estado inicial: `pending` se o provedor está configurado, senão `not_configured` (com `next_attempt_at` nulo). Não há simulação de envio.
- `process_pending()` processa itens devidos, incrementa `attempts`, marca `sent` com `sent_at` ou agenda retry com backoff exponencial (`2**attempts` minutos) até `max_attempts`, quando marca `failed`.
- Envio real: SMTP via `smtplib` (STARTTLS, login opcional) e WhatsApp Cloud API via `https://graph.facebook.com/{version}/{phone_number_id}/messages` com Bearer token.
- `GET /api/barber/notifications/status` expõe modo (`configured`/`not_configured`), provedores, contagem de pendentes/falhas. Processamento e geração de lembretes disponíveis no painel (owner/manager), na CLI (`process-notifications`, `send-reminders`) e via endpoints.

## 9. Auditoria

- `log_audit()` grava em `audit_logs`: ação, ator (user id), tenant (quando aplicável), tipo/id da entidade, metadados JSON, IP e request id.
- Ações cobertas incluem autenticação (`auth.login`, `auth.password_changed`, `auth.password_reset_requested`, `auth.password_reset`), agendamentos (ciclo de vida, criação pública, edição/cancelamento público, lookup), clientes (criação/edição/exportação/anonimização), catálogo, horários, bloqueios, financeiro (pagamentos, despesas, exportação), notificações, plataforma (tenants, planos, assinaturas, pagamentos de assinatura, usuários, configurações, provisionamento de superadmin), demo/seed.
- Visões: `/api/barber/audit-logs` (owner) e `/api/platform/audit-logs` (superadmin).

## 10. Frontend

- **Roteamento:** React Router 6; rotas públicas (`/`, `/login`, `/forgot-password`, `/redefinir-senha`, `/privacidade`, `/b/:slug`, `/meus-agendamentos`), protegidas `/app/*` (`RequireAuth` + `RequireTenant`) e `/plataforma/*` (`RequireSuperadmin`).
- **Sessão:** `AuthContext` mantém access token em memória, restaura via refresh cookie, expõe `login`, `logout`, troca de tenant ativo, e trata 401 tentando refresh uma vez. `RequireAuth` guarda a rota de origem para retorno pós-login (`state.from`).
- **Camada de API (`lib/api.ts`):** `fetch` com `credentials: 'include'`, `Authorization: Bearer`, `X-Tenant-Id` quando há tenant ativo; tratamento de erro com `detail` do backend e mensagens claras.
- **Design system (`styles/index.css`):** tokens centralizados — `#0B0B0B`, `#141414`, `#1B1B1B` (superfícies escuras), `#C9A45C` / `#E1C47A` (dourado), `#F5F3EE` (creme), `#A1A1A1` (neutro); fontes Inter e Manrope; ícones Lucide; componentes reutilizáveis (Button, Field, Select, Modal, PageHeader, StatCard, EmptyState, Toasts, badges, tabelas, cards). Layout mobile-first: sidebar escura no desktop, drawer/barra responsiva no mobile.
- **Páginas da barbearia:** Dashboard (métricas reais, próximos atendimentos, atalhos), Agenda (visões Dia/Semana/Mês/Lista, filtros, busca com debounce, modal de detalhe/histórico/status/pagamento, criação manual), Serviços, Profissionais (CRUD + vínculo de serviços + expediente), Horários (funcionamento + bloqueios), Clientes (CRM, histórico, exportação/anonimização), Financeiro (cards, filtros, pagamentos, despesas, CSV), Notificações, Configurações, Auditoria.
- **Páginas da plataforma:** Visão geral (tenants, MRR, assinaturas, pagamentos), Barbearias, Planos, Assinaturas e pagamentos (checkout Stripe/baixa manual), Usuários, Auditoria, Configurações.
- **Páginas públicas:** landing, autenticação (login, esqueci/redefinir senha), privacidade/LGPD, wizard de booking com resumo lateral e tratamento de dias sem horário, e gerenciamento de agendamentos.

## 11. Configuração, logs e erros

- `Settings` (pydantic-settings) lê `.env` do backend/raiz e variáveis de ambiente; em `ENVIRONMENT=production` valida `JWT_SECRET` forte, `DATABASE_URL` não-SQLite e CORS sem `*`. Sem `JWT_SECRET` em dev, gera segredo efêmero e emite aviso (sessões não sobrevivem a restart).
- Logs JSON via `logging` com `request_id`; middleware adiciona `X-Request-ID` na resposta (aceita o do cliente limitado a 64 chars), mede duração, trata exceções não capturadas retornando 500 genérico sem vazamento de stack.
- Erros HTTP padronizados `{detail, request_id}`.

## 12. Banco de dados e execução

- `app/db/session.py`: engine com `pool_pre_ping`; SQLite recebe PRAGMAs (`foreign_keys=ON`, `busy_timeout`, `journal_mode=WAL`); PostgreSQL usa pool 10/overflow 20/recycle 1800s. `init_db()` cria schema quando `AUTO_CREATE_SCHEMA=true` e sempre chama `ensure_integrity_guards()`.
- Migrações versionadas com Alembic (`backend/migrations`), uma revisão inicial contendo as 24 tabelas e índices/constraints.
- Em produção, `AUTO_CREATE_SCHEMA=false` e `alembic upgrade head` no deploy.
