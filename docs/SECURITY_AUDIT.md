# Auditoria de segurança — BarbaFlow

## 1. Sumário

A auditoria cobre o código legado (BarberUp) e a nova base (BarbaFlow). As vulnerabilidades críticas do legado foram eliminadas por reconstrução; os controles abaixo estão implementados e cobertos por testes automatizados (49 testes de backend, incluindo suíte dedicada de segurança e isolamento multi-tenant, + 5 fluxos E2E). Riscos residuais e itens que dependem de infraestrutura/credenciais estão listados com honestidade na seção 6.

## 2. Vulnerabilidades encontradas no legado e correção

| # | Vulnerabilidade (legado) | Severidade | Correção no BarbaFlow | Evidência / teste |
| --- | --- | --- | --- | --- |
| 1 | `SECRET_KEY` JWT hardcoded e público (`barberup-super-secret-key`) | **Crítica** | Segredo exclusivamente por ambiente; produção rejeita segredo ausente/curto/previsível; dev sem segredo usa valor efêmero aleatório com aviso; nunca há segredo em código | `test_production_config_rejects_sqlite_and_weak_secret`, `test_jwt_roundtrip_and_tamper_detection` |
| 2 | Rotas `/users` sem autenticação e registro público sem política de senha/limite | **Alta** | Rotas públicas de cadastro removidas; gestão de usuários apenas em `/api/platform/users` (superadmin); política de senha forte e blacklist; rate limit | `test_password_policy_rejects_weak_passwords`, `test_tenant_isolation.py` |
| 3 | Sem isolamento multi-tenant (produto novo) | **Crítica** | `X-Tenant-Id` validado contra `tenant_members` ativo; filtros por `tenant_id` em todas as consultas; recursos de outro tenant retornam 404; RBAC por rota | `tests/test_tenant_isolation.py` (4 testes), `tests/test_barber_panel.py` |
| 4 | Hash bcrypt legado via `passlib` sem upgrade | **Média** | Novos hashes em Argon2id (`pwdlib`); verificação aceita bcrypt legado e re-hash no login; importação controlada | `test_password_hash_is_argon2_and_verifies`, `test_legacy_bcrypt_hash_still_verifies` |
| 5 | JWT de 60 min sem refresh/revogação/logout | **Média** | Access JWT de 15 min com `jti`/`type`; refresh opaco rotativo em cookie `httpOnly` + `SameSite=lax` + `Secure` (config) restrito a `/api/auth`, armazenado só como SHA-256; revogação em logout, troca/reset de senha e rotação | `test_login_sets_httponly_refresh_cookie`, `test_refresh_rotation_revokes_previous_token`, `test_logout_revokes_refresh_token` |
| 6 | SQLite fixo e banco com hashes commitado | **Média** | `DATABASE_URL` por ambiente; produção rejeita SQLite e exige PostgreSQL; `.gitignore` bloqueia `*.db`; `barberup.db` legado não é usado em runtime | `test_production_config_rejects_sqlite_and_weak_secret` |
| 7 | Sem proteção contra força bruta / abuso | **Alta** | Lockout por e-mail (5 falhas em 15 min, configurável) somado a rate limit por IP (bucket `auth` e `general`); bucket público de 30/min por IP para criação pública e lookup | `test_brute_force_lockout_after_failures`, `test_rate_limit_returns_429_with_retry_after` |
| 8 | Sem headers de segurança, CORS ou tratamento de erros seguro | **Média** | Middleware com CSP restritiva, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS em produção HTTPS; CORS allowlist sem wildcard em produção; 500 genérico com `request_id` | `test_security_headers_and_request_id_propagation`, config validator |
| 9 | Sem auditoria/LGPD | **Alta** | `audit_logs` para ações sensíveis; consentimentos de e-mail/WhatsApp; exportação e anonimização de clientes; política de privacidade pública | `test_customer_anonymization_and_export`, `test_audit_log_only_shows_own_tenant` |
| 10 | Regras de negócio sem integridade (agenda/financeiro/planos) | **Alta** | Sobreposição impedida no banco (trigger SQLite; exclusion constraint PostgreSQL); pagamento só em atendimento concluído e limitado ao preço; limites de plano e assinatura validados no backend | `test_panel_manual_booking_lifecycle_and_overlap`, `concurrent_public_booking_only_one_wins`, `test_finance.py`, `test_platform.py` |
| 11 | Webhooks sem assinatura/idempotência | **Alta** | Stripe: HMAC SHA-256 com tolerance de 300s, comparação em tempo constante, idempotência por `(provider, event_id)` e `gateway_ref`; sem credenciais responde 503 | `tests/test_webhooks.py` |

## 3. Controles implementados na nova base

### Autenticação e sessão
- Senhas com Argon2id (`pwdlib.PasswordHash.recommended()`), nunca armazenadas em texto claro; hashes bcrypt legados suportados apenas para migração.
- Política de senha: mínimo configurável (padrão 8), maiúscula, minúscula, número, símbolo, blacklist e variedade mínima de caracteres.
- Login com mensagem genérica (não revela se e-mail existe), hash dummy para equalizar tempo em usuário inexistente, lockout por e-mail em janela deslizante.
- Access token JWT HS256 de curta duração (15 min), claims `sub`, `role`, `type=access`, `iat`, `exp`, `jti`; valida assinatura, expiração e tipo; verifica usuário ativo a cada requisição.
- Refresh token opaco (não JWT) de 48 bytes, só hash SHA-256 em banco, rotação a cada uso (detecção de reuso invalida o token usado), revogação em logout/reset/troca de senha, cookie `httpOnly`/`SameSite=lax`/`Secure`/path restrito.
- Access token no frontend fica apenas em memória (não em `localStorage`/`sessionStorage`), reduzindo superfície de XSS.
- Recuperação de senha: resposta genérica para não enumerar contas, token aleatório com hash e uso único, expiração curta; invalida sessões existentes ao redefinir. Sem SMTP configurado, nenhum e-mail é simulado.
- Reset administrativo por CLI (`reset-password`) como fallback operacional.

### Autorização e multi-tenancy
- `require_tenant()`: exige Bearer válido + `X-Tenant-Id` + vínculo ativo em `tenant_members` + tenant não suspenso. O frontend nunca é fonte de verdade do tenant.
- RBAC centralizado no backend: `owner`, `manager`, `barber`, `superadmin`. Rotas de plataforma exigem `platform_role == "superadmin"`, validado no token e recarregado do banco (`is_active` incluso).
- Verificação de pertencimento ao tenant em todos os recursos acessados por ID (serviços, profissionais, clientes, agendamentos, pagamentos, despesas, bloqueios, notificações); retorno 404 para não vazar existência (anti-IDOR).
- Superadmin não tem atalho para dados de negócio via rotas de barbearia.
- Tenant suspenso bloqueia painel e página pública; assinatura vencida bloqueia escritas mas mantém leitura conforme regra (`expired_trial_blocks_writes_but_not_reads`).

### Superfície pública
- Página pública expõe apenas dados necessários da barbearia (sem e-mails de usuários, IDs internos sensíveis ou configurações privadas).
- Consulta de agendamento por token seguro (armazenado como hash) ou por telefone + código de 8 caracteres; respostas 404 genéricas para telefone/código incorretos; token rotacionado a cada lookup (link antigo invalidado).
- Cancelamento público restrito a agendamentos ativos e dentro da janela mínima de antecedência; edição bloqueada em estados terminais.
- Agendamento concorrente: validação em transação + lock do profissional + constraint de exclusão/trigger no banco; conflito retorna 409.
- Rate limit específico para rotas públicas de escrita/lookup (30/min por IP).

### Proteção de dados e privacidade (LGPD)
- Consentimentos explícitos de e-mail e WhatsApp no agendamento e na edição.
- Exportação dos dados do cliente (owner/manager) e anonimização (owner) que remove dados pessoais e marca `anonymized_at`, preservando histórico financeiro/estatístico sem identificar a pessoa.
- Política de privacidade pública em `/privacidade`.
- Retenção de logs/auditoria: `audit_logs` guarda metadados necessários; não registra senhas, tokens nem segredos.
- Erros não expõem stack traces nem detalhes internos do banco ao cliente.

### Infra e aplicação
- Validação de configuração de produção: sem SQLite, `JWT_SECRET` forte, CORS sem `*`. `/docs`, `/redoc`, `/openapi.json` desabilitados em produção.
- CORS com allowlist explícita, métodos e headers permitidos (`Authorization`, `Content-Type`, `X-Tenant-Id`, `X-Request-ID`), credenciais habilitadas apenas para as origens listadas.
- Headers de segurança em todas as respostas (inclusive erros de rate limit e 500), CSP restritiva com `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, scripts apenas `'self'`.
- Rate limiting em memória por IP em três buckets (geral, auth, público); resposta 429 com `Retry-After`.
- Logs estruturados sem dados sensíveis, `X-Request-ID` para correlação; Sentry opcional (não inicializado sem DSN).
- Segredos apenas via ambiente; `.env.example` sem segredos reais; `.gitignore` ignora `.env`, `.env.*` (exceto exemplos), bancos e artefatos.
- CSV export com sanitização de células iniciadas por `= + - @` (mitiga CSV injection).
- Dependências fixadas por faixa de versão em `requirements.txt`/`package-lock.json`.

## 4. Cobertura de testes de segurança

- `tests/test_security.py` (9): Argon2, bcrypt legado, política de senha, JWT/tamper, tokens opacos/hash, normalização de telefone, slug, validação de produção, expiração.
- `tests/test_auth.py` (9): cookie `httpOnly`, credenciais inválidas/usuário desconhecido, lockout, rotação/revogação de refresh, logout, rotas protegidas, perfil, forgot/reset, troca de senha.
- `tests/test_tenant_isolation.py` (4): exigência/validação do header de tenant, 404 cross-tenant, bloqueio de owner em `/platform`, auditoria isolada.
- `tests/test_webhooks.py` (3): Stripe não configurado, assinatura + idempotência, checkout configurado (mock de gateway).
- `tests/test_platform.py` (6): limites de plano no backend, suspensão/reativação, trial expirado, status de usuários, Stripe não configurado explícito, estatísticas.
- `tests/test_finance.py` (4): pagamento só em atendimento concluído, fluxo financeiro/CSV, anonimização/exportação LGPD, dashboard.
- `tests/test_booking.py` (7): disponibilidade pública, criação, regras, manage/lookup/cancel, ciclo de vida manual + overlap, bloqueios, janela de cancelamento.
- `tests/test_barber_panel.py` (4): CRUD catálogo, profissionais/horários, configurações/notificações, booking concorrente.
- `tests/test_health.py` (3): health/readiness, headers/request id, rate limit 429.
- E2E Playwright (5): proteção de rotas/login, booking 7 etapas, agenda/status/pagamento, edição/cancelamento/lookup do cliente, painel superadmin.

## 5. Verificação executada

- `ruff check app tests` sem achados; `pytest` 49 passando.
- Teste manual de renderização do SPA pelo backend (`/`, `/app/agenda`, `/plataforma`, `/b/demo`, `/privacidade` retornam HTML com fallback).
- E2E com Chrome real em 5 fluxos (`5 passed`).

## 6. Riscos residuais e pendências (honestos)

| Item | Situação | Mitigação / próximo passo |
| --- | --- | --- |
| Rate limiter em memória por processo | Funciona em instância única; em múltiplas réplicas o limite é por réplica e zera em restart | Usar rate limit no proxy/WAF ou migrar para Redis/Upstash (roadmap) |
| Access token não revogável antes de expirar (~15 min) | JWT stateless por design; refresh é revogável | Janela curta de 15 min; para revogação imediata, adicionar denylist de `jti` ou sessions no banco (roadmap) |
| Ausência de MFA para superadmin | Não implementado | Recomendado para produção; roadmap |
| Sem proteção CSRF explícita nos endpoints de refresh/logout | Refresh cookie é `SameSite=lax`, `httpOnly`, path `/api/auth`; operações são POST sem efeito colateral sensível; access token fica em memória (não enviado automaticamente) | Monitorar; pode-se adicionar double-submit CSRF se necessário |
| CSP permite `style-src 'unsafe-inline'` | Necessário para estilos inline do React | Revisar para nonce/hash futuramente |
| PostgreSQL/Stripe/SMTP/WhatsApp/Sentry não validados com credenciais reais | Código implementado, sem execução real neste ambiente | Ativar em staging seguindo `DEPLOYMENT.md` e coletar evidências |
| `backend/barberup.db` legado ainda rastreado no Git | Contém hashes bcrypt de usuários de demonstração antigos, não usado pela aplicação | Remover do índice após período de migração, mantendo backup fora do Git |
| Dependências sem auditoria `pip-audit`/`npm audit` no CI | Não executado neste ambiente | Adicionar ao CI (roadmap) |
| Múltiplas réplicas do backend executando `alembic upgrade head` no compose | Risco de concorrência de migração | Em produção, rodar migração como job único antes do deploy (documentado em `DEPLOYMENT.md`) |

Nenhum desses riscos residuais é ocultado: os controles existentes são reais e testados, e as lacunas estão registradas com ação recomendada.
