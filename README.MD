# BarbaFlow

SaaS multi-tenant de gestão e agendamento online para barbearias. Reúne página pública de agendamento, painel completo da barbearia (agenda, serviços, profissionais, clientes, financeiro e notificações) e painel de administração da plataforma (tenants, planos, assinaturas, usuários, auditoria e configurações).

> **Estado:** aplicação completa em código, com backend, frontend, migrações, testes e documentação. Integrações externas (PostgreSQL em runtime, Stripe, SMTP, WhatsApp Cloud API e Sentry) estão implementadas, mas **não configuradas** neste ambiente por ausência de credenciais/serviços — o sistema informa explicitamente “não configurado” e nunca simula envios ou cobranças.

## Sumário

- [Stack](#stack)
- [Funcionalidades](#funcionalidades)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Começando localmente](#começando-localmente)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [CLI administrativa](#cli-administrativa)
- [Testes e qualidade](#testes-e-qualidade)
- [Integrações e status real](#integrações-e-status-real)
- [Banco de dados e migrações](#banco-de-dados-e-migrações)
- [Deploy](#deploy)
- [Segurança](#segurança)
- [Documentação](#documentação)

## Stack

| Camada | Tecnologia |
| --- | --- |
| Backend | Python 3.12, FastAPI, SQLAlchemy 2, Pydantic v2 + pydantic-settings, Alembic |
| Autenticação | JWT de acesso curto (PyJWT) + refresh token opaco rotativo em cookie `httpOnly`; Argon2 via `pwdlib` (com import de hashes bcrypt legados) |
| Banco | PostgreSQL (produção, obrigatório) / SQLite (apenas desenvolvimento e testes) |
| Frontend | React 18, TypeScript, Vite 6, React Router 6, Lucide Icons |
| Estilo | Design system próprio (tema escuro + creme + dourado), fontes Inter/Manrope |
| Qualidade | pytest, ruff, ESLint, `tsc --noEmit`, Playwright (Chrome instalado) |
| Deploy | Dockerfiles (backend e frontend/nginx), `docker-compose.yml` com PostgreSQL |

## Funcionalidades

### Público
- Landing page institucional, login, recuperação/redefinição de senha e aviso de privacidade/LGPD.
- Página pública por barbearia em `/b/:slug` com agendamento em **7 etapas**: serviço → profissional → data → horário → dados pessoais/consentimentos → revisão → confirmação, com resumo lateral, horários de funcionamento e disponibilidade calculada em tempo real.
- Confirmação gera **código de referência** e **link seguro** de gerenciamento (`/meus-agendamentos?token=...`).
- Consulta por telefone + código, edição de dados/consentimentos e cancelamento online dentro do prazo configurado pela barbearia, com rotação de token a cada consulta.

### Painel da barbearia (`/app`)
- **Visão geral:** indicadores do dia, próximos atendimentos, período e atalhos.
- **Agenda:** visualizações dia/semana/mês/lista, filtros por profissional, status e busca; criação manual, reagendamento, histórico, mudança de status (confirmar, iniciar, concluir, cancelar, no-show) e registro de pagamento no detalhe do atendimento.
- **Serviços, profissionais e horários:** CRUD de serviços, profissionais + vínculo de serviços, horários de funcionamento e expediente por profissional, bloqueios de agenda.
- **Clientes (CRM + LGPD):** busca, cadastro, edição, histórico, exportação de dados e anonimização.
- **Financeiro:** recebidos, pendentes, despesas e lucro estimado; lançamento/edição/remoção de pagamentos e despesas; relatório CSV.
- **Notificações:** status real dos provedores, fila, processamento e geração de lembretes.
- **Configurações:** dados da barbearia, regras de agendamento e timezone.
- **Auditoria:** trilha de ações da barbearia (restrita ao proprietário).
- Permissões por papel (`owner`, `manager`, `barber`): o backend aplica RBAC em todas as rotas; itens restritos são ocultados na navegação.

### Plataforma (`/plataforma`, somente superadmin)
- Indicadores globais e MRR, barbearias (criação com proprietário, edição, suspensão/reativação, planos e limites), planos, assinaturas e pagamentos (Stripe Checkout + baixa manual), usuários (ativar/desativar), auditoria global e configurações da plataforma.
- Superadmin inicial é provisionado **apenas via CLI** (ou variáveis `SUPERADMIN_EMAIL`/`SUPERADMIN_PASSWORD` na CLI), sem senha padrão hardcoded.

### Multi-tenant e segurança
- Isolamento por `tenant_id` em todas as tabelas de negócio; contexto de tenant via header `X-Tenant-Id` validado contra `tenant_members` (nunca confiando no frontend).
- Senhas com Argon2, política de força, bloqueio temporário após tentativas falhas, rate limiting, rotação de refresh token, cookies `httpOnly`/`SameSite`, CORS por allowlist, headers de segurança e CSP.
- Agenda protegida contra sobreposição por triggers (SQLite, desenvolvimento/testes) e constraint de exclusão PostgreSQL (`btree_gist`).
- Auditoria de ações sensíveis, logs estruturados com `X-Request-ID`, health/readiness.

## Estrutura do repositório

```text
barbaflow/
├─ backend/
│  ├─ app/
│  │  ├─ api/routes/      # auth, platform, barber, barber_catalog, appointments, finance,
│  │  │                   # barber_notifications, public, webhooks, health
│  │  ├─ core/            # config, security, rate_limit, logging, timeutils
│  │  ├─ db/              # base, models (24 tabelas), session
│  │  ├─ schemas/         # contratos Pydantic
│  │  ├─ services/        # booking, billing, notifications, audit, helpers
│  │  ├─ cli.py           # comandos administrativos
│  │  └─ main.py          # app FastAPI, middlewares, SPA opcional
│  ├─ migrations/         # Alembic (1 migração inicial versionada)
│  ├─ tests/              # 49 testes (unitários, integração, segurança, isolamento)
│  ├─ Dockerfile
│  ├─ requirements.txt / requirements-dev.txt / pyproject.toml
│  └─ barberup.db         # banco legado preservado apenas para importação (não usar em produção)
├─ frontend/
│  ├─ src/                # páginas públicas, painel da barbearia, plataforma, design system
│  ├─ e2e/                # 5 fluxos Playwright + script de seed/servidor
│  ├─ Dockerfile / nginx.conf
│  └─ playwright.config.ts
├─ docs/                  # auditoria, arquitetura, segurança, roadmap, fluxo git
├─ docker-compose.yml
├─ .env.example
├─ DEPLOYMENT.md
└─ README.md
```

## Começando localmente

Pré-requisitos: Python 3.12+, Node.js 20+ e (para E2E) Google Chrome instalado. Não é necessário Docker para desenvolvimento.

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt

# Configuração de desenvolvimento (SQLite). Alternativamente copie backend/.env.development.example para backend/.env
$env:ENVIRONMENT = "development"
$env:DATABASE_URL = "sqlite:///./data/barbaflow.db"
$env:AUTO_CREATE_SCHEMA = "true"
$env:JWT_SECRET = "dev-only-secret-troque-por-valor-aleatorio-com-48-caracteres"
$env:COOKIE_SECURE = "false"

.\.venv\Scripts\python.exe -m app.cli init-db
.\.venv\Scripts\python.exe -m app.cli create-superadmin --email "super@barbaflow.com" --password "SuaSenha#Forte123" --name "Super Admin"
.\.venv\Scripts\python.exe -m app.cli seed-demo --slug demo --name "Barbearia BarbaFlow Demo" --email "dono@demo.barbaflow.com" --password "SuaSenha#Forte123"

.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- API: `http://127.0.0.1:8000` · documentação interativa (apenas fora de produção): `http://127.0.0.1:8000/docs`
- Health: `GET /health` · Readiness: `GET /health/ready` · equivalentes em `/api/health` e `/api/health/ready`

> O `seed-demo` gera uma barbearia com serviços, profissionais, horários, clientes e lançamentos financeiros de exemplo. Se `--password` não for informado, uma senha aleatória é gerada e exibida na saída.

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

- App: `http://localhost:5173` (proxy `/api` → `http://127.0.0.1:8000`, configurado em `vite.config.ts`)
- Página pública de exemplo: `http://localhost:5173/b/demo`
- Login da barbearia: `/login` → `/app`
- Login superadmin: `/login` → `/plataforma`

### 3. Build de produção (single-origin opcional)

```powershell
cd frontend
npm run build          # gera frontend/dist
cd ..\backend
# Com ENVIRONMENT=production e PostgreSQL configurado, o FastAPI serve o SPA automaticamente se frontend/dist existir
```

O caminho do build pode ser alterado por `FRONTEND_DIST`. No `docker-compose.yml` o frontend é servido por Nginx e faz proxy de `/api` para o backend.

## Variáveis de ambiente

Todas as variáveis estão documentadas em [`.env.example`](.env.example). Resumo:

| Grupo | Variáveis | Observações |
| --- | --- | --- |
| Aplicação | `ENVIRONMENT`, `LOG_LEVEL`, `APP_VERSION` | `production` ativa validações rígidas e desativa `/docs` |
| Banco | `DATABASE_URL`, `AUTO_CREATE_SCHEMA` | Em produção SQLite é rejeitado; use `postgresql+psycopg://...` e `AUTO_CREATE_SCHEMA=false` |
| Segurança | `JWT_SECRET`, `ACCESS_TOKEN_MINUTES`, `REFRESH_TOKEN_DAYS`, `COOKIE_SECURE`, `COOKIE_SAMESITE` | `JWT_SECRET` ≥ 32 caracteres aleatórios em produção |
| Rede | `CORS_ORIGINS`, `FRONTEND_URL`, `PUBLIC_BASE_URL`, `TRUST_PROXY_HEADERS` | Sem `*` em produção |
| Limites | `RATE_LIMIT_PER_MINUTE`, `LOGIN_RATE_LIMIT_PER_MINUTE`, `LOGIN_MAX_FAILED`, `LOGIN_LOCKOUT_MINUTES`, `PASSWORD_MIN_LENGTH` | Rate limit em memória por processo |
| E-mail | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USE_TLS`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Sem `SMTP_HOST` + `SMTP_FROM` → “não configurado” |
| WhatsApp | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION` | Sem token + phone id → “não configurado” |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Sem ambas → checkout retorna 503 explícito |
| Observabilidade | `SENTRY_DSN` | Opcional; sem DSN o Sentry não é inicializado |

Nunca comite `.env`. Em produção, injete os segredos pelo gerenciador de segredos do ambiente.

## CLI administrativa

Executada de `backend/` com a venv ativa (`python -m app.cli <comando>`):

| Comando | Descrição |
| --- | --- |
| `init-db` | Cria tabelas e proteções de integridade (uso em desenvolvimento) |
| `seed-plans` | Cria os planos padrão (Essencial, Profissional, Premium) |
| `create-superadmin --email --password --name` | Provisiona/atualiza um superadmin; sem senha padrão |
| `reset-password --email --password` | Redefine a senha de um usuário (fallback quando SMTP não está configurado) |
| `import-legacy --path backend/barberup.db` | Importa usuários do banco legado BarberUp preservando hashes bcrypt (convertidos no próximo login) |
| `seed-demo --slug --name --owner-name --email --password` | Cria barbearia de demonstração com dados reais de exemplo |
| `send-reminders` | Enfileira lembretes dos atendimentos das próximas 24h |
| `process-notifications` | Processa a fila de notificações (envia apenas pelos canais configurados) |

## Testes e qualidade

```powershell
# Backend (em backend/)
.\.venv\Scripts\ruff.exe check app tests
.\.venv\Scripts\python.exe -m pytest -q

# Frontend (em frontend/)
npm run lint
npm run build
npm run test:e2e
```

- **Backend:** 49 testes passando (autenticação, segurança, booking, isolamento entre tenants, financeiro, plataforma, webhooks, health, painel).
- **Frontend:** ESLint sem erros e `tsc --noEmit && vite build` concluindo com sucesso.
- **E2E (Playwright):** 5 fluxos passando com Chrome instalado (`channel: 'chrome'`, sem download de navegador): proteção de rotas, agendamento público em 7 etapas, agenda/status/pagamento no painel do dono, edição/cancelamento/consulta pelo cliente e painel superadmin. O `playwright.config.ts` sobe backend e frontend automaticamente, recriando `backend/data/e2e.db` com dados de teste. Requer portas `8000` e `5173` livres e `backend/.venv` instalada.

## Integrações e status real

| Integração | Código | Status neste ambiente | Comportamento sem credenciais |
| --- | --- | --- | --- |
| PostgreSQL | SQLAlchemy 2 + `psycopg` + Alembic + `docker-compose.yml` + constraint `btree_gist` | **Pendente de execução** (sem Docker/psql neste ambiente) | Produção rejeita SQLite; compose pronto para uso |
| Stripe | Checkout, verificação de assinatura do webhook e idempotência (`webhook_events`) | **Não configurado** | Checkout responde 503 explícito; webhook responde 503 |
| SMTP | Envio real via `smtplib` (notificações e recuperação de senha) | **Não configurado** | Notificações ficam como `not_configured`; nenhum e-mail é simulado |
| WhatsApp Cloud API | Envio real via Graph API | **Não configurado** | Notificações de WhatsApp ficam como `not_configured` |
| Sentry | Inicialização opcional quando `SENTRY_DSN` existe | **Não configurado** | Apenas logs estruturados com `request_id` |

Detalhes e procedimentos de ativação em [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Banco de dados e migrações

- 24 tabelas: `users`, `refresh_tokens`, `password_reset_tokens`, `login_attempts`, `tenants`, `tenant_members`, `plans`, `subscriptions`, `subscription_payments`, `professionals`, `services`, `professional_services`, `business_hours`, `professional_schedules`, `schedule_blocks`, `customers`, `appointments`, `appointment_status_history`, `payments`, `expenses`, `notifications`, `audit_logs`, `platform_settings`, `webhook_events`.
- Dinheiro em centavos inteiros; datas em UTC (a API serializa com `Z`); regras de negócio usam o timezone da barbearia.
- Migração inicial versionada em `backend/migrations/versions/66bd6eb26592_initial_schema.py`:

```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m alembic current
```

Detalhes do modelo e do isolamento em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Deploy

Há duas opções documentadas em [`DEPLOYMENT.md`](DEPLOYMENT.md):

1. **Docker Compose** (`db` PostgreSQL 16 + `backend` FastAPI/Alembic + `frontend` Nginx), com healthchecks e volume persistente.
2. **Hospedagem gerenciada/VM**: backend com `uvicorn` atrás de proxy reverso TLS, PostgreSQL gerenciado, frontend estático (`frontend/dist`) em CDN/Nginx, `alembic upgrade head` no deploy.

Checklist mínimo de produção: `ENVIRONMENT=production`, `DATABASE_URL` PostgreSQL, `AUTO_CREATE_SCHEMA=false`, `JWT_SECRET` forte, `CORS_ORIGINS` restrito, HTTPS + `COOKIE_SECURE=true`, superadmin via CLI, backup/restauração testados e monitoramento configurado.

## Segurança

Ver [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md). Principais pontos: Argon2, refresh token opaco rotativo em cookie `httpOnly`, RBAC por rota, isolamento multi-tenant validado no backend, bloqueio de força bruta, rate limiting, CORS allowlist, CSP/headers de segurança, auditoria, LGPD (consentimentos, exportação e anonimização) e nenhum segredo commitado.

## Documentação

- [`docs/PROJECT_AUDIT.md`](docs/PROJECT_AUDIT.md) — auditoria do projeto legado e do que foi reconstruído
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — arquitetura, modelo de dados, fluxos e contratos
- [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md) — controles de segurança, vulnerabilidades corrigidas e riscos residuais
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — entregue, pendências e próximos passos
- [`docs/GIT_WORKFLOW.md`](docs/GIT_WORKFLOW.md) — estado do repositório, backup e fluxo de branches/commits/PR
- [`DEPLOYMENT.md`](DEPLOYMENT.md) — deploy, backup/restauração, integrações e operação

## Licença

Consulte [`LICENSE`](LICENSE).
