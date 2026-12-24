# BarbaFlow

SaaS multi-tenant de gestão e agendamento online para barbearias. Reúne página pública de agendamento, **conta própria de cliente**, painel completo da barbearia (agenda, serviços, profissionais, clientes, financeiro e notificações) e painel de administração da plataforma (barbearias, usuários, auditoria e configurações).

> **Escopo atual:** não há checkout, cobrança online, assinaturas SaaS, pagamentos por gateway nem integração com WhatsApp. O controle financeiro é interno e manual, feito dentro do painel da barbearia (valores, forma de pagamento, recebidos, pendentes, despesas, lucro e CSV). As **notificações internas (in-app)** funcionam sempre; os **e-mails transacionais** usam SMTP real e, sem SMTP configurado, ficam registrados como `not_configured` — nada é simulado.
>
> **Estado:** aplicação completa em código, com backend, frontend, migrações, testes e documentação. PostgreSQL em runtime, SMTP real e Sentry **não foram executados com credenciais/serviços reais** neste ambiente; o que foi validado localmente está em [Testes e qualidade](#testes-e-qualidade).

## Sumário

- [Stack](#stack)
- [Funcionalidades](#funcionalidades)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Começando localmente](#começando-localmente)
- [Primeiro dono e barbearia (CLI)](#primeiro-dono-e-barbearia-cli)
- [Conta de cliente](#conta-de-cliente)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [CLI administrativa](#cli-administrativa)
- [Notificações e SMTP](#notificações-e-smtp)
- [Testes e qualidade](#testes-e-qualidade)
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

### Landing e entrada
- Landing com dois caminhos visuais e separados: **“Sou cliente — Agendar atendimento”** (clientes encontram barbearia, agendam, consultam seus horários e acessam a conta) e **“Sou barbeiro — Acessar minha barbearia”** (equipe acessa o painel). Usuário autenticado é redirecionado automaticamente para a sua área (`/cliente`, `/app` ou `/plataforma`).
- Login da equipe em `/login` → `/app` (dono, gerente, barbeiro) ou `/plataforma` (superadmin). Não existe cadastro público de administrador/equipe.
- Recuperação e redefinição de senha em `/forgot-password` e `/redefinir-senha` (link enviado por SMTP; fallback operacional por CLI).

### Área do cliente (`/cliente`)
- Cadastro self-service em `/cliente/cadastro` (nome, e-mail, telefone, senha forte), login em `/cliente/login`, recuperação de senha.
- Conta de cliente vinculada aos registros de `Customer` por barbearia (`customers.user_id`), sem criar vínculo de equipe nem papel administrativo.
- `/cliente`: próximos agendamentos, histórico, barbearias vinculadas, cancelamento e reagendamento respeitando as regras da barbearia (status ativo, `allow_customer_cancel`, `cancellation_min_hours`).
- `/cliente/agendar`: busca de barbearias, seleção de serviço, profissional, data e horário, confirmação e comprovante com código.
- `/cliente/notificacoes`: central in-app com confirmação, cancelamento, alteração de horário e lembretes, contador de não lidas, marcar como lida e marcar todas.
- Isolamento no backend: um cliente só acessa os próprios agendamentos e notificações (IDs de terceiros retornam 404). Token de cliente não acessa rotas `/api/barber/*`.

### Página pública e gerenciamento por código
- Página pública por barbearia em `/b/:slug` com agendamento em **7 etapas**: serviço → profissional → data → horário → dados pessoais/consentimento de e-mail → revisão → confirmação.
- Consentimento explícito de e-mail (`consent_email`); não há consentimento nem envio por WhatsApp.
- Confirmação gera **código de referência** e **link seguro** de gerenciamento (`/meus-agendamentos?token=...`).
- Consulta por telefone + código, edição de dados/consentimentos e cancelamento online dentro do prazo configurado pela barbearia, com rotação de token a cada consulta.

### Painel da barbearia (`/app`)
- **Visão geral:** indicadores do dia, próximos atendimentos, período e atalhos.
- **Agenda:** visualizações dia/semana/mês/lista, filtros por profissional, status e busca; criação manual, reagendamento, histórico, mudança de status (confirmar, iniciar, concluir, cancelar, no-show) e registro de pagamento no detalhe do atendimento.
- **Serviços, profissionais e horários:** CRUD de serviços, profissionais + vínculo de serviços, horários de funcionamento e expediente por profissional, bloqueios de agenda.
- **Clientes (CRM + LGPD):** busca, cadastro, edição, consentimento de e-mail, histórico, exportação de dados e anonimização.
- **Financeiro (controle interno):** recebidos, pendentes, despesas e lucro estimado; lançamento/edição/remoção de pagamentos e despesas; relatório CSV. Nenhum lançamento dispara cobrança, transação ou chamada a gateway.
- **Notificações:** central in-app da equipe (todos os papéis), histórico real de avisos in-app e e-mails, status do SMTP, fila, processamento e geração de lembretes (dono/gerente).
- **Configurações:** dados da barbearia, regras de agendamento e timezone.
- **Auditoria:** trilha de ações da barbearia (restrita ao proprietário).
- Permissões por papel (`owner`, `manager`, `barber`): o backend aplica RBAC em todas as rotas; itens restritos são ocultados na navegação.

### Plataforma (`/plataforma`, somente superadmin)
- Indicadores globais (barbearias, ativas, suspensas, usuários, clientes, agendamentos), barbearias (criação com proprietário, edição, suspensão/reativação), usuários (ativar/desativar), auditoria global e configurações da plataforma.
- Sem planos, assinaturas, checkout ou cobrança SaaS nesta fase.
- Superadmin inicial é provisionado **apenas via CLI**, sem senha padrão hardcoded.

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
│  │  ├─ api/routes/      # auth, client, platform, barber, barber_catalog, appointments,
│  │  │                   # finance, barber_notifications, public, health
│  │  ├─ core/            # config, security, rate_limit, logging, timeutils
│  │  ├─ db/              # base, models (24 tabelas, inclui legado preservado), session
│  │  ├─ schemas/         # contratos Pydantic (inclui client.py)
│  │  ├─ services/        # booking, billing, notifications, audit, helpers
│  │  ├─ cli.py           # comandos administrativos
│  │  └─ main.py          # app FastAPI, middlewares, SPA opcional
│  ├─ migrations/         # Alembic (inicial + 9b3f5c7d1a20 contas de cliente/in-app)
│  ├─ tests/              # 59 testes (unitários, integração, segurança, isolamento)
│  ├─ Dockerfile
│  ├─ requirements.txt / requirements-dev.txt / pyproject.toml
│  └─ barberup.db         # banco legado preservado apenas para importação (não usar em produção)
├─ frontend/
│  ├─ src/                # landing, área do cliente, painel da barbearia, plataforma
│  ├─ e2e/                # 11 fluxos Playwright + script de seed/servidor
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
# Provisiona uma barbearia real já com dono (recomendado; sem senha padrão):
.\.venv\Scripts\python.exe -m app.cli create-tenant-owner `
  --shop-name "Minha Barbearia" --slug minha-barbearia `
  --owner-name "Nome do Dono" --owner-email "dono@minhabarbearia.com" `
  --owner-password "SuaSenha#Forte123"
# Opcional para demonstração com dados de exemplo (inclui dono e barbeiro demo):
.\.venv\Scripts\python.exe -m app.cli seed-demo --slug demo --name "Barbearia BarbaFlow Demo" --email "dono@demo.barbaflow.com" --password "SuaSenha#Forte123"

.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

- API: `http://127.0.0.1:8000` · documentação interativa (apenas fora de produção): `http://127.0.0.1:8000/docs`
- Health: `GET /health` · Readiness: `GET /health/ready` · equivalentes em `/api/health` e `/api/health/ready`
- O `seed-demo` gera uma barbearia com serviços, profissionais, horários, clientes, lançamentos financeiros e uma conta de barbeiro demo (`--barber-email`, padrão `barbeiro@demo.barbaflow.local`). Se `--password` não for informado, uma senha aleatória é gerada e exibida na saída. Use apenas em desenvolvimento.

### 2. Frontend

```powershell
cd frontend
npm install
npm run dev
```

- App: `http://localhost:5173` (proxy `/api` → `http://127.0.0.1:8000`, configurado em `vite.config.ts`)
- Landing: `/` · Área do cliente: `/cliente` (login `/cliente/login`, cadastro `/cliente/cadastro`)
- Página pública de exemplo: `/b/demo`
- Login da equipe: `/login` → `/app` · Superadmin: `/login` → `/plataforma`

### 3. Build de produção (single-origin opcional)

```powershell
cd frontend
npm run build          # gera frontend/dist
cd ..\backend
# Com ENVIRONMENT=production e PostgreSQL configurado, o FastAPI serve o SPA automaticamente se frontend/dist existir
```

O caminho do build pode ser alterado por `FRONTEND_DIST`. No `docker-compose.yml` o frontend é servido por Nginx e faz proxy de `/api` para o backend.

## Primeiro dono e barbearia (CLI)

A partir de `backend/`, com a venv:

```powershell
.\.venv\Scripts\python.exe -m app.cli create-tenant-owner `
  --shop-name "Barbearia Central" `
  --slug barbearia-central `
  --owner-name "João da Silva" `
  --owner-email "joao@barbeariacentral.com" `
  --owner-password "SenhaForte#Unica123"
```

- Obrigatórios: `--shop-name`, `--slug` (letras minúsculas, números e hífens, 2–70 caracteres), `--owner-name`, `--owner-email` e senha via `--owner-password` ou variável `BARBAFLOW_OWNER_PASSWORD` (nunca há senha padrão no código).
- Opcionais: `--owner-phone`, `--shop-email`, `--phone`, `--city`, `--state`, `--timezone` (padrão `America/Sao_Paulo`), `--description`.
- Cria, na mesma transação, o usuário dono, a barbearia, horários padrão de funcionamento e o vínculo `owner`; registra auditoria `tenant.owner_provisioned`. E-mail ou slug duplicados retornam erro (código de saída 2).
- A saída mostra a URL pública (`/b/<slug>`) e orienta o acesso em `/login`; a senha não é reimpressa.
- Superadmin continua separado: `python -m app.cli create-superadmin --email ... --password ... --name ...`.

## Conta de cliente

- O cliente cria a própria conta em `/cliente/cadastro` (nome, e-mail, telefone, senha) ou agenda publicamente em `/b/:slug` e depois vincula a conta ao agendar autenticado.
- O vínculo é feito por `customers.user_id` (mesma barbearia) ou por telefone já existente na barbearia; se o telefone já pertencer a outro usuário, a API responde 409. Contas públicas nunca recebem papel de equipe/superadmin.
- No primeiro agendamento autenticado, o backend cria/localiza o `Customer`, vincula `user_id`, marca `source="client"` e emite notificações transacionais. O cliente acompanha tudo em `/cliente` e `/cliente/notificacoes`.
- Acesso da equipe (dono, gerente, barbeiro) é criado pelo provisionamento/plataforma; não existe cadastro público de equipe.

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
| Provisionamento CLI | `SUPERADMIN_EMAIL`/`SUPERADMIN_PASSWORD`, `BARBAFLOW_OWNER_PASSWORD` | Alternativas às flags da CLI; nunca versionar valores reais |
| Observabilidade | `SENTRY_DSN` | Opcional; sem DSN o Sentry não é inicializado |

Não existem variáveis de Stripe, checkout ou WhatsApp. Nunca comite `.env`; em produção injete segredos pelo gerenciador de segredos do ambiente.

## CLI administrativa

Executada de `backend/` com a venv ativa (`python -m app.cli <comando>`):

| Comando | Descrição |
| --- | --- |
| `init-db` | Cria tabelas e proteções de integridade (uso em desenvolvimento) |
| `create-tenant-owner --shop-name --slug --owner-name --owner-email [--owner-password]` | Provisiona a primeira conta de dono e a barbearia (sem senha padrão) |
| `create-superadmin --email --password --name` | Provisiona/atualiza um superadmin; sem senha padrão |
| `reset-password --email --password` | Redefine a senha de um usuário (fallback quando SMTP não está configurado) |
| `import-legacy --path backend/barberup.db` | Importa usuários do banco legado BarberUp preservando hashes bcrypt (convertidos no próximo login) |
| `seed-demo --slug --name --owner-name --email --password [--barber-email]` | Cria barbearia de demonstração com dados reais de exemplo (somente desenvolvimento) |
| `send-reminders` | Enfileira lembretes dos atendimentos das próximas 24h |
| `process-notifications` | Processa a fila de e-mails pendentes (envia somente se SMTP configurado) |

## Notificações e SMTP

- **Central in-app:** todo novo agendamento gera um alerta in-app para cada membro ativo da equipe (dono, gerente, barbeiro). Confirmação, cancelamento, reagendamento e lembretes geram avisos in-app para o cliente vinculado à conta. Funciona independentemente do SMTP.
- **E-mail real via SMTP:** `SMTP_HOST` + `SMTP_FROM` habilitam o envio (`SMTP_USE_TLS=true` usa STARTTLS; login opcional com `SMTP_USER`/`SMTP_PASSWORD`). Eventos transacionais (`booking_confirmed`, `booking_cancelled`, `booking_rescheduled`, `password_reset`) são enviados mesmo sem consentimento de marketing; `booking_created`/`booking_reminder` exigem `consent_email`. O e-mail do novo agendamento vai para o e-mail público da barbearia, se cadastrado.
- **Sem SMTP:** cada registro de e-mail nasce com status `not_configured`; nenhum envio é simulado. A central in-app continua registrando status `delivered`.
- **Fila e testes:** em `/app/notificacoes` (dono/gerente, aba “Envios e fila”) ou via `GET /api/barber/notifications/status`, `POST /api/barber/notifications/process`, `POST /api/barber/notifications/reminders`, além da CLI `process-notifications`/`send-reminders`. O status só vira `sent` após `smtplib.SMTP.send_message` real; falhas incrementam `attempts`, guardam `last_error` e aplicam backoff (`2**attempts` minutos) até `max_attempts` (`failed`).
- **Como testar SMTP localmente:** configure as variáveis `SMTP_*` (por exemplo um servidor de testes como MailHog/aiosmtpd em `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_USE_TLS=false`, `SMTP_FROM=no-reply@seudominio.test`), reinicie o backend, agende ou gere lembretes e clique em “Processar fila”. O e-mail deve aparecer no servidor de teste e o status mudar para “Enviado”.

## Testes e qualidade

```powershell
# Backend (em backend/)
.\.venv\Scripts\ruff.exe check app tests
.\.venv\Scripts\python.exe -m pytest -q

# Frontend (em frontend/)
npm.cmd run lint
npm.cmd exec tsc -- --noEmit
npm.cmd run build
npm.cmd run test:e2e
```

Resultados reais desta entrega neste ambiente (Windows, SQLite, sem serviços externos):

- **Backend:** `ruff` sem achados e **59 testes passando** (autenticação, segurança, isolamento entre tenants, agendamento público, painel, financeiro, contas de cliente, notificações in-app/SMTP, provisionamento inicial, ausência de rotas/chamadas de checkout e WhatsApp, health).
- **Frontend:** ESLint sem erros, `tsc --noEmit` sem erros e `vite build` concluindo.
- **E2E (Playwright/Chrome):** **11 fluxos passando** — landing com dois caminhos, proteção de rotas/retorno pós-login, agendamento público em 7 etapas, agenda/status/pagamento no painel do dono, edição/cancelamento/consulta por código, cadastro de cliente e isolamento de área, login/agendamento/notificações/cancelamento do cliente, separação de logins cliente/equipe, barbeiro com permissões restritas e central in-app, fila de notificações com SMTP não configurado e painel superadmin. O `playwright.config.ts` sobe backend e frontend automaticamente, recriando `backend/data/e2e.db` com dados de teste. Requer portas `8000` e `5173` livres e `backend/.venv` instalada.

## Integrações e status real

| Integração | Código | Status neste ambiente | Comportamento sem credenciais |
| --- | --- | --- | --- |
| PostgreSQL | SQLAlchemy 2 + `psycopg` + Alembic + `docker-compose.yml` + constraint `btree_gist` | **Pendente de execução** (sem Docker/psql neste ambiente) | Produção rejeita SQLite; compose pronto para uso |
| SMTP | Envio real via `smtplib` (notificações e recuperação de senha) | **Não configurado** | E-mails ficam como `not_configured`; central in-app segue funcionando; nenhum e-mail é simulado |
| Sentry | Inicialização opcional quando `SENTRY_DSN` existe | **Não configurado** | Apenas logs estruturados com `request_id` |

Não há integração de pagamentos/checkout nem de WhatsApp no código atual. Detalhes e procedimentos de ativação em [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Banco de dados e migrações

- 24 tabelas: `users`, `refresh_tokens`, `password_reset_tokens`, `login_attempts`, `tenants`, `tenant_members`, `plans`, `subscriptions`, `subscription_payments`, `professionals`, `services`, `professional_services`, `business_hours`, `professional_schedules`, `schedule_blocks`, `customers`, `appointments`, `appointment_status_history`, `payments`, `expenses`, `notifications`, `audit_logs`, `platform_settings`, `webhook_events`.
- Tabelas/colunas legadas (`plans`, `subscriptions`, `subscription_payments`, `webhook_events`, `tenants.whatsapp`, `customers.consent_whatsapp`) permanecem apenas para **preservar dados existentes**; o código da aplicação não as lê, escreve ou expõe.
- Migrações versionadas:
  - `66bd6eb26592_initial_schema.py` — schema inicial.
  - `9b3f5c7d1a20_client_accounts_and_in_app_notifications.py` — adiciona `customers.user_id` (FK para `users.id`, `ON DELETE SET NULL`, único por tenant), `customers.consent_email` (padrão `true`) e `notifications.user_id`/`read_at` + índice de leitura; reversível em `alembic downgrade -1`.
- Dinheiro em centavos inteiros; datas em UTC naive (a API serializa com `Z`); regras de negócio usam o timezone da barbearia.

```powershell
cd backend
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m alembic current
# rollback da última migração (somente com backup/janela de manutenção):
.\.venv\Scripts\python.exe -m alembic downgrade -1
```

Detalhes do modelo e do isolamento em [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Deploy

Há duas opções documentadas em [`DEPLOYMENT.md`](DEPLOYMENT.md):

1. **Docker Compose** (`db` PostgreSQL 16 + `backend` FastAPI/Alembic + `frontend` Nginx), com healthchecks e volume persistente.
2. **Hospedagem gerenciada/VM**: backend com `uvicorn` atrás de proxy reverso TLS, PostgreSQL gerenciado, frontend estático (`frontend/dist`) em CDN/Nginx, `alembic upgrade head` no deploy.

Checklist mínimo de produção: `ENVIRONMENT=production`, `DATABASE_URL` PostgreSQL, `AUTO_CREATE_SCHEMA=false`, `JWT_SECRET` forte, `CORS_ORIGINS` restrito, HTTPS + `COOKIE_SECURE=true`, superadmin e primeiro dono/barbearia via CLI, backup/restauração testados, SMTP configurado (se e-mails forem desejados) e monitoramento configurado.

## Segurança

Ver [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md). Principais pontos: Argon2, refresh token opaco rotativo em cookie `httpOnly`, RBAC por rota, separação entre conta de cliente e equipe, isolamento multi-tenant validado no backend, bloqueio de força bruta, rate limiting, CORS allowlist, CSP/headers de segurança, auditoria, LGPD (consentimento de e-mail, exportação e anonimização) e nenhum segredo commitado.

## Documentação

- [`docs/PROJECT_AUDIT.md`](docs/PROJECT_AUDIT.md) — auditoria do projeto legado e do que foi reconstruído
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — arquitetura, modelo de dados, fluxos e contratos
- [`docs/SECURITY_AUDIT.md`](docs/SECURITY_AUDIT.md) — controles de segurança, vulnerabilidades corrigidas e riscos residuais
- [`docs/ROADMAP.md`](docs/ROADMAP.md) — entregue, pendências e próximos passos
- [`docs/GIT_WORKFLOW.md`](docs/GIT_WORKFLOW.md) — estado do repositório, backup e fluxo de branches/commits/PR
- [`DEPLOYMENT.md`](DEPLOYMENT.md) — deploy, backup/restauração, integrações e operação

## Licença

Consulte [`LICENSE`](LICENSE).
