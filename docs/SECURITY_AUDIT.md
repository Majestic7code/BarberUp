# Auditoria de segurança — BarbaFlow

## 1. Sumário

A auditoria cobre o código legado (BarberUp) e a nova base (BarbaFlow), incluindo a entrega de **contas de cliente, central in-app, SMTP real e remoção de checkout/WhatsApp** e a **revisão final** (scripts Windows, configuração persistente, RBAC do barbeiro, endurecimento de sessão/produção e auditoria de dependências). Os controles abaixo estão implementados e cobertos por testes automatizados (**67 testes de backend**, incluindo suítes dedicadas de segurança, isolamento multi-tenant, contas de cliente, notificações, provisionamento e revisão final, + **12 fluxos E2E**, incluindo isolamento entre duas barbearias). Riscos residuais e itens que dependem de infraestrutura/credenciais estão listados com honestidade na seção 6.

## 2. Vulnerabilidades encontradas no legado e correção

| # | Vulnerabilidade (legado) | Severidade | Correção no BarbaFlow | Evidência / teste |
| --- | --- | --- | --- | --- |
| 1 | `SECRET_KEY` JWT hardcoded e público (`barberup-super-secret-key`) | **Crítica** | Segredo exclusivamente por ambiente; produção rejeita segredo ausente/curto/previsível; dev sem segredo usa valor efêmero aleatório com aviso; nunca há segredo em código | `test_production_config_rejects_sqlite_and_weak_secret`, `test_jwt_roundtrip_and_tamper_detection` |
| 2 | Rotas `/users` sem autenticação e registro público sem política de senha/limite | **Alta** | Rotas públicas de gestão de usuários removidas; único cadastro público é o de **cliente** (`/api/client/register`), que nunca cria papel de equipe/superadmin; gestão de equipe apenas via `/api/platform/users` (superadmin) e CLI; política de senha forte e blacklist; rate limit | `test_password_policy_rejects_weak_passwords`, `test_client.py`, `test_tenant_isolation.py` |
| 3 | Sem isolamento multi-tenant (produto novo) | **Crítica** | `X-Tenant-Id` validado contra `tenant_members` ativo; filtros por `tenant_id` em todas as consultas; recursos de outro tenant retornam 404; RBAC por rota; `require_client` isola área do cliente | `tests/test_tenant_isolation.py`, `tests/test_barber_panel.py`, `tests/test_client.py` |
| 4 | Hash bcrypt legado via `passlib` sem upgrade | **Média** | Novos hashes em Argon2id (`pwdlib`); verificação aceita bcrypt legado e re-hash no login; importação controlada | `test_password_hash_is_argon2_and_verifies`, `test_legacy_bcrypt_hash_still_verifies` |
| 5 | JWT de 60 min sem refresh/revogação/logout | **Média** | Access JWT de 15 min com `jti`/`type`; refresh opaco rotativo em cookie `httpOnly` + `SameSite=lax` + `Secure` (config) restrito a `/api/auth`, armazenado só como SHA-256; revogação em logout, troca/reset de senha e rotação | `test_login_sets_httponly_refresh_cookie`, `test_refresh_rotation_revokes_previous_token`, `test_logout_revokes_refresh_token` |
| 6 | SQLite fixo e banco com hashes commitado | **Média** | `DATABASE_URL` por ambiente; produção rejeita SQLite e exige PostgreSQL; `.gitignore` bloqueia `*.db`; `barberup.db` legado não é usado em runtime | `test_production_config_rejects_sqlite_and_weak_secret` |
| 7 | Sem proteção contra força bruta / abuso | **Alta** | Lockout por e-mail (5 falhas em 15 min, configurável) somado a rate limit por IP (bucket `auth` para login, forgot/reset e register/login de cliente; bucket `general`); bucket `public-booking` de 30/min por IP para criação pública, criação pelo cliente e lookup | `test_brute_force_lockout_after_failures`, `test_rate_limit_returns_429_with_retry_after` |
| 8 | Sem headers de segurança, CORS ou tratamento de erros seguro | **Média** | Middleware com CSP restritiva, `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS em produção HTTPS; CORS allowlist sem wildcard em produção; 500 genérico com `request_id` | `test_security_headers_and_request_id_propagation`, config validator |
| 9 | Sem auditoria/LGPD | **Alta** | `audit_logs` para ações sensíveis; consentimento explícito de e-mail (`consent_email`); exportação e anonimização de clientes; política de privacidade pública. Consentimento de WhatsApp foi retirado do fluxo ativo (coluna legada preservada sem uso) | `test_customer_anonymization_and_export`, `test_audit_log_only_shows_own_tenant` |
| 10 | Regras de negócio sem integridade (agenda/financeiro) | **Alta** | Sobreposição impedida no banco (trigger SQLite; exclusion constraint PostgreSQL); pagamento só em atendimento concluído e limitado ao preço; regras de cancelamento/reagendamento validadas no backend. Não há limite de plano/assinatura porque o produto não cobra nesta fase | `test_panel_manual_booking_lifecycle_and_overlap`, `concurrent_public_booking_only_one_wins`, `test_finance.py`, `test_client.py` |
| 11 | Webhooks sem assinatura/idempotência | **Alta** | Stripe e webhooks foram **removidos** do produto (rotas inexistentes, sem dependências/config). Tabela legada `webhook_events` preservada apenas para dados históricos, sem leitura/escrita pela aplicação | `test_platform.py` (rotas de checkout/assinatura ausentes), `test_notifications.py` (sem chamadas a WhatsApp/checkout) |
| 12 | Contas de cliente sem vínculo seguro | **Alta** | Cadastro público cria apenas conta `user` sem `tenant_members`; vínculo ao `Customer` por `user_id` (único por tenant) ou telefone existente, com 409 se o telefone já pertence a outro usuário; nunca "rouba" registro vinculado; cancelamento/reagendamento buscam pelo `Customer.user_id` do próprio cliente (404 para ID de terceiro) | `tests/test_client.py` |

## 3. Controles implementados na nova base

### Autenticação e sessão
- Senhas com Argon2id (`pwdlib.PasswordHash.recommended()`), nunca armazenadas em texto claro; hashes bcrypt legados suportados apenas para migração.
- Política de senha: mínimo configurável (padrão 8), maiúscula, minúscula, número, símbolo, blacklist e variedade mínima de caracteres. Vale para cadastro de cliente e provisionamento.
- Login com mensagem genérica (não revela se e-mail existe), hash dummy para equalizar tempo em usuário inexistente, lockout por e-mail em janela deslizante.
- Access token JWT HS256 de curta duração (15 min), claims `sub`, `role`, `type=access`, `iat`, `exp`, `jti`; valida assinatura, expiração e tipo; verifica usuário ativo a cada requisição.
- Refresh token opaco (não JWT) de 48 bytes, só hash SHA-256 em banco, rotação a cada uso (reuso invalida o token usado), revogação em logout/reset/troca de senha, cookie `httpOnly`/`SameSite=lax`/`Secure`/path restrito.
- Access token no frontend fica apenas em memória (não em `localStorage`/`sessionStorage`), reduzindo superfície de XSS.
- Recuperação de senha: resposta genérica para não enumerar contas, token aleatório com hash e uso único, expiração curta; invalida sessões existentes ao redefinir. O e-mail transacional é enfileirado (`password_reset`) e fica `not_configured` sem SMTP — nenhum e-mail é simulado.
- Reset administrativo por CLI (`reset-password`) como fallback operacional.

### Separação de perfis e autorização
- **Cliente:** `platform_role="user"` e nenhum vínculo em `tenant_members` (`require_client`). Cadastro público (`POST /api/client/register`) nunca cria owner/manager/barber/superadmin. Login do cliente (`/api/client/login`) recusa contas de equipe com 403.
- **Equipe:** `require_tenant()` exige Bearer válido + `X-Tenant-Id` + vínculo ativo em `tenant_members` + tenant não suspenso. O frontend nunca é fonte de verdade do tenant.
- RBAC centralizado no backend: `owner`, `manager`, `barber`, `superadmin`, além do cliente. Rotas de plataforma exigem `platform_role == "superadmin"`, validado no token e recarregado do banco (`is_active` incluso).
- Verificação de pertencimento ao tenant/cliente em todos os recursos acessados por ID (serviços, profissionais, clientes, agendamentos, pagamentos, despesas, bloqueios, notificações, notificações do cliente); retorno 404 para não vazar existência (anti-IDOR).
- Rotas de notificações da equipe: `barber` só acessa a própria central in-app (`inbox=true` forçado para papéis não owner/manager); status/fila/processamento/lembretes são restritos a owner/manager. Notificações in-app são filtradas por `user_id == usuário autenticado` e tenant.
- Superadmin não tem atalho para dados de negócio via rotas de barbearia.
- Tenant suspenso bloqueia painel e página pública.

### Superfície pública
- Página pública expõe apenas dados necessários da barbearia (sem e-mails de usuários, IDs internos sensíveis ou configurações privadas).
- Consulta de agendamento por token seguro (armazenado como hash) ou por telefone + código de 8 caracteres; respostas 404 genéricas para telefone/código incorretos; token rotacionado a cada lookup (link antigo invalidado).
- Cancelamento público restrito a agendamentos ativos e dentro da janela mínima de antecedência; edição bloqueada em estados terminais.
- Agendamento concorrente: validação em transação + lock do profissional + constraint de exclusão/trigger no banco; conflito retorna 409.
- Rate limit específico para rotas públicas de escrita/lookup (30/min por IP) e para autenticação/cadastro.

### Notificações e integrações externas
- Central in-app não depende de SMTP; destinatários são resolvidos no backend por usuário/tenant (nunca por parâmetro do cliente).
- Envio de e-mail só ocorre via `smtplib.SMTP.send_message` real; sem SMTP o registro fica `not_configured` e a fila não marca `sent` sem envio real.
- Sem Stripe/checkout/webhooks de pagamento e sem WhatsApp Cloud API no código, configurações ou dependências; nenhuma chamada de rede é feita para esses serviços.
- Apenas `httpx` permanece como dependência de teste (cliente HTTP do TestClient/FastAPI); não há chamada a gateway.

### Proteção de dados e privacidade (LGPD)
- Consentimento explícito de e-mail (`consent_email`) no agendamento público, na área do cliente e na edição; preferências de e-mail substituem o antigo consentimento de WhatsApp.
- Exportação dos dados do cliente (owner/manager) e anonimização (owner) que remove dados pessoais e marca `anonymized_at`, preservando histórico financeiro/estatístico sem identificar a pessoa.
- Política de privacidade pública em `/privacidade`.
- `audit_logs` guarda metadados necessários; não registra senhas, tokens nem segredos.
- Erros não expõem stack traces nem detalhes internos do banco ao cliente.

### Infra e aplicação
- Validação de configuração de produção: sem SQLite, `JWT_SECRET` forte, CORS sem `*`. `/docs`, `/redoc`, `/openapi.json` desabilitados em produção.
- CORS com allowlist explícita, métodos e headers permitidos (`Authorization`, `Content-Type`, `X-Tenant-Id`, `X-Request-ID`), credenciais habilitadas apenas para as origens listadas.
- Headers de segurança em todas as respostas (inclusive erros de rate limit e 500), CSP restritiva com `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`, scripts apenas `'self'`.
- Rate limiting em memória por IP em buckets (geral, auth, public-booking); resposta 429 com `Retry-After`.
- Logs estruturados sem dados sensíveis, `X-Request-ID` para correlação; Sentry opcional (não inicializado sem DSN).
- Segredos apenas via ambiente; `.env.example` sem segredos reais; `.gitignore` ignora `.env`, `.env.*` (exceto exemplos), bancos e artefatos. Provisionamento nunca usa senha padrão; `BARBAFLOW_OWNER_PASSWORD`/`--owner-password` são obrigatórios.
- CSV export com sanitização de células iniciadas por `= + - @` (mitiga CSV injection).
- Dependências fixadas por faixa de versão em `requirements.txt`/`package-lock.json`.

### Correções da revisão final
- **RBAC do barbeiro no backend:** antes, rotas de agendamentos, dashboard e clientes permitiam que qualquer membro lesse/editasse dados de toda a barbearia. Agora o papel `barber` só lista/gerencia atendimentos e clientes do(s) profissional(is) vinculado(s) (`professionals.user_id`), não cria/edita atendimento de outro profissional (403/404) e não acessa financeiro, configurações, auditoria, exportação/anonimização nem processamento de fila. Desativar o profissional sincroniza `tenant_members.is_active=false` (e reativar reativa). O `nginx.conf` e o exemplo de proxy substituem `X-Forwarded-For` para evitar spoof de IP com `TRUST_PROXY_HEADERS=true`.
- **Sessão:** rotação de refresh com `UPDATE ... WHERE revoked_at IS NULL` (impede uso duplo concorrente); reset de senha invalida todos os tokens de reset pendentes; troca/reset de senha, desativação de usuário na plataforma, `reset-password`, `create-superadmin` (update) e `create-barber-access` revogam refresh tokens; validação de produção passou a exigir `COOKIE_SECURE=true`, origens/URLs https e rejeitar o placeholder `troque`.
- **Validação e erros:** campos não anuláveis enviados como `null` em PATCH/PUT retornam 422 (antes podiam gerar 500/IntegrityError, ex.: `price_cents`, `status`, `timezone`, `name`); respostas 422 não ecoam `input` (evita senha/token em resposta); conflito de nome de serviço removido retorna 409; `process_pending` da rota da barbearia isola a fila por tenant (mantendo avisos globais de conta, ex.: reset de senha); guarda de SPA usa `Path.is_relative_to`; CSP passou a `connect-src 'self'`.
- **Dependências:** `npm audit` apontava `react-router` (open redirect/ReDoS/SSR) em 6.x; atualizado `react-router-dom` para `^7.18.8` (0 vulnerabilidades) com lint/tsc/build/E2E revalidados. `pip-audit` apontou `pytest` 8.4.2 (PYSEC-2026-1845); `requirements-dev.txt` atualizado para `pytest>=9.0.3,<10` (instalado 9.2.0) e auditoria ficou limpa.
- **Contas de cliente:** vínculo por telefone existente recusa quando o cadastro já tem e-mail diferente do e-mail da conta (mitiga tomada de histórico apenas com telefone); permanece a limitação de ausência de verificação SMS/e-mail.
- **Configuração local:** `backend/.env` criado só por não existir (fora do Git), com `AUTO_CREATE_SCHEMA=false`, SQLite local, segredo aleatório forte e `COOKIE_SECURE=false` apenas em desenvolvimento; banco existente não é recriado. Backup SQLite via API `backup` antes da revisão (`backup-20261224-180259.db`, `integrity_check=ok`).

## 4. Cobertura de testes de segurança

- `tests/test_security.py` (9): Argon2, bcrypt legado, política de senha, JWT/tamper, tokens opacos/hash, normalização de telefone, slug, validação de produção (SQLite/segredo/CORS/cookie/HTTPS/placeholder), expiração.
- `tests/test_final_audit.py` (8): rejeição de nulos sem 500, nome de serviço removido reservado (409), RBAC do barbeiro (agenda/dashboard/clientes/escritas + sincronização de desativação), invalidação de todos os tokens de reset, 422 sem ecoar senha, revogação de refresh ao desativar usuário, fila por tenant, CLI `create-barber-access`.
- `tests/test_auth.py` (9): cookie `httpOnly`, credenciais inválidas/usuário desconhecido, lockout, rotação/revogação de refresh, logout, rotas protegidas, perfil, forgot/reset, troca de senha.
- `tests/test_tenant_isolation.py` (4): exigência/validação do header de tenant, 404 cross-tenant, bloqueio de owner em `/platform`, auditoria isolada.
- `tests/test_client.py` (7): cadastro/login de cliente sem papel de equipe, recuperação de senha, vínculo `Customer`, isolamento de agendamentos entre clientes (IDOR/ID de terceiro), bloqueio de rotas de equipe, regras de cancelamento/reagendamento e ausência de chamadas de checkout/WhatsApp.
- `tests/test_notifications.py` (5): central in-app (equipe/cliente, leitura, contador, autorização), envio real com SMTP mockado, comportamento sem SMTP (`not_configured`, fila não marca enviado), lembretes e ausência de chamadas a WhatsApp/checkout.
- `tests/test_provisioning.py` (2): `create-tenant-owner` (dono + barbearia + vínculo + auditoria, e-mail/slug duplicados) e ausência de senha padrão.
- `tests/test_platform.py` (5): estatísticas da plataforma, gestão de tenants/usuários, suspensão/reativação, ausência de rotas de checkout/assinatura, configurações.
- `tests/test_finance.py` (4): pagamento só em atendimento concluído, fluxo financeiro manual/CSV, anonimização/exportação LGPD, dashboard.
- `tests/test_booking.py` (7): disponibilidade pública, criação, regras, manage/lookup/cancel, ciclo de vida manual + overlap, bloqueios, janela de cancelamento.
- `tests/test_barber_panel.py` (4): CRUD catálogo, profissionais/horários, configurações/notificações, booking concorrente.
- `tests/test_health.py` (3): health/readiness, headers/request id, rate limit 429.
- E2E Playwright (12): landing com dois caminhos, proteção de rotas, booking público em 7 etapas, agenda/status/pagamento manual, edição/cancelamento/lookup, cadastro de cliente e isolamento de área, login/agendamento/notificações/cancelamento do cliente, separação de logins cliente/equipe, barbeiro com permissões restritas/agenda própria/bloqueio de páginas administrativas e central in-app, fila de notificações sem SMTP, painel superadmin sem planos/assinaturas e isolamento entre duas barbearias (criação via superadmin + 404/403 em acesso cruzado).

## 5. Verificação executada

- `ruff check app tests` sem achados; `pytest` **67 passed**.
- `pip-audit`: **sem vulnerabilidades conhecidas** (após atualizar pytest para 9.2.0).
- Frontend: `npm run lint` sem erros, `tsc --noEmit` sem erros, `vite build` concluindo; `npm audit` **0 vulnerabilidades** (após React Router 7.18.8).
- E2E com Chrome real: **12 passed** (`npm run test:e2e`, backend + frontend reais, SQLite temporário, sem SMTP/Sentry).
- Verificação grep em `frontend/src` e `backend/app` por Stripe/checkout/WhatsApp/assinatura/planos ativos: sem referências ativas (apenas constantes/tabelas legadas preservadas em `models.py` e na migração inicial, sem uso).

## 6. Riscos residuais e pendências (honestos)

| Item | Situação | Mitigação / próximo passo |
| --- | --- | --- |
| Rate limiter em memória por processo | Funciona em instância única; em múltiplas réplicas o limite é por réplica e zera em restart | Usar rate limit no proxy/WAF ou migrar para Redis/Upstash (roadmap) |
| Access token não revogável antes de expirar (~15 min) | JWT stateless por design; refresh é revogável | Janela curta de 15 min; para revogação imediata, adicionar denylist de `jti` ou sessions no banco (roadmap) |
| Ausência de MFA para superadmin | Não implementado | Recomendado para produção; roadmap |
| Sem proteção CSRF explícita nos endpoints de refresh/logout | Refresh cookie é `SameSite=lax`, `httpOnly`, path `/api/auth`; operações são POST sem efeito colateral sensível; access token fica em memória (não enviado automaticamente) | Monitorar; pode-se adicionar double-submit CSRF se necessário |
| CSP permite `style-src 'unsafe-inline'` | Necessário para estilos inline do React | Revisar para nonce/hash futuramente |
| PostgreSQL/SMTP/Sentry não validados com credenciais/serviços reais | Código implementado, sem execução real neste ambiente (SMTP coberto por mock em teste) | Ativar em staging seguindo `DEPLOYMENT.md` e coletar evidências |
| Dados legados de planos/assinaturas/webhooks/WhatsApp preservados no banco | Tabelas/colunas mantidas sem uso para não descartar dados | Planejar migração destrutiva futura com backup/rollback documentados |
| Ausência de tela para criar/redefinir login de barbeiro e gerente | Login de barbeiro é criado por CLI (`create-barber-access`) e vinculado ao profissional; gerente só via banco/CLI | Criar convite/gestão de equipe na UI (roadmap); desativação do profissional já sincroniza o vínculo |
| Vínculo de cliente por telefone sem SMS/confirmação de e-mail | Cadastros antigos sem e-mail podem ser vinculados pelo telefone; com e-mail divergente a API recusa (409) | Adicionar verificação de posse (OTP) antes de produção com dados sensíveis |
| `backend/barberup.db` legado ainda rastreado no Git | 16 KB, tabela `users` com 2 hashes bcrypt antigos; não usado em runtime, apenas `import-legacy` | Manter backup fora do Git e remover do índice após confirmar migração concluída |
| Dependências auditadas manualmente nesta revisão, ainda sem job de CI | `pip-audit` e `npm audit` executados localmente com resultado limpo | Adicionar ambos ao CI (roadmap); monitorar novos advisories |
| Docker/PostgreSQL/SMTP/Sentry não validados em runtime | Sem Docker/psql/credenciais neste ambiente; compose e código revisados | Validar em staging com TLS, backup/restore PostgreSQL e SMTP real antes do go-live |
| Sem verificação de posse de telefone/e-mail em agendamento público | Agendamento público aceita nome/telefone sem OTP; rate limit reduz abuso | Adicionar OTP/captcha se necessário |
| Múltiplas réplicas do backend executando `alembic upgrade head` no compose | Risco de concorrência de migração | Em produção, rodar migração como job único antes do deploy (documentado em `DEPLOYMENT.md`) |

Nenhum desses riscos residuais é ocultado: os controles existentes são reais e testados, e as lacunas estão registradas com ação recomendada.
