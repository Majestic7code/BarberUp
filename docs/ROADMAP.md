# Roadmap — BarbaFlow

## Status atual (entregue em código e verificado localmente)

### Backend
- [x] FastAPI + SQLAlchemy 2 + Pydantic v2 + pydantic-settings + Alembic
- [x] 24 tabelas com `tenant_id`, índices, constraints e migrações versionadas (`66bd6eb26592`, `9b3f5c7d1a20`)
- [x] Autenticação Argon2 + JWT curto + refresh opaco rotativo em cookie `httpOnly`
- [x] Lockout, rate limiting (geral/auth/public-booking), headers de segurança, CORS allowlist, request id, logs estruturados
- [x] Multi-tenancy validado em `tenant_members` + RBAC owner/manager/barber/superadmin
- [x] Contas de cliente self-service (`/api/client/*`): cadastro, login, recuperação de senha, vínculo a `Customer`, agendamentos próprios, cancelamento/reagendamento com regras da barbearia
- [x] Central de notificações in-app (equipe e cliente) com contador de não lidas, marcar lida/todas e isolamento por usuário/tenant
- [x] E-mails transacionais via SMTP real (`smtplib`) com fila, retry/backoff, status `not_configured` sem SMTP, lembretes e redefinição de senha; teste com SMTP mockado
- [x] Remoção de checkout/Stripe/assinaturas SaaS e WhatsApp Cloud API (rotas, dependências, config, UI, consentimento ativo); dados legados preservados
- [x] Financeiro interno manual: recebidos, pendentes, despesas, lucro, CSV com sanitização, sem chamadas a gateway
- [x] Provisionamento inicial: `create-tenant-owner` (dono + barbearia + vínculo + horários padrão + auditoria, sem senha padrão) e `create-superadmin`
- [x] Catálogo de serviços e profissionais, horários, bloqueios, agenda com disponibilidade real e sobreposição bloqueada no banco
- [x] Página pública: dados, disponibilidade, booking em 7 etapas, gerenciamento seguro, edição, cancelamento, lookup com rotação de token
- [x] CRM de clientes: busca, histórico, exportação LGPD, anonimização
- [x] Plataforma: estatísticas (6 indicadores), tenants, usuários, auditoria, configurações — sem planos/assinaturas/checkout
- [x] CLI: `init-db`, `create-superadmin`, `create-tenant-owner`, `create-barber-access`, `reset-password`, `import-legacy`, `seed-demo`, `process-notifications`, `send-reminders`
- [x] Health/readiness, Sentry opcional
- [x] Revisão final: RBAC do barbeiro (próprios atendimentos/clientes/dashboard, sincronização ao desativar profissional), validação de nulos, rotação atômica de refresh, revogação de sessões, fila de e-mail isolada por tenant, configuração de produção endurecida, `pip-audit` limpo
- [x] Testes: **67 testes pytest passando**; ruff sem achados

### Frontend
- [x] React 18 + TypeScript + Vite 6 + React Router 7 + Lucide (`react-router-dom` 7.18.8+, `npm audit` 0 vulnerabilidades)
- [x] Design system preto/dourado/creme, fontes Inter/Manrope, responsivo mobile-first
- [x] Landing com dois caminhos separados (cliente / barbeiro) e dois blocos de recursos, redirecionando autenticados para sua área
- [x] Login da equipe (`/login`), login/cadastro/recuperação do cliente (`/cliente/login`, `/cliente/cadastro`), privacidade
- [x] Área do cliente `/cliente` (agendamentos, agendar, notificações)
- [x] Página pública `/b/:slug` (wizard 7 etapas) e `/meus-agendamentos`
- [x] Painel da barbearia `/app` (visão geral, agenda, serviços, profissionais, horários, clientes, financeiro, notificações com central/fila, configurações, auditoria) com RBAC na navegação e dados reais
- [x] Painel da plataforma `/plataforma` (visão geral, barbearias, usuários, auditoria, configurações)
- [x] Lint sem erros, `tsc --noEmit` sem erros, `vite build` OK
- [x] E2E Playwright/Chrome: **12 fluxos passando** (inclui cliente, barbeiro com agenda própria e bloqueio de páginas administrativas, dono, superadmin e isolamento entre duas barbearias)

### Deploy e documentação
- [x] `.gitignore`, `.env.example`, `.env.development.example`, `.dockerignore`
- [x] Scripts Windows `start-barbaflow.ps1` / `stop-barbaflow.ps1` e configuração local persistente `backend/.env` (fora do Git)
- [x] `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf` (X-Forwarded-For seguro), `docker-compose.yml` (cookies Secure/HTTPS por padrão)
- [x] `DEPLOYMENT.md`, `README.MD` (início rápido, guia do dia a dia, backup/restauração, solução de problemas), auditoria do projeto, arquitetura, auditoria de segurança, roadmap, fluxo Git

### Integrações externas
- [x] Código implementado para PostgreSQL/`psycopg`, SMTP real e Sentry
- [ ] **Execução real com credenciais/serviços** (não disponíveis neste ambiente): PostgreSQL em runtime (Docker/psql), SMTP real, Sentry DSN. O sistema reporta explicitamente `not_configured` sem credenciais.

## Pendências imediatas (pré-go-live)

1. **Validar PostgreSQL em runtime**: subir `docker compose`, rodar `alembic upgrade head` (incluindo `9b3f5c7d1a20`), confirmar `btree_gist` + constraint de exclusão de agenda, executar backup/restore de teste. (Código pronto, execução pendente.)
2. **Provisionar superadmin e primeiro dono/barbearia** no ambiente de produção via CLI (`create-superadmin`, `create-tenant-owner`, nunca senha padrão); logins de barbeiro via `create-barber-access` (limitação: sem tela de convite).
3. **Ativar TLS/domínio** e definir `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax`, `CORS_ORIGINS`/`FRONTEND_URL`/`PUBLIC_BASE_URL` em `https://` (exigidos pela validação de produção).
4. **Integrações**: configurar SMTP (e Sentry, se desejado) em staging, validar envio real, reset de senha, lembretes e fila ponta a ponta e só então promover.
5. **Agendador de notificações**: configurar cron/worker (`process-notifications` a cada 5 min; `send-reminders` diário) ou evoluir para fila externa.
6. **CI/CD**: rodar em pipeline `ruff`, `pytest`, `npm run lint`, `tsc --noEmit`, `npm run build`, Playwright e (idealmente) `pip-audit`/`npm audit`; deploy com migração como job separado.
7. **Git**: revisar alterações locais, commitar na branch `feat/gestao-sem-checkout-acesso-notificacoes` e abrir PR; nunca force-push nem push automático não revisado.

## Próximos passos de produto (evolução)

### Curto prazo
- MFA (TOTP) para superadmin e owner.
- Worker/agendador dedicado para notificações (Celery/RQ/arq ou cron) e templates de mensagem por tenant.
- Testes de integração com servidor SMTP fake (ex.: MailHog/aiosmtpd) além do mock atual.
- Rate limiting distribuído (Redis) para múltiplas réplicas e revogação de access token por `jti`.
- Convites de equipe por e-mail (hoje a equipe é criada pelo superadmin/CLI).
- Upload de logo/avatar por tenant (storage S3/R2).

### Médio prazo
- Comissões de profissionais e repasses a partir dos pagamentos manuais.
- Relatórios avançados (ocupação, retenção, ticket médio, no-show) e exportações adicionais.
- Notificações push/web e preferências granulares de comunicação por cliente.
- Auditoria com retenção configurável e exportação.
- Se um dia houver cobrança online, fazê-la como módulo isolado, opcional e auditado (hoje fora de escopo).

### Longo prazo
- Aplicativo mobile (PWA primeiro; React Native depois) com push notifications.
- Marketplace/multi-unidades por tenant (redes de barbearias).
- IA de previsão de demanda e lembretes inteligentes (respeitando LGPD).
- Internacionalização (pt-BR/en/es) e multi-moeda.

## Critérios de pronto para produção

- [ ] PostgreSQL validado em staging com backup/restore testado e migração `9b3f5c7d1a20` aplicada.
- [ ] HTTPS + cookies `Secure` + CORS restrito + segredo forte em secret manager.
- [ ] Superadmin e primeiro dono/barbearia provisionados via CLI; credenciais de teste removidas.
- [ ] SMTP (e Sentry, se usado) configurados e validados — ou explicitamente aceitos como desabilitados.
- [ ] Worker/cron de notificações ativo.
- [ ] Testes backend, frontend e E2E verdes no CI.
- [ ] Plano de monitoramento/alertas e resposta a incidentes definido.
