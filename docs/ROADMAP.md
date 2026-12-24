# Roadmap — BarbaFlow

## Status atual (entregue em código e verificado localmente)

### Backend
- [x] FastAPI + SQLAlchemy 2 + Pydantic v2 + pydantic-settings + Alembic
- [x] 24 tabelas com `tenant_id`, índices, constraints e migração inicial versionada
- [x] Autenticação Argon2 + JWT curto + refresh opaco rotativo em cookie `httpOnly`
- [x] Lockout, rate limiting (geral/auth/público), headers de segurança, CORS allowlist, request id, logs estruturados
- [x] Multi-tenancy validado em `tenant_members` + RBAC owner/manager/barber/superadmin
- [x] Hair shop settings, horários de funcionamento, expediente por profissional, bloqueios
- [x] Catálogo de serviços e profissionais + vínculo de serviços + limites de plano
- [x] Agenda: disponibilidade real, criação manual, ciclo de vida completo, histórico, edição, sobreposição bloqueada no banco
- [x] Página pública: dados, disponibilidade, booking em 7 etapas, gerenciamento seguro, edição, cancelamento, lookup com rotação de token
- [x] CRM de clientes: busca, histórico, exportação LGPD, anonimização
- [x] Financeiro: pagamentos, despesas, resumo, CSV com sanitização
- [x] Notificações: fila persistente, retry com backoff, status real dos provedores (`configured`/`not_configured`), SMTP e WhatsApp Cloud API implementados
- [x] Plataforma: estatísticas/MRR, tenants, planos, assinaturas, checkout Stripe, webhook idempotente, pagamentos manuais, usuários, auditoria, configurações
- [x] CLI: `init-db`, `seed-plans`, `create-superadmin`, `reset-password`, `import-legacy`, `seed-demo`, `process-notifications`, `send-reminders`
- [x] Health/readiness, Sentry opcional
- [x] Testes: 49 testes pytest passando; ruff sem achados

### Frontend
- [x] React 18 + TypeScript + Vite 6 + React Router 6 + Lucide
- [x] Design system preto/dourado/creme, fontes Inter/Manrope, responsivo mobile-first
- [x] Landing, login, esqueci/redefinir senha, privacidade
- [x] Página pública `/b/:slug` (wizard 7 etapas) e `/meus-agendamentos`
- [x] Painel da barbearia `/app` (10 telas) com RBAC na navegação e dados reais
- [x] Painel da plataforma `/plataforma` (7 telas)
- [x] Lint sem erros, `tsc --noEmit && vite build` OK
- [x] E2E Playwright/Chrome: 5 fluxos passando

### Deploy e documentação
- [x] `.gitignore`, `.env.example`, `.env.development.example`, `.dockerignore`
- [x] `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, `docker-compose.yml`
- [x] `DEPLOYMENT.md`, `README.md`, auditoria do projeto, arquitetura, auditoria de segurança, roadmap, fluxo Git

### Integrações externas
- [x] Código implementado para PostgreSQL/`psycopg`, Stripe, SMTP, WhatsApp Cloud API, Sentry
- [ ] **Execução real com credenciais/serviços** (não disponíveis neste ambiente): PostgreSQL em runtime (Docker/psql), Stripe sandbox, SMTP real, WhatsApp real, Sentry DSN. O sistema reporta explicitamente `not_configured`/503 sem credenciais.

## Pendências imediatas (pré-go-live)

1. **Validar PostgreSQL em runtime**: subir `docker compose`, rodar `alembic upgrade head`, confirmar `btree_gist` + constraint de exclusão de agenda, executar backup/restore de teste. (Código pronto, execução pendente.)
2. **Provisionar superadmin** no ambiente de produção via CLI/`SUPERADMIN_*` (nunca senha padrão).
3. **Ativar TLS/domínio** e definir `COOKIE_SECURE=true`, `CORS_ORIGINS`, `FRONTEND_URL`, `PUBLIC_BASE_URL`.
4. **Integrações**: configurar SMTP, WhatsApp Cloud API, Stripe (checkout + webhook assinado) e Sentry em staging, validar fluxos ponta a ponta e só então promover.
5. **Agendador de notificações**: configurar cron/worker (`process-notifications` a cada 5 min; `send-reminders` diário) ou evoluir para fila externa.
6. **CI/CD**: rodar em pipeline `ruff`, `pytest`, `npm run lint`, `npm run build`, Playwright e (idealmente) `pip-audit`/`npm audit`; deploy com migração como job separado.
7. **Git**: revisar alterações locais, commitar em branch e abrir PR; nunca force-push nem push automático não revisado.

## Próximos passos de produto (evolução)

### Curto prazo
- MFA (TOTP) para superadmin e owner.
- Worker/agendador dedicado para notificações (Celery/RQ/arq ou cron) e templates de mensagem por tenant.
- Envio automático do link de reset de senha quando SMTP ativo (já implementado) com testes de integração com servidor SMTP fake (ex.: MailHog/aiosmtpd).
- Rate limiting distribuído (Redis) para múltiplas réplicas e revogação de access token por `jti`.
- Convites de equipe (hoje o superadmin/owner cria/provisiona conforme fluxo atual; convite por e-mail é evolução).
- Upload de logo/avatar por tenant (storage S3/R2) — hoje a marca é textual/paleta.

### Médio prazo
- Comissões de profissionais e repasses automatizados a partir de pagamentos.
- Relatórios avançados (ocupação, retenção, ticket médio, no-show) e exportações adicionais.
- Pagamentos presenciais integrados (Pix/cartão via PSP) além do registro manual.
- Assinaturas recorrentes com portal do cliente Stripe e upgrade/downgrade self-service.
- Webhooks de saída e API pública para integrações de terceiros.
- Auditoria com retenção configurável e exportação.

### Longo prazo
- Aplicativo mobile (PWA primeiro; React Native depois) com push notifications.
- Marketplace/multi-unidades por tenant (redes de barbearias).
- IA de previsão de demanda e lembretes inteligentes (respeitando LGPD).
- Internacionalização (pt-BR/en/es) e multi-moeda.

## Critérios de pronto para produção

- [ ] PostgreSQL validado em staging com backup/restore testado.
- [ ] HTTPS + cookies `Secure` + CORS restrito + segredo forte em secret manager.
- [ ] Superadmin provisionado via CLI; credenciais de teste removidas.
- [ ] SMTP/WhatsApp/Stripe/Sentry configurados e validados (ou explicitamente aceitos como desabilitados).
- [ ] Worker/cron de notificações ativo.
- [ ] Testes backend, frontend e E2E verdes no CI.
- [ ] Plano de monitoramento/alertas e resposta a incidentes definido.
