# Arquitetura — BarbaFlow

## 1. Visão geral

BarbaFlow é um SaaS multi-tenant para barbearias com três superfícies autenticadas (cliente, equipe da barbearia e superadmin) e uma pública:

```text
┌──────────────────────────────────────────────────────────────────────────┐
│ frontend (React 18 + TS + Vite)                                          │
│  /                    landing (dois caminhos)   /privacidade             │
│  /b/:slug             agendamento público       /meus-agendamentos       │
│  /cliente/*           área do cliente           /cliente/login|cadastro  │
│  /app/*               painel da barbearia       /login (equipe)          │
│  /plataforma/*        painel superadmin                                  │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ HTTPS JSON /api + X-Tenant-Id (equipe) + Bearer access
┌───────────────────────────────▼──────────────────────────────────────────┐
│ backend (FastAPI 0.115)                                                  │
│  middlewares: request_id, logs JSON, rate limit, security headers, CORS  │
│  routers: auth, client, platform, barber, barber_catalog, appointments,  │
│           finance, barber_notifications, public, health                  │
│  services: booking, billing (operacional/estatísticas), notifications,   │
│            audit, barber_helpers                                         │
│  core: config, security, rate_limit, timeutils, logging                  │
└───────────────┬────────────────────────────────────┬─────────────────────┘
                │ SQLAlchemy 2                       │ smtplib (SMTP real)
        ┌───────▼─────────┐                  ┌───────▼──────────────────┐
        │ PostgreSQL (prod)│                  │ SMTP + Sentry (opcional) │
        │ SQLite (dev/test)│                  │ (sem Stripe/WhatsApp)    │
        └─────────────────┘                  └──────────────────────────┘
```

- Backend serve apenas `/api/*`, `/health`, `/health/ready` e, opcionalmente, o SPA compilado (`FRONTEND_DIST`, padrão `../frontend/dist`) com fallback de rotas do React Router. Em Docker, o Nginx serve o SPA e faz proxy de `/api`, `/health`, `/health/ready` para o backend.
- Contratos de API são tipados com Pydantic v2; dinheiro é sempre inteiro em centavos; datas são armazenadas em UTC naive e serializadas com sufixo `Z`.
- **Sem checkout/cobrança online e sem WhatsApp:** não há rotas de checkout/webhook, dependências, configurações ou chamadas a gateways de pagamento ou à API do WhatsApp. O financeiro é controle interno manual da barbearia.

## 2. Estrutura de pastas

```text
backend/
  app/
    main.py                  # create_app, middlewares, routers, rate limits, SPA fallback
    cli.py                   # init-db, create-superadmin, create-tenant-owner, create-barber-access,
                             # reset-password, import-legacy, seed-demo, send-reminders, process-notifications
    core/                    # config, security, rate_limit, timeutils, logging
    db/                      # base (declarative), models (24 tabelas + alembic_version, legado preservado), session/guards
    schemas/                 # common, auth, client, platform, barber, public
    services/                # booking, billing (operacional/stats), notifications, audit, barber_helpers
    api/
      deps.py                # get_current_user, require_tenant, require_client, roles, superadmin
      routes/                # auth, client, platform, barber, barber_catalog, appointments,
                             # finance, barber_notifications, public, health
  migrations/                # Alembic (env.py + versions/66bd6eb26592 + 9b3f5c7d1a20)
  tests/                     # 67 testes (unit, integração, segurança, isolamento, notificações, revisão final)
  requirements.txt / requirements-dev.txt / pyproject.toml / alembic.ini
  Dockerfile

frontend/
  src/
    styles/index.css         # tokens e componentes do design system
    lib/                     # types, api (fetch), format, tenant, roles
    context/                 # AuthContext, ToastContext
    components/              # ui (Button, Field, Modal, stat etc.), Shell, StatusBadge
    pages/
      Landing.tsx            # landing com dois caminhos (cliente / barbeiro)
      Booking.tsx            # wizard público em 7 etapas (/b/:slug)
      Manage.tsx             # gerenciar/consultar/cancelar (/meus-agendamentos)
      client/                # Auth (login/cadastro), Area, Book, Notifications
      barber/                # Dashboard, Agenda, Services, Professionals, Hours,
                             # Customers, Finance, Notifications, Settings, Audit
      platform/              # Overview, Tenants, Users, Audit, Settings
      auth.tsx, Privacy.tsx
    App.tsx / main.tsx
  e2e/                       # barbaflow.spec.ts (12 fluxos) + start-backend.mjs (seed/servidor)
  playwright.config.ts
  Dockerfile / nginx.conf

docs/                        # esta documentação
docker-compose.yml / .env.example / DEPLOYMENT.md / README.MD
```

## 3. Modelo de dados (24 tabelas da aplicação + `alembic_version`)

| Tabela | Finalidade | Pontos-chave |
| --- | --- | --- |
| `users` | Contas globais (superadmin, equipe e clientes) | e-mail único, `password_hash`, `platform_role` (`superadmin`/`user`), `is_active`, `last_login_at` |
| `refresh_tokens` | Sessões de refresh | somente hash SHA-256, `expires_at`, `revoked_at`, user agent/IP |
| `password_reset_tokens` | Redefinição de senha | hash, expiração, uso único (`used_at`) |
| `login_attempts` | Histórico de tentativas de login | e-mail, IP, `success`, base para lockout |
| `tenants` | Barbearias | `slug` único, dados cadastrais, timezone, regras de agendamento/cancelamento, `status` (`active`/`suspended`); coluna legada `whatsapp` preservada e não usada |
| `tenant_members` | Vínculo usuário de equipe ↔ barbearia | papel `owner`/`manager`/`barber`, `is_active`, único `(tenant_id, user_id)` |
| `plans` | **Legado preservado** | Não lido/escrito pela aplicação; mantido para não descartar dados |
| `subscriptions` | **Legado preservado** | Idem; sem cobrança/assinatura ativa no produto |
| `subscription_payments` | **Legado preservado** | Idem |
| `professionals` | Profissionais | `tenant_id`, `user_id` opcional, ativo, cor, comissão |
| `services` | Serviços | `tenant_id`, nome único por tenant, duração, preço, ativo |
| `professional_services` | Serviços por profissional | PK composta `(professional_id, service_id)` |
| `business_hours` | Horário de funcionamento da barbearia | único `(tenant_id, weekday)`, abertura/fechamento/almoço |
| `professional_schedules` | Expediente por profissional | único `(professional_id, weekday)`, horários e pausa |
| `schedule_blocks` | Bloqueios de agenda | período do bloqueio, profissional opcional, motivo |
| `customers` | Clientes da barbearia | único `(tenant_id, phone)`; opcionalmente vinculado a uma conta de cliente via `user_id` (único `(tenant_id, user_id)`, FK `users.id` `ON DELETE SET NULL`); `consent_email`, `consent_whatsapp` (legado não usado), `anonymized_at` |
| `appointments` | Agendamentos | `reference` único (8 caracteres), `tenant_id`, cliente, serviço, profissional, preço congelado, status, `manage_token_hash`, origem (`public`/`panel`/`client`), notas, motivo de cancelamento |
| `appointment_status_history` | Histórico de transições | status anterior/novo, ator, motivo, timestamp |
| `payments` | Recebimentos internos do atendimento | `appointment_id`, valor em centavos, método (`cash`/`pix`/`debit`/`credit`), status (`paid`/`pending`), observações; nenhum lançamento dispara cobrança/gateway |
| `expenses` | Despesas da barbearia | categoria, descrição, valor ≥ 0, data de competência |
| `notifications` | Notificações in-app e fila de e-mail | `channel` (`in_app`/`email`), `provider` (`in_app`/`smtp`), `status` (`delivered`/`pending`/`not_configured`/`sent`/`failed`), `user_id` opcional (destinatário in-app, FK `users.id` `ON DELETE CASCADE`), `read_at`, tentativas, `next_attempt_at`, `max_attempts`, `last_error` |
| `audit_logs` | Trilha de auditoria | `tenant_id` opcional, ator, ação, entidade, metadados JSON, IP, request id |
| `platform_settings` | Configurações globais | nome/descrição da plataforma, contato, domínio |
| `webhook_events` | **Legado preservado** | Sem webhooks ativos; mantido para histórico |

Todas as tabelas de negócio carregam `tenant_id` com indexação adequada. Restrições de integridade importantes:

- `appointments`: índice em `(tenant_id, start_at)`, `(professional_id, start_at)`, `(customer_id, start_at)`, `(tenant_id, status)`; `reference` único.
- Sobreposição de agenda: triggers SQLite (`trg_appointments_no_overlap_insert/update`) e, em PostgreSQL, constraint `excl_appointments_professional_overlap` (`EXCLUDE USING gist (professional_id WITH =, tsrange(start_at, end_at, '[)') WITH &&) WHERE status NOT IN ('cancelled','no_show')`) criada por `ensure_integrity_guards()`.
- `notifications`: índice `ix_notifications_user_read(user_id, read_at)` para a central in-app.
- Senhas: Argon2id (recomendado `pwdlib`); hashes legados `$2*$` (bcrypt) aceitos na verificação e re-hash no login.

## 4. Autenticação, sessão e tipos de conta

- **Conta de cliente:** `User.platform_role="user"` **sem** `TenantMember`; vinculada a registros `Customer` de uma ou mais barbearias via `customers.user_id` (mesmo tenant). Cadastro público em `POST /api/client/register` cria apenas esse tipo de conta — nunca cria `owner`/`manager`/`barber`/`superadmin`. `POST /api/client/login` recusa contas de equipe/superadmin com 403 e mensagem orientando o login da equipe.
- **Conta de equipe:** `User.platform_role="user"` com `TenantMember` ativo (`owner`/`manager`/`barber`). Dono é criado pelo superadmin na plataforma ou por `create-tenant-owner`; barbeiro por `create-barber-access` (vinculado a `professionals.user_id`) ou `seed-demo` (desenvolvimento); não existe cadastro público de equipe. `manager` ainda não tem fluxo de provisionamento em UI.
- **Superadmin:** `platform_role="superadmin"`, provisionado apenas via CLI `create-superadmin` (sem senha padrão).
- `POST /api/auth/login` autentica qualquer conta e retorna `user` + `tenants` (vazio para cliente). `require_client` aceita apenas `platform_role == "user"` **e** sem vínculo ativo em `tenant_members`; `require_tenant` exige vínculo ativo no tenant do header `X-Tenant-Id`.

### Tokens e sessão

1. Access token JWT HS256 de curta duração (15 min; claims `sub`, `role`, `type`, `iat`, `exp`, `jti`) mantido apenas em memória no frontend.
2. Refresh token opaco (48 bytes aleatórios) em cookie `httpOnly`, `SameSite=lax`, `Secure` conforme config, `path=/api/auth`; no banco só existe `hash_token(raw)`. É compartilhado por cliente e equipe (endpoints `/api/auth/refresh` e `/api/auth/logout`).
3. Rotação atômica a cada refresh (`UPDATE ... WHERE revoked_at IS NULL`, impedindo reutilização concorrente); logout, troca/reset de senha, desativação de usuário e comandos CLI de senha/acesso revogam refresh tokens; reset/troca de senha também invalidam tokens de reset pendentes.
4. `forgot-password` gera token de uso único (hash em banco) e enfileira e-mail transacional `password_reset` (status `pending` se SMTP configurado; `not_configured` sem SMTP; nada é simulado). Link: `FRONTEND_URL/redefinir-senha?token=...`.

### Multi-tenancy

- O tenant ativo é escolhido dentre os vínculos retornados pelo backend e enviado no header `X-Tenant-Id` (apenas equipe).
- `require_tenant()` nunca confia no header por si só: valida `TenantMember` ativo para `(tenant_id, user_id)` e tenant não suspenso. Sem header → 400; sem vínculo → 403; tenant suspenso → 403/404 conforme operação.
- Toda consulta de recurso de negócio filtra por `tenant_id`; recursos acessados por ID de outro tenant retornam 404 (anti-IDOR).
- Cliente não acessa `/api/barber/*` (403/400); superadmin não acessa dados de negócio via rotas da barbearia, apenas `/api/platform/*`.

### RBAC

| Área | `owner` | `manager` | `barber` | Cliente | Superadmin |
| --- | --- | --- | --- | --- | --- |
| Visão geral/agenda e catálogo (leitura) | ✅ | ✅ | ✅ (somente próprio expediente na agenda/visão geral) | ❌ | ❌ |
| Serviços, profissionais, horários, bloqueios (escrita) e configurações da barbearia | ✅ | ✅ | ❌ | ❌ | ❌ |
| Financeiro (resumo, pagamentos, despesas, CSV; excluir pagamento só owner) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Clientes (CRM/LGPD) | ✅ | ✅ | 👁️ leitura apenas dos próprios clientes | ❌ | ❌ |
| Central in-app própria (marcar lidas) | ✅ | ✅ | ✅ | ✅ (`/api/client/notifications`) | ❌ |
| Fila/status de e-mail, processar, gerar lembretes (`inbox=false` e visão geral) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Exportar/anonimizar cliente (LGPD) | ✅ | ✅ | ❌ | ❌ | ❌ |
| Auditoria da barbearia | ✅ | ❌ | ❌ | ❌ | ❌ |
| Próprios agendamentos, agendar, cancelar/reagendar conforme regras da barbearia | ❌ | ❌ | ❌ | ✅ | ❌ |
| `/api/platform/*` (barbearias, usuários, auditoria global, configurações, estatísticas) | ❌ | ❌ | ❌ | ❌ | ✅ |

No backend, o papel `barber` só enxerga/gerencia atendimentos cujo `professional_id` pertence a um `Professional` ativo vinculado ao seu `user_id`; clientes visíveis são os que têm atendimento nesse expediente; tentativas com IDs alheios retornam 404 (e criar/editar para outro profissional retorna 403). Desativar o profissional sincroniza `TenantMember.is_active=false` (e reativar reativa). No frontend, itens restritos são ocultados na navegação e as rotas `/app/financeiro`, `/app/configuracoes` e `/app/auditoria` usam `RequireManagement` (bloqueio também por URL direta), mas a autorização efetiva é sempre do backend.

## 5. Agendamento público e disponibilidade

Fluxo do wizard (`/b/:slug`, 7 etapas): serviço → profissional → data → horário → dados pessoais/consentimento de e-mail → revisão → confirmação.

- `GET /api/public/tenants`: busca pública de barbearias ativas (`search`, `limit`) para a área do cliente.
- `GET /api/public/tenants/{slug}`: dados públicos da barbearia (nome, descrição, endereço, timezone, regras de cancelamento, serviços ativos e profissionais habilitados). Tenants suspensos não aparecem (404/403).
- `GET /api/public/tenants/{slug}/availability?service_id&professional_id&date`: calcula slots reais considerando duração do serviço, horário de funcionamento, expediente do profissional, pausas, bloqueios (`schedule_blocks`), agendamentos ativos existentes e antecedência mínima. Datas são interpretadas no timezone da barbearia.
- `POST /api/public/tenants/{slug}/appointments`: revalida tudo dentro de transação; em PostgreSQL usa lock do profissional (`SELECT ... FOR UPDATE`) e conta com a constraint de exclusão/trigger como última barreira. Conflito concorrente retorna HTTP 409.
- Criação gera `reference` único de 8 caracteres (alfabeto seguro), `manage_token` opaco (apenas hash no banco), registra histórico inicial, emite notificações (in-app para a equipe + e-mail conforme consentimento/configuração) e devolve `manage_url` (`/meus-agendamentos?token=...`).
- Telefone é normalizado; cliente existente no tenant é reutilizado pelo telefone.

### Gerenciamento pelo cliente (`/meus-agendamentos`)

- `GET /api/public/appointments/manage?token=...`: localiza pelo hash do token; retorna dados do agendamento (sem reexpor token).
- `PATCH /api/public/appointments/manage`: edita dados pessoais/consentimentos dentro das regras (agendamentos terminais não são editáveis) e registra auditoria.
- `POST /api/public/appointments/manage/cancel`: cancela respeitando a janela mínima de antecedência configurada pela barbearia e o status atual; registra motivo e histórico.
- `POST /api/public/appointments/lookup`: busca por telefone + `reference` (404 genérico em caso de erro) e **rotaciona** o `manage_token_hash`, devolvendo um novo token — o link anterior deixa de funcionar por design.

## 6. Área do cliente (`/api/client/*`)

- `POST /api/client/register` (201): nome, e-mail, telefone, senha forte; opcional `shop_slug` (vincula/associa ao cliente daquela barbearia). Auto-login e retorno `{access_token, token_type, user, tenants: []}`.
- `POST /api/client/login`: somente contas de cliente; 403 para contas de equipe/superadmin.
- `GET /api/client/me`: `{user, shops: [...]}` com barbearias vinculadas via `customers.user_id`.
- `GET /api/client/appointments`: agendamentos do próprio cliente (todos os tenants vinculados), com dados de serviço, profissional, barbearia e flags `can_cancel`/`can_reschedule` calculadas pelas regras da barbearia.
- `POST /api/client/appointments` (201): `{tenant_slug, service_id, professional_id, start_at, notes?}`. Localiza/cria o `Customer` do tenant vinculado ao `user_id` (ou por telefone existente; 409 se o telefone já pertence a outro usuário; nunca "rouba" registro vinculado). Status inicial `confirmed` se a barbearia tem `auto_confirm_booking`, senão `pending`. Emite notificações transacionais e auditoria `appointment.client_created`.
- `POST /api/client/appointments/{id}/cancel` e `/reschedule`: obrigatoriamente escopados por `Customer.user_id == user.id` e tenant correspondente (404 caso contrário); exigem status `pending`/`confirmed`, respeitam `allow_customer_cancel` e `cancellation_min_hours` da barbearia.
- `GET /api/client/notifications` (`unread_only`, `page`, `page_size`), `/unread-count`, `POST /read-all`, `POST /{id}/read`: central in-app do cliente; sempre filtradas por `notification.user_id == user.id`.

## 7. Ciclo de vida do agendamento (painel) e financeiro

```text
pending ──► confirmed ──► in_progress ──► completed
   │             │              │
   └─────────────┴──────────────┴──────► cancelled / no_show
```

- Transições validadas no backend (`appointments.py` + `booking.py`); estados terminais (`completed`, `cancelled`, `no_show`) não podem ser editados/reabertos.
- Alteração de status registra `appointment_status_history` + `audit_logs` e emite notificações (in-app + e-mail) para o cliente vinculado.
- **Financeiro (controle interno manual):** `GET /api/barber/finance/summary?date_from&date_to` (recebido/pendente/despesas/lucro estimado), CRUD de pagamentos (`/finance/payments`, métodos `cash`/`pix`/`debit`/`credit`, status `paid`/`pending`, vínculo a atendimento concluído com limite de valor) e despesas (`/finance/expenses`), `GET /api/barber/finance/export.csv` com sanitização contra CSV injection. Nenhum lançamento cria transação, cobrança ou chamada a gateway.

## 8. Notificações (in-app + SMTP)

- **Central in-app:** `notifications` com `channel="in_app"`, `provider="in_app"`, `status="delivered"`, `user_id` obrigatório e `read_at`. Funciona independentemente do SMTP.
  - Novo agendamento (`new_appointment`) → in-app para cada membro ativo da equipe (`owner`/`manager`/`barber`, usuário ativo) do tenant.
  - `booking_confirmed`, `booking_cancelled`, `booking_rescheduled`, `booking_reminder` → in-app para o `user_id` do cliente vinculado (quando ativo).
  - Rotas da equipe (`/api/barber/notifications`): `GET` com `status`, `channel`, `inbox`, `page`, `page_size`. `inbox=true` (ou papel `barber`) retorna apenas as notificações in-app do próprio usuário; `owner`/`manager` sem `inbox` enxergam o histórico do tenant. `GET /unread-count`, `POST /read-all`, `POST /{id}/read`.
  - Rotas de dono/gerente: `GET /status` (`ProviderStatusOut`: `email_configured`, `mode`, `pending_count`, `not_configured_count`, `sent_count`, `failed_count`, `in_app_count`), `POST /process` (processa a fila de e-mails), `POST /reminders` (enfileira lembretes).
- **E-mail real via SMTP:** `channel="email"`, `provider="smtp"`. Eventos transacionais (`booking_confirmed`, `booking_cancelled`, `booking_rescheduled`, `password_reset`) são sempre enfileirados para o e-mail do destinatário; `booking_created` e `booking_reminder` exigem `consent_email` do cliente. Novo agendamento envia e-mail para `tenant.email`, se existir.
- Estado inicial: `pending` se `settings.smtp_enabled` (`SMTP_HOST` + `SMTP_FROM`), senão `not_configured` (nunca simulado).
- `deliver_notification`/`process_pending` só marcam `sent` após `smtplib.SMTP.send_message` real; erro mantém `pending`, incrementa `attempts`, grava `last_error` e agenda retry com backoff `2**attempts` minutos até `max_attempts` (`failed`). Itens `in_app` não passam pela fila de e-mail.
- `process_pending(tenant_id=...)` (rota `POST /api/barber/notifications/process`) processa apenas a fila da barbearia + avisos globais de conta (`tenant_id IS NULL`, ex.: redefinição de senha); a CLI sem filtro processa toda a fila.
- Sem SMTP, `process_pending` não envia nada e o status permanece `not_configured`/`pending` conforme o registro.

## 9. Auditoria

- `log_audit()` grava em `audit_logs`: ação, ator (user id), tenant (quando aplicável), tipo/id da entidade, metadados JSON, IP e request id.
- Ações cobertas incluem autenticação (`auth.login`, `auth.password_changed`, `auth.password_reset_requested`, `auth.password_reset`), agendamentos (ciclo de vida, criação pública, criação pelo cliente `appointment.client_created`, edição/cancelamento público, lookup), clientes (criação/edição/exportação/anonimização), catálogo, horários, bloqueios, financeiro (pagamentos, despesas, exportação), notificações, plataforma (tenants, usuários, configurações, provisionamento de superadmin) e provisionamento `tenant.owner_provisioned`.
- Visões: `/api/barber/audit-logs` (owner) e `/api/platform/audit-logs` (superadmin).

## 10. Frontend

- **Roteamento:** React Router 7 (`react-router-dom` 7.18.8+); rotas públicas (`/`, `/login`, `/cliente/login`, `/cliente/cadastro`, `/forgot-password`, `/redefinir-senha`, `/privacidade`, `/b/:slug`, `/meus-agendamentos`); área do cliente protegida `/cliente` (index, `/agendar`, `/notificacoes`) com `RequireClient`; painel da barbearia `/app/*` com `RequireAuth` + `RequireTenant` (e `RequireManagement` em financeiro/configurações/auditoria para bloquear `barber`); plataforma `/plataforma/*` com `RequireSuperadmin`.
- **Redirecionamento por perfil:** `homePathFor(user, tenants)` → `/` sem sessão, `/plataforma` superadmin, `/cliente` cliente sem vínculos de equipe, `/app` equipe. A landing redireciona usuário autenticado para sua área.
- **Sessão:** `AuthContext` mantém access token em memória, restaura via refresh cookie, expõe `login`, `loginClient`, `registerClient`, `logout`, `refreshMe`, troca de tenant ativo; login da equipe (`/login`) e login do cliente (`/cliente/login`) são separados e redirecionam contas ao destino correto.
- **Landing:** dois caminhos visuais separados — “Sou cliente — Agendar atendimento” e “Sou barbeiro — Acessar minha barbearia” — e dois blocos de recursos (cliente x barbearia), mantendo a identidade preto/dourado/creme.
- **Camada de API (`lib/api.ts`):** `fetch` com `credentials: 'include'`, `Authorization: Bearer`, `X-Tenant-Id` quando há tenant ativo; tratamento de erro com `detail` do backend.
- **Shell:** barra lateral escura com badge de notificações não lidas (polling de 30s + evento `barbaflow:notifications-changed`), alternância de barbearia para equipe multi-tenant.
- **Páginas do cliente:** login/cadastro, área (próximos/histórico, cancelar/reagendar), agendar (busca de barbearia → serviço → profissional → data → horário → confirmação) e central de notificações.
- **Páginas da barbearia:** Dashboard, Agenda, Serviços, Profissionais, Horários, Clientes, Financeiro, Notificações (aba “Minha central” para todos; “Envios e fila” apenas owner/manager), Configurações, Auditoria.
- **Páginas da plataforma:** Visão geral (6 indicadores + auditoria), Barbearias, Usuários, Auditoria, Configurações. Sem planos, assinaturas ou checkout.
- **Design system (`styles/index.css`):** tokens centralizados — `#0B0B0B`, `#141414`, `#1B1B1B`, `#C9A45C`/`#E1C47A`, `#F5F3EE`, `#A1A1A1`; fontes Inter/Manrope; Lucide; componentes reutilizáveis; layout mobile-first.

## 11. Configuração, logs e erros

- `Settings` (pydantic-settings) lê `.env` do backend/raiz e variáveis de ambiente; em `ENVIRONMENT=production` valida `JWT_SECRET` forte (sem `dev`/`change`/`troque`), `DATABASE_URL` não-SQLite, `CORS_ORIGINS` somente `https://` sem `*`, `COOKIE_SECURE=true` e `FRONTEND_URL`/`PUBLIC_BASE_URL` em `https://`. `COOKIE_SAMESITE` aceita `lax`/`strict`/`none`. Sem `JWT_SECRET` em dev, gera segredo efêmero e emite aviso. Não há configuração de Stripe/WhatsApp.
- Logs JSON via `logging` com `request_id`; middleware adiciona `X-Request-ID` na resposta (aceita o do cliente limitado a 64 chars), mede duração, trata exceções não capturadas retornando 500 genérico sem vazamento de stack.
- Erros HTTP padronizados `{detail, request_id}`; erros de validação (422) retornam `loc`, `msg` e `type` sem ecoar `input` (senhas/tokens).
- Rate limits: bucket `auth` para login/forgot/reset e register/login de cliente; bucket `public-booking` (30/min) para criação pública, criação pelo cliente e lookup.

## 12. Banco de dados e execução

- `app/db/session.py`: engine com `pool_pre_ping`; SQLite recebe PRAGMAs (`foreign_keys=ON`, `busy_timeout`, `journal_mode=WAL`); PostgreSQL usa pool 10/overflow 20/recycle 1800s. `init_db()` cria schema quando `AUTO_CREATE_SCHEMA=true` e sempre chama `ensure_integrity_guards()`.
- Migrações versionadas com Alembic (`backend/migrations`): `66bd6eb26592` (schema inicial, 24 tabelas da aplicação) e `9b3f5c7d1a20` (contas de cliente + notificações in-app, aditiva/reversível). No SQLite local a tabela `alembic_version` totaliza 25 tabelas no `sqlite_master`.
- Em produção, `AUTO_CREATE_SCHEMA=false` e `alembic upgrade head` no deploy.
- Operação local Windows: `start-barbaflow.ps1` / `stop-barbaflow.ps1` na raiz + `backend/.env` persistente; banco em `backend/data/barbaflow.db`.
