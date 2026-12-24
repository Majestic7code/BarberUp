# Auditoria do projeto legado e da reconstrução

## 1. Escopo e linha de base

- Repositório oficial: `https://github.com/Majestic7code/BarberUp.git` (backup pré-migração em `backups/BarberUp-pre-barbaflow-20261223-203816.zip`).
- Linha de base inspecionada: commits `4193f19` (Initial commit), `5f91ef6` (New Project) e `9f0d04f` (Atualização), branch `main`.
- Método: leitura do código rastreado pelo Git (`git show HEAD:...`), revisão de rotas, modelos, segurança e dependências; depois reconstrução completa e verificação com testes automatizados.
- Resultado: o "BarberUp" legado não era um SaaS nem um produto de barbearias — era um **protótipo mínimo de autenticação** (FastAPI + SQLAlchemy + SQLite) com três arquivos de rota e nenhum frontend. A reconstrução como BarbaFlow foi feita do zero sobre a mesma visão de domínio, reaproveitando apenas o que era seguro/útil.
- Entrega posterior nesta branch (`feat/gestao-sem-checkout-acesso-notificacoes`): remoção de checkout/Stripe/assinaturas SaaS e WhatsApp Cloud API, contas próprias de cliente, central de notificações in-app, e-mails transacionais via SMTP real e provisionamento do primeiro dono/barbearia via CLI (`create-tenant-owner`).

## 2. O que existia no legado

| Componente | Estado no legado |
| --- | --- |
| Backend | FastAPI com `main.py`, routers `health`, `auth`, `users` |
| Autenticação | Login com e-mail/senha retornando JWT; registro aberto em `POST /users/register`; `GET /users/` sem autenticação (`routes/users.py`) |
| Modelo | Uma única tabela `users` (id, name, email, password, created_at) |
| Banco | SQLite fixo `sqlite:///./barberup.db`; arquivo `barberup.db` com hashes commitado no Git |
| Senhas | `passlib` com bcrypt (`CryptContext(schemes=["bcrypt"])`) |
| JWT | `SECRET_KEY = "barberup-super-secret-key"` hardcoded; HS256; expiração de 60 min; função `create_acess_token` (erro de digitação) |
| Configuração | Nenhum `.env`/variável de ambiente; nenhum `.gitignore`; nenhum `.env.example` |
| Multi-tenant | Inexistente |
| Barbearia | Nenhum serviço, profissional, agenda, cliente, financeiro ou notificação |
| Frontend | Inexistente (o repositório tem apenas `README.MD` vazio, `LICENSE`, `.gitattributes`) |
| Testes | Nenhum |
| Documentação | Nenhuma (README vazio) |
| Deploy | Nenhum Dockerfile, compose, proxy ou migração |

### Achados de auditoria do legado

| # | Achado | Severidade | Evidência | Resolução no BarbaFlow |
| --- | --- | --- | --- | --- |
| 1 | Segredo JWT hardcoded e público no Git | **Crítica** | `backend/app/security/jwt.py`: `SECRET_KEY = "barberup-super-secret-key"` | `JWT_SECRET` somente por ambiente; em produção exige ≥ 32 caracteres aleatórios, rejeita valores com `dev`/`change`, sem fallback silencioso; em dev gera segredo efêmero e avisa |
| 2 | Registro de usuário sem autenticação, sem política de senha e sem verificação de e-mail/limite | **Alta** | `POST /users/register`, `schemas/user.py` | Cadastro público de equipe removido; único cadastro público é o de **cliente** (`/api/client/register`), restrito a `platform_role="user"` sem vínculo de equipe; senha com política forte (mínimo 8, maiúscula, minúscula, número, símbolo, blacklist e diversidade) e rate limit |
| 3 | Rotas de usuários sem autenticação/autorização | **Alta** | `backend/routes/users.py` (`GET /users/` retornando usuários) | Todas as rotas de plataforma exigem `superadmin`; rotas de barbearia exigem sessão + vínculo na `tenant_members` + RBAC por papel; área do cliente exige `require_client` |
| 4 | Senha com `passlib`/bcrypt (sem problema criptográfico grave, mas bcrypt é mais antigo e passlib está sem manutenção ativa) | **Média** | `app/security/password.py` | Argon2 (`pwdlib[argon2]`) para novos hashes; hashes bcrypt legados continuam válidos e são convertidos no próximo login; `import-legacy` reimporta usuários do `barberup.db` |
| 5 | Expiração longa do access token, sem refresh/rotação/revogação, sem logout | **Média** | `ACCESS_TOKEN_EXPIRE_MINUTES = 60`; sem refresh token | Access token de 15 min em memória no frontend; refresh token opaco (SHA-256 em banco) em cookie `httpOnly`/`SameSite=lax`, path `/api/auth`, com rotação a cada refresh, revogação em logout/troca de senha/reset |
| 6 | SQLite fixo e banco com hashes de usuários versionado | **Média** | `database/connection.py`, `backend/barberup.db` | `DATABASE_URL` configurável; PostgreSQL obrigatório em produção (config rejeita SQLite); SQLite apenas dev/testes; `.gitignore` cobre `*.db` novos. O `barberup.db` legado permanece rastreado apenas como insumo de importação, sem ser usado pela aplicação |
| 7 | Sem proteção de força bruta, rate limiting, lockout ou headers de segurança/CORS | **Alta** | Inexistente | Rate limiting global/auth/public-booking, lockout progressivo por e-mail (5 falhas/15 min configurável), headers CSP/X-Frame-Options/Referrer-Policy/Permissions-Policy/COOP/HSTS, CORS por allowlist |
| 8 | Sem multi-tenancy nem isolamento de dados | **Crítica (para SaaS)** | O projeto não tinha o conceito | `tenant_id` em todas as tabelas de negócio, resolução de tenant por `X-Tenant-Id` validada em `tenant_members`, checagens de ownership em todos os recursos e na área do cliente (testes de isolamento entre tenants e entre clientes) |
| 9 | Sem auditoria de ações sensíveis e sem LGPD | **Alta** | Inexistente | `audit_logs` por tenant/plataforma; consentimento de e-mail no agendamento; exportação e anonimização de dados do cliente; política de privacidade pública |
| 10 | Sem health/readiness, logs estruturados ou observabilidade | **Média** | `routes/health.py` era um stub | `/health` e `/health/ready` (com checagem de banco), logs JSON estruturados com `request_id`, Sentry opcional por DSN |
| 11 | Nenhuma validação de integridade de agenda, financeiro ou limites | **Alta (produto)** | Inexistente | Trilha de status de agendamentos, bloqueio de sobreposição no banco (trigger SQLite / exclusion constraint PostgreSQL `btree_gist`), pagamentos manuais só em atendimento concluído e limitados ao valor |
| 12 | Erro de digitação e acoplamento | **Baixa** | `create_acess_token`, imports cruzados (`services` vs `app.services`) | Reestruturação em camadas `app/core`, `app/db`, `app/schemas`, `app/services`, `app/api/routes` |

> Observação: o `backend/barberup.db` legado está rastreado no histórico desde os commits originais. Ele contém hashes bcrypt de usuários de teste (`paiva/levi@example.com`, `string/levi@email.com`). Não foi usado como banco de produção. Recomenda-se, em um próximo ciclo, removê-lo do Git (com backup) após a importação definitiva, pois bancos não devem ser versionados.

## 3. O que foi reaproveitado

- **Domínio e visão de produto:** autenticação de usuários para barbearias, evoluída para SaaS multi-tenant com agendamento online.
- **Stack base:** FastAPI + SQLAlchemy + Pydantic, atualizada para SQLAlchemy 2, Pydantic v2/pydantic-settings, PyJWT, Alembic e `psycopg`.
- **Usuários legados:** comando `import-legacy` lê `backend/barberup.db` e importa os usuários (hash bcrypt preservado e aceito no login, convertido para Argon2 no primeiro acesso bem-sucedido).
- **Endpoint de saúde:** conceito mantido e ampliado (`/health`, `/health/ready`).
- **Licença e histórico Git:** preservados; nenhum force-push.

## 4. O que foi reconstruído do zero

- Backend completo: modelo de dados com **24 tabelas da aplicação** (+ `alembic_version`), migrações Alembic versionadas (`66bd6eb26592` inicial + `9b3f5c7d1a20` contas de cliente/notificações in-app), autenticação com refresh rotativo e revogável, RBAC por papel (barbeiro limitado aos próprios atendimentos/clientes), isolamento multi-tenant, agenda, disponibilidade, booking público concorrente, CRM/LGPD, financeiro manual, relatórios CSV, notificações in-app + SMTP com fila/retry por tenant, contas de cliente self-service, auditoria, CLI administrativa (`create-tenant-owner`, `create-barber-access`, etc.).
- Remoção deliberada de escopo: checkout/Stripe/assinaturas SaaS e WhatsApp Cloud API foram retirados de rotas, dependências, configuração, UI e testes. Tabelas/colunas legadas (`plans`, `subscriptions`, `subscription_payments`, `webhook_events`, `tenants.whatsapp`, `customers.consent_whatsapp`) permanecem apenas para preservar dados, sem leitura/escrita pela aplicação.
- Frontend completo em React 18 + TypeScript + Vite 6 (design system preto/dourado, responsivo mobile-first): landing com dois caminhos (cliente/barbeiro), login da equipe, login/cadastro/recuperação do cliente, área do cliente `/cliente` (agendamentos, agendar, notificações), privacidade, página pública `/b/:slug` com wizard de 7 etapas, gerenciamento `/meus-agendamentos`, painel da barbearia `/app/*` e painel da plataforma `/plataforma/*` sem planos/assinaturas.
- Testes: **67 testes de backend** (pytest) + **12 fluxos E2E** (Playwright/Chrome, incluindo isolamento entre duas barbearias).
- Operação local: scripts `start-barbaflow.ps1`/`stop-barbaflow.ps1`, `backend/.env` persistente (fora do Git), `backend/data/barbaflow.db` preservado e backup SQLite validado (`backup-20261224-180259.db`).
- Deploy e documentação: Dockerfiles, `docker-compose.yml`, `nginx.conf`, `.env.example`, `DEPLOYMENT.md`, `README.MD` e documentos em `docs/`.

## 5. Verificações executadas neste ambiente

| Verificação | Resultado |
| --- | --- |
| `backend/.venv/Scripts/ruff.exe check app tests` | `All checks passed!` |
| `backend/.venv/Scripts/python.exe -m pytest -o addopts="" -q` | **67 passed** |
| `backend/.venv/Scripts/python.exe -m pip_audit` | **No known vulnerabilities found** (após `pytest` 9.2.0) |
| `backend`: `alembic upgrade head` / `current` (SQLite, banco de verificação) e roundtrip `upgrade → downgrade → upgrade` de `9b3f5c7d1a20` | Migração aplicada e reversível em SQLite |
| `frontend`: `npm.cmd run lint` | 0 erros |
| `frontend`: `npm.cmd exec tsc -- --noEmit` | 0 erros |
| `frontend`: `npm.cmd run build` | Build concluído |
| `frontend`: `npm.cmd audit` | **0 vulnerabilities** (após `react-router-dom` 7.18.8+) |
| `frontend`: `npm.cmd run test:e2e` | **12 passed** (Chrome, inclui isolamento entre barbearias) |
| `start-barbaflow.ps1` / `stop-barbaflow.ps1` + `backend/.env` | Início, parada e reinício OK; dono/tenant originais preservados; `integrity_check=ok` |
| PostgreSQL/Docker/SMTP real/Sentry | **Não executados** neste ambiente (sem serviços/credenciais) |

## 6. Conclusão

O legado tinha valor apenas como esqueleto de autenticação e inspiração de nome/domínio; os riscos críticos (segredo JWT público, rotas abertas, ausência de isolamento multi-tenant) inviabilizavam qualquer uso real. O BarbaFlow substitui integralmente esse esqueleto com arquitetura de produção, mantendo compatibilidade de importação dos usuários legados e histórico do Git. As pendências reais são exclusivamente de ativação/validação de infraestrutura e credenciais externas, detalhadas em [`ROADMAP.md`](ROADMAP.md) e [`DEPLOYMENT.md`](../DEPLOYMENT.md).
