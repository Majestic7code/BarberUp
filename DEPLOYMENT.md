# Deploy e operação — BarbaFlow

Este documento cobre o deploy de produção, migrações, backup/restauração, provisionamento inicial, ativação das integrações externas e o que **ainda não foi executado** neste ambiente.

> **Honestidade operacional:** todo o código de deploy está no repositório (Dockerfiles, `docker-compose.yml`, Nginx, Alembic, health checks), porém **Docker, PostgreSQL, SMTP real e Sentry não foram executados com credenciais/serviços reais** neste ambiente. O que foi realmente validado localmente: SQLite, backend pytest (**67 testes**), ruff, ESLint, `tsc --noEmit`, `vite build`, Alembic (roundtrip upgrade/downgrade em SQLite temporário), `pip-audit` sem vulnerabilidades, `npm audit` com 0 vulnerabilidades e Playwright E2E (**12 fluxos**, Chrome, incluindo isolamento entre duas barbearias). Os scripts `start-barbaflow.ps1`/`stop-barbaflow.ps1` e o `backend/.env` persistente também foram testados com parada/reinício sem perda do dono/tenant existentes. Nada é simulado: sem credenciais as integrações registram explicitamente `not_configured`; não existe checkout/pagamento online nem WhatsApp no produto.
>
> **Escopo atual do produto:** gestão de barbearias com agendamento online, conta própria de cliente, central de notificações in-app, e-mails transacionais via SMTP e controle financeiro **interno e manual**. Não há cobrança online, assinaturas SaaS, gateway de pagamento nem integração com WhatsApp.

## 1. Pré-requisitos de produção

| Item | Valor obrigatório / recomendado |
| --- | --- |
| `ENVIRONMENT` | `production` (ativa validações rígidas e desliga `/docs`, `/redoc`, `/openapi.json`) |
| `DATABASE_URL` | `postgresql+psycopg://usuario:senha@host:5432/banco` — SQLite é **rejeitado** em produção |
| `AUTO_CREATE_SCHEMA` | `false`; o schema é aplicado por `alembic upgrade head` |
| `JWT_SECRET` | string aleatória com ≥ 32 caracteres, sem conter `dev`/`change`/`troque` (`python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `COOKIE_SECURE` | `true` obrigatório em produção (validação rejeita `false`); cookies de refresh `httpOnly`, `SameSite=lax`, path `/api/auth`, HSTS com TLS |
| `COOKIE_SAMESITE` | `lax` (recomendado, mesma origem), `strict` ou `none` (se `none` em domínios distintos, HTTPS é obrigatório); usado como validação de configuração |
| `CORS_ORIGINS` | allowlist separada por vírgulas, **somente `https://`**, sem `*` (ex.: `https://app.seudominio.com.br`); a validação de produção rejeita origens HTTP |
| `FRONTEND_URL` / `PUBLIC_BASE_URL` | URL pública do frontend **em `https://`** (links de e-mail, redefinição de senha e gerenciamento de agendamento); produção rejeita `http://` |
| `TRUST_PROXY_HEADERS` | `true` apenas atrás de proxy reverso confiável que substitua `X-Forwarded-For` (IP real/rate limit); nunca use `true` expondo o backend diretamente |
| PostgreSQL | 15+ (testado em código para 16; extensão `btree_gist` disponível no pacote `postgresql-contrib`/imagem oficial) |

Todas as variáveis estão em [`.env.example`](.env.example). **Nunca comite `.env`**; injete segredos via secret manager/CI. Não existem variáveis de Stripe, checkout ou WhatsApp.

## 2. Opção A — Docker Compose (PostgreSQL + backend + Nginx)

Arquivos: `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`.

```bash
git clone https://github.com/Majestic7code/BarberUp.git barbaflow
cd barbaflow
cp .env.example .env
# Edite .env: POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGINS, FRONTEND_URL, PUBLIC_BASE_URL,
# COOKIE_SECURE=true, HTTP_PORT (ex.: 8080 atrás de proxy TLS) e SMTP (se desejado).
docker compose up -d --build
```

> **TLS obrigatório em produção:** o compose define `ENVIRONMENT=production`, `COOKIE_SECURE=true` e URLs `https://localhost:8080` como padrão. A porta publicada do Nginx é HTTP (`HTTP_PORT`), então coloque um proxy reverso TLS na frente (ou balanceador/Ingress) e acesse pelo domínio HTTPS configurado em `FRONTEND_URL`/`PUBLIC_BASE_URL`/`CORS_ORIGINS`. Sem HTTPS o navegador não envia o cookie `Secure` e o refresh de sessão falha; para desenvolvimento local use SQLite/`npm run dev` com `COOKIE_SECURE=false` e `ENVIRONMENT=development`, não o compose de produção.

O que acontece:

1. `db`: PostgreSQL 16 com volume persistente `barbaflow_pgdata` e healthcheck `pg_isready`.
2. `backend`: imagem Python 3.12; ao subir executa `alembic upgrade head` e inicia `uvicorn app.main:app` em `0.0.0.0:8000`; `depends_on` aguarda o banco saudável; `ENVIRONMENT=production` e `DATABASE_URL` PostgreSQL são definidos no compose.
3. `frontend`: build Vite em estágio Node 22 e Nginx 1.27 servindo o SPA, com proxy de `/api/`, `/health` e `/health/ready` para `backend:8000` (mesma origem, sem CORS entre frontend e API), SPA fallback e headers básicos. O `nginx.conf` **substitui** `X-Forwarded-For` por `$remote_addr` (em vez de anexar o cabeçalho do cliente), evitando spoof de IP no rate limit/lockout quando o backend confia no proxy.

Healthchecks:

- Backend (interno): `GET /health` e `GET /health/ready` (também disponíveis em `/api/health` e `/api/health/ready`).
- Nginx (externo): `GET /health` é proxiado ao backend; `GET /health/ready` verifica o banco. Não exponha `backend:8000` publicamente; publique apenas o Nginx/proxy TLS.

### Provisão inicial (sem senha padrão)

Superadmin da plataforma (comando idempotente):

```bash
docker compose exec backend python -m app.cli create-superadmin \
  --email "superadmin@seudominio.com.br" \
  --password "SenhaForte#Unica123" \
  --name "Super Admin"
```

Primeiro dono + barbearia (cria usuário dono, barbearia, horários padrão, vínculo `owner` e auditoria `tenant.owner_provisioned`; e-mail ou slug duplicados falham com código 2):

```bash
docker compose exec -e BARBAFLOW_OWNER_PASSWORD='SenhaForte#Unica123' backend \
  python -m app.cli create-tenant-owner \
  --shop-name "Barbearia Central" \
  --slug barbearia-central \
  --owner-name "João da Silva" \
  --owner-email "joao@barbeariacentral.com"
```

(Ou passe `--owner-password` diretamente; a senha não é reimpressa na saída. A saída mostra a URL pública `/b/<slug>` e orienta o login da equipe em `/login`.)

Login de barbeiro (opcional; o dono cria primeiro o profissional no painel `/app/profissionais` e depois vincula o acesso via CLI — não há tela de convite nesta versão):

```bash
# profissional precisa estar ativo; --professional-id é o ID exibido/consultado no painel/banco
docker compose exec -e BARBAFLOW_BARBER_PASSWORD='SenhaForte#Barbeiro123' backend \
  python -m app.cli create-barber-access \
  --tenant-slug barbearia-central \
  --professional-id 1 \
  --email "barbeiro@barbeariacentral.com"
```

O comando cria/atualiza o usuário, o vínculo `barber`, vincula `professionals.user_id` e revoga sessões antigas. Para redefinir a senha do barbeiro, repita o comando com o mesmo e-mail. Desativar o profissional no painel também desativa o vínculo do login; reativá-lo reativa o vínculo. O barbeiro só gerencia os próprios atendimentos/clientes e não acessa financeiro, configurações, auditoria ou fila de e-mails.

Checklist pós-subida (via HTTPS público ou dentro da rede do compose):

```bash
curl -fsS https://app.seudominio.com.br/health/ready
docker compose logs -f backend
docker compose exec db psql -U barbaflow -d barbaflow -c "\dt"   # 24 tabelas da aplicação + alembic_version = 25
```

> **Atenção:** em `docker-compose.yml` o backend executa `alembic upgrade head` na inicialização. Para múltiplas réplicas, remova esse passo do entrypoint e rode `alembic upgrade head` como job único antes do rollout.

## 3. Opção B — Hospedagem gerenciada / VM

1. Provisione PostgreSQL gerenciado (backup automático, TLS) com usuário dono do schema `barbaflow`.
2. Defina as variáveis de ambiente no provedor (nunca em arquivo versionado). Use `COOKIE_SECURE=true`, `TRUST_PROXY_HEADERS=true` e `ENVIRONMENT=production`.
3. Backend:

```bash
cd backend
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
uvicorn app.main:app --host 127.0.0.1 --port 8000 --proxy-headers --forwarded-allow-ips="<IP_DO_PROXY>"
```

4. Provisione o superadmin e o primeiro dono/barbearia via CLI (seção 2). Não há `seed-plans`, planos, assinaturas ou checkout.
5. Frontend: `cd frontend && npm ci && npm run build` e publique `frontend/dist` em Nginx/CDN. Configure o proxy reverso da origem do app para encaminhar `/api/` ao backend. Alternativamente, com `FRONTEND_DIST` apontando para o build, o próprio FastAPI serve o SPA (single-origin).

### Exemplo de proxy reverso (Nginx + TLS)

```nginx
server {
    listen 443 ssl http2;
    server_name app.seudominio.com.br;
    ssl_certificate     /etc/letsencrypt/live/app.seudominio.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.seudominio.com.br/privkey.pem;

    root /var/www/barbaflow/dist;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        # Substitui o cabeçalho do cliente (não use $proxy_add_x_forwarded_for sem confiar em CDN na frente).
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 60s;
    }

    location /health { proxy_pass http://127.0.0.1:8000/health; }
    location /health/ready { proxy_pass http://127.0.0.1:8000/health/ready; }
    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; try_files $uri =404; }
    location / { try_files $uri $uri/ /index.html; }
}

server {
    listen 80;
    server_name app.seudominio.com.br;
    return 301 https://$host$request_uri;
}
```

Não configure HSTS no Nginx se o TLS for terminado em outro ponto; o backend já envia HSTS quando `ENVIRONMENT=production` e detecta HTTPS/`X-Forwarded-Proto: https` (o proxy precisa enviar `X-Forwarded-Proto: https`, e o backend precisa de `TRUST_PROXY_HEADERS=true` para usar `X-Forwarded-For` no rate limit/lockout). Se houver CDN/WAF na frente do Nginx, configure o Nginx para confiar apenas nos IPs do CDN (real_ip) e repassar o cliente real em `X-Forwarded-For`; nunca exponha `backend:8000` diretamente com `--forwarded-allow-ips='*'`.

## 4. Migrações e evolução de schema

- Alembic configurado em `backend/alembic.ini` + `backend/migrations/`.
- Migrações versionadas:
  - `66bd6eb26592_initial_schema.py` — schema inicial (24 tabelas).
  - `9b3f5c7d1a20_client_accounts_and_in_app_notifications.py` — **aditiva e reversível**: adiciona `customers.user_id` (FK `users.id`, `ON DELETE SET NULL`, índice e único `(tenant_id, user_id)`), `customers.consent_email` (`NOT NULL`, default `true`), `notifications.user_id` (FK `users.id`, `ON DELETE CASCADE`, índice), `notifications.read_at` e índice `(user_id, read_at)`. Nenhuma tabela/registro é removido; dados existentes permanecem válidos. Downgrade remove apenas os objetos adicionados, na ordem inversa.
- Aplicar: `alembic upgrade head` (em `backend/`).
- Verificar: `alembic current` e `alembic heads`.
- Nova alteração de modelo: `alembic revision --autogenerate -m "descrição"`, **revise o arquivo gerado** e teste em banco de staging antes da produção.
- `ensure_integrity_guards()` (chamado no startup/`init_db`) garante no PostgreSQL a extensão `btree_gist` e a constraint `excl_appointments_professional_overlap` (EXCLUDE `tsrange` + `professional_id` para status ativos). Em SQLite (apenas dev/teste) cria triggers equivalentes. Portanto o usuário do banco precisa permissão para `CREATE EXTENSION` (ou peça ao DBA para criar `btree_gist` previamente).
- **Mudança de configuração validada:** produção rejeita SQLite, `JWT_SECRET` fraco/placeholder (`dev`/`change`/`troque`), CORS sem origens https ou com `*`, `COOKIE_SECURE=false`, `FRONTEND_URL`/`PUBLIC_BASE_URL` sem https. `COOKIE_SAMESITE` só aceita `lax`/`strict`/`none`.
- **Segurança de sessão:** rotação de refresh token é atômica (update condicional, evita dupla utilização concorrente); reset de senha e troca de senha revogam todos os refresh tokens e tokens de reset pendentes; desativar usuário na plataforma revoga refresh tokens; `reset-password`, `create-superadmin` (atualização) e `create-barber-access` na CLI também revogam sessões antigas; respostas 422 não ecoam `input`/senhas.
- Rollback de schema: `alembic downgrade -1` somente com janela de manutenção e backup verificado. A migração `9b3f5c7d1a20` foi validada em roundtrip `upgrade → downgrade → upgrade` em SQLite temporário; em PostgreSQL deve ser validada em staging antes do deploy.

### Dados legados preservados

As tabelas `plans`, `subscriptions`, `subscription_payments` e `webhook_events`, e as colunas `tenants.whatsapp` e `customers.consent_whatsapp`, **permanecem no banco apenas para preservar dados históricos**. O código atual não as lê, escreve, expõe nem chama Stripe/WhatsApp. Não há migração destrutiva nesta entrega; uma remoção futura exigirá backup, plano de rollback e migração própria.

## 5. Backup e restauração (PostgreSQL)

### Desenvolvimento local (SQLite)

- Banco: `backend/data/barbaflow.db` (+ `-wal`/`-shm`). Pare os servidores (`stop-barbaflow.ps1`) antes de copiar o arquivo; para backup online use a API `sqlite3.Connection.backup`.
- Backup local já gerado nesta revisão: `backend/data/backup-20261224-180259.db` (`integrity_check=ok`, 25 tabelas, dono/tenant originais preservados). O backup anterior `backup-20261224-173711.db` também foi mantido.
- Restauração local: pare os servidores, copie o arquivo escolhido sobre `backend/data/barbaflow.db` (guardando o atual) e inicie com `start-barbaflow.ps1`. Nunca apague `backend/barberup.db` (legado, usado só por `import-legacy`).
- Passo a passo para leigos em [`README.MD`](README.MD#backup-e-restauração).

### Docker Compose

Backup lógico:

```bash
docker compose exec -T db pg_dump -U barbaflow -d barbaflow -Fc -Z 6 > backup_barbaflow_$(date +%Y%m%d_%H%M%S).dump
```

Restauração (banco vazio, com schema recriado pelo dump):

```bash
docker compose stop backend frontend
docker compose exec -T db dropdb -U barbaflow --if-exists barbaflow
docker compose exec -T db createdb -U barbaflow barbaflow
docker compose exec -T db pg_restore -U barbaflow -d barbaflow --no-owner --exit-on-error < backup_barbaflow_AAAAMMDD_HHMMSS.dump
docker compose start backend frontend
curl -fsS http://localhost:8080/health/ready
```

### PostgreSQL gerenciado / VM

```bash
pg_dump "$DATABASE_URL" -Fc -Z 6 -f backup_barbaflow_$(date +%Y%m%d_%H%M%S).dump
# restaurar em banco novo:
createdb -h host -U usuario barbaflow_restore
pg_restore -h host -U usuario -d barbaflow_restore --no-owner --exit-on-error backup_barbaflow_*.dump
```

Boas práticas:

- Faça backup antes de cada `alembic upgrade` (especialmente antes de aplicar `9b3f5c7d1a20` em produção).
- Guarde dumps criptografados em storage externo com retenção (ex.: 7 diários, 4 semanais, 12 mensais).
- **Teste a restauração periodicamente** em ambiente separado e valide login + `/health/ready` + algumas consultas.
- Faça também backup de segredos/variáveis (no cofre de segredos) e do código/versão (tag Git).

## 6. Ativação das integrações externas

| Integração | Variáveis | Passos para ativar | Sem configuração |
| --- | --- | --- | --- |
| PostgreSQL | `DATABASE_URL` | Provisionar banco, `alembic upgrade head` | Produção recusa iniciar com SQLite |
| SMTP | `SMTP_HOST`, `SMTP_FROM`, `SMTP_PORT`, `SMTP_USE_TLS`, `SMTP_USER`, `SMTP_PASSWORD` | Usar credenciais do provedor (SES, Postmark, SendGrid SMTP etc.); testar em staging | E-mails (notificações, lembretes e redefinição de senha) ficam `not_configured`; a central in-app continua funcionando; use `reset-password` via CLI como fallback operacional |
| Sentry | `SENTRY_DSN` | Criar projeto FastAPI e definir DSN | Apenas logs estruturados JSON com `request_id` (sem relatório de erros externo) |

Não há Stripe, checkout, cobrança online nem WhatsApp Cloud API.

### E-mail e notificações (operação)

- **Central in-app (sempre ativa):** novo agendamento gera notificação in-app para cada membro ativo da equipe (`owner`/`manager`/`barber`); confirmação, cancelamento, reagendamento e lembretes geram notificação in-app para o cliente vinculado à conta. Status `delivered`, sem depender de SMTP. Visível em `/app/notificacoes` (equipe) e `/cliente/notificacoes` (cliente).
- **E-mails transacionais:** registrados em `notifications` com `channel="email"`, `provider="smtp"`. Com SMTP configurado nascem `pending`; sem SMTP nascem `not_configured` e **nunca são simulados**. Eventos transacionais (`booking_confirmed`, `booking_cancelled`, `booking_rescheduled`, `password_reset`) são enviados mesmo sem consentimento de marketing; `booking_created` e `booking_reminder` exigem `consent_email` do cliente. O alerta de novo agendamento por e-mail vai para o e-mail público da barbearia, se cadastrado.
- **Processamento:** `POST /api/barber/notifications/process` (owner/manager), botão “Processar fila”, ou CLI `process-notifications`. O status só vira `sent` após `smtplib.SMTP.send_message` real; falhas incrementam `attempts`, guardam `last_error` e aplicam backoff exponencial (`2 ** attempts` minutos) até `max_attempts` (`failed`). Sem SMTP nada é processado (`pending`/`not_configured` conforme o caso).
- **Lembretes:** `POST /api/barber/notifications/reminders`, botão “Gerar lembretes” ou CLI `send-reminders` enfileiram lembretes para atendimentos ativos das próximas 24h (respeitando `consent_email`).
- **Status:** `GET /api/barber/notifications/status` (owner/manager) retorna `email_configured`, `mode` (`configured`/`not_configured`), contagens de pendentes/não configurados/enviados/falhos e in-app.
- **Automação opcional:** o processamento é manual/agendado pela aplicação. Para envio automático, inclua um cron/worker chamando `python -m app.cli process-notifications` (ex.: a cada 5 min) e `send-reminders` (diário) no ambiente escolhido.
- **Como testar SMTP localmente:** configure as variáveis `SMTP_*` (por exemplo um servidor de testes como MailHog/aiosmtpd em `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_USE_TLS=false`, `SMTP_FROM=no-reply@seudominio.test`), reinicie o backend, crie um agendamento ou gere lembretes e clique em “Processar fila” (ou rode `process-notifications`). O e-mail deve chegar ao servidor de teste e o status mudar para `sent`. Em testes automatizados o SMTP é mockado (`smtplib.SMTP.send_message`) e o caso sem SMTP é verificado como `not_configured`, sem marcar `sent`.
- **Redefinição de senha:** com SMTP configurado, `forgot-password` enfileira o e-mail transacional com link `/redefinir-senha?token=...`; sem SMTP, o registro fica `not_configured` e o endpoint responde de forma genérica. O operador pode usar `python -m app.cli reset-password --email ... --password ...`.

## 7. Monitoramento e operação

- **Simulador local (desenvolvimento):** `powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1` sobe backend e frontend em janelas separadas usando `backend/.env` persistente; `stop-barbaflow.ps1` encerra os dois. Nada é provisionado automaticamente e o banco não é recriado.
- Logs estruturados JSON (`LOG_LEVEL`), incluindo `request_id` propagado em `X-Request-ID` e duração das requisições; colete por agente (Docker/CloudWatch/Loki etc.).
- `GET /health/ready` verifica o banco (use como readiness probe; `/health` é liveness).
- Sentry opcional via `SENTRY_DSN` (não inicializado sem DSN).
- Rate limiting em memória por processo (janela deslizante): buckets `general`, `auth` (login, forgot/reset de senha, cadastro/login de cliente) e `public-booking` (30/min por IP para criação de agendamento público, criação de agendamento pelo cliente autenticado e lookup). Em múltiplas réplicas, cada instância tem seu próprio contador — para limite global consistente, coloque WAF/rate limit no proxy ou evolua para Redis (ver `docs/ROADMAP.md`).
- Backups e teste de restauração (seção 5) fazem parte da operação obrigatória.

## 8. O que ainda está pendente de verificação real

- Subir o `docker-compose.yml` em ambiente com Docker e validar PostgreSQL em runtime (extensão `btree_gist`, constraint de exclusão de agenda, migração Alembic `9b3f5c7d1a20` e restore). Neste ambiente Docker/PostgreSQL/psql não estavam disponíveis — apenas SQLite foi validado.
- Enviar e-mail real via SMTP (produção) e validar entrega/entregabilidade (SPF/DKIM/DMARC) com credenciais reais; o SMTP foi coberto apenas por mock.
- Receber eventos no Sentry.
- Provisionar barbeiro/gerente por tela no painel do dono: hoje o login de barbeiro é criado por `create-barber-access` (CLI); ativar/desativar o profissional pelo site já sincroniza o vínculo.
- Verificação de posse de telefone/e-mail para vínculo automático de cliente (sem SMS/confirmação de e-mail nesta versão); o vínculo por telefone recusa quando há e-mail divergente, mas cadastros antigos sem e-mail ainda dependem do telefone.
- Rate limit distribuído para múltiplas réplicas (hoje em memória por processo) e MFA para superadmin.
- Estimativa de custos, escolha de domínio/provedor e provisionamento de TLS/CI/CD de deploy — decisões operacionais fora deste ambiente.

Nenhuma dessas integrações é apresentada como "ativa" enquanto as credenciais e a validação real não existirem. As mesmas limitações estão registradas em `README.MD` e `docs/SECURITY_AUDIT.md`.
