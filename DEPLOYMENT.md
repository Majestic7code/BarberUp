# Deploy e operação — BarbaFlow

Este documento cobre o deploy de produção, migrações, backup/restauração, ativação das integrações externas e o que **ainda não foi executado** neste ambiente.

> **Honestidade operacional:** todo o código de deploy está no repositório (Dockerfiles, `docker-compose.yml`, Nginx, Alembic, health checks), porém **Docker, PostgreSQL, Stripe, SMTP, WhatsApp Cloud API e Sentry não foram executados com credenciais reais** neste ambiente. O que foi realmente validado localmente: SQLite, backend pytest (49 testes), ruff, lint, `tsc`/`vite build`, Alembic e Playwright E2E (5 fluxos, Chrome). Nada é simulado: sem credenciais as integrações respondem/registram explicitamente `not_configured` ou HTTP 503.

## 1. Pré-requisitos de produção

| Item | Valor obrigatório / recomendado |
| --- | --- |
| `ENVIRONMENT` | `production` (ativa validações rígidas e desliga `/docs`, `/redoc`, `/openapi.json`) |
| `DATABASE_URL` | `postgresql+psycopg://usuario:senha@host:5432/banco` — SQLite é **rejeitado** em produção |
| `AUTO_CREATE_SCHEMA` | `false`; o schema é aplicado por `alembic upgrade head` |
| `JWT_SECRET` | string aleatória com ≥ 32 caracteres, sem conter `dev`/`change` (`python -c "import secrets; print(secrets.token_urlsafe(48))"`) |
| `COOKIE_SECURE` | `true` (HTTPS obrigatório; cookies de refresh `httpOnly`, `SameSite=lax`, path `/api/auth`) |
| `CORS_ORIGINS` | allowlist separada por vírgulas, sem `*` (ex.: `https://app.seudominio.com.br`) |
| `FRONTEND_URL` / `PUBLIC_BASE_URL` | URL pública do frontend (links de e-mail, cancelamento e retorno do Stripe) |
| `TRUST_PROXY_HEADERS` | `true` apenas atrás de proxy reverso confiável (IP real/rate limit) |
| PostgreSQL | 15+ (testado em código para 16; extensão `btree_gist` disponível no pacote `postgresql-contrib`/imagem oficial) |

Todas as variáveis estão em [`.env.example`](.env.example). **Nunca comite `.env`**; injete segredos via secret manager/CI.

## 2. Opção A — Docker Compose (PostgreSQL + backend + Nginx)

Arquivos: `docker-compose.yml`, `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`.

```bash
git clone https://github.com/Majestic7code/BarberUp.git barbaflow
cd barbaflow
cp .env.example .env
# Edite .env: POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGINS, FRONTEND_URL, PUBLIC_BASE_URL,
# COOKIE_SECURE=true, HTTP_PORT (ex.: 8080 atrás de proxy TLS) e integrações desejadas.
docker compose up -d --build
```

O que acontece:

1. `db`: PostgreSQL 16 com volume persistente `barbaflow_pgdata` e healthcheck `pg_isready`.
2. `backend`: imagem Python 3.12; ao subir executa `alembic upgrade head` e inicia `uvicorn app.main:app` em `0.0.0.0:8000`; `depends_on` aguarda o banco saudável; `ENVIRONMENT=production` e `DATABASE_URL` PostgreSQL são definidos no compose.
3. `frontend`: build Vite em estágio Node 22 e Nginx 1.27 servindo o SPA, com proxy de `/api/`, `/health` e `/health/ready` para `backend:8000` (mesma origem, sem CORS entre frontend e API), SPA fallback e headers básicos.

Healthchecks:

- Backend (interno): `GET /health` e `GET /health/ready` (também disponíveis em `/api/health` e `/api/health/ready`).
- Nginx (externo): `GET /health` é proxiado ao backend; `GET /health/ready` verifica o banco. Não exponha `backend:8000` publicamente; publique apenas o Nginx/proxy TLS.

Provisão inicial do superadmin (não há senha padrão; comando idempotente):

```bash
docker compose exec backend python -m app.cli create-superadmin \
  --email "superadmin@seudominio.com.br" \
  --password "SenhaForte#Unica123" \
  --name "Super Admin"
```

(Ou defina `SUPERADMIN_EMAIL`/`SUPERADMIN_PASSWORD` apenas no ambiente do comando e omita as flags.)

Checklist pós-subida:

```bash
curl -fsS http://localhost:8080/health/ready
docker compose logs -f backend
docker compose exec db psql -U barbaflow -d barbaflow -c "\dt"   # deve listar as 24 tabelas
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

4. Provisione o superadmin via CLI (item 2) e, se desejado, os planos padrão:

```bash
python -m app.cli seed-plans
```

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
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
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

Não configure HSTS no Nginx se o TLS for terminado em outro ponto; o backend já envia HSTS quando `ENVIRONMENT=production` e detecta HTTPS/`X-Forwarded-Proto: https`.

## 4. Migrações e evolução de schema

- Alembic configurado em `backend/alembic.ini` + `backend/migrations/`; migração inicial versionada `66bd6eb26592_initial_schema.py` (24 tabelas).
- Aplicar: `alembic upgrade head` (em `backend/`).
- Verificar: `alembic current` e `alembic heads`.
- Nova alteração de modelo: `alembic revision --autogenerate -m "descrição"`, **revise o arquivo gerado** e teste em banco de staging antes da produção.
- `ensure_integrity_guards()` (chamado no startup/`init_db`) garante no PostgreSQL a extensão `btree_gist` e a constraint `excl_appointments_professional_overlap` (EXCLUDE `tsrange` + `professional_id` para status ativos). Em SQLite (apenas dev/teste) cria triggers equivalentes. Portanto o usuário do banco precisa permissão para `CREATE EXTENSION` (ou peça ao DBA para criar `btree_gist` previamente).
- Rollback de schema: `alembic downgrade -1` somente com janela de manutenção e backup verificado.

## 5. Backup e restauração (PostgreSQL)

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

- Faça backup antes de cada `alembic upgrade`.
- Guarde dumps criptografados em storage externo com retenção (ex.: 7 diários, 4 semanais, 12 mensais).
- **Teste a restauração periodicamente** em ambiente separado e valide login + `/health/ready` + algumas consultas.
- Faça também backup de segredos/variáveis (no cofre de segredos) e do código/versão (tag Git).

## 6. Ativação das integrações externas

| Integração | Variáveis | Passos para ativar | Sem configuração |
| --- | --- | --- | --- |
| PostgreSQL | `DATABASE_URL` | Provisionar banco, `alembic upgrade head` | Produção recusa iniciar com SQLite |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Criar produto/preços ou usar Checkout dinâmico já implementado; apontar webhook para `https://SEU_DOMINIO/api/webhooks/stripe` com eventos `checkout.session.completed`, `customer.subscription.*`, `invoice.*`; copiar o signing secret | Checkout retorna HTTP 503 explícito; webhook retorna 503 |
| SMTP | `SMTP_HOST`, `SMTP_FROM`, `SMTP_PORT`, `SMTP_USE_TLS`, `SMTP_USER`, `SMTP_PASSWORD` | Usar credenciais do provedor (SES, Postmark, SendGrid SMTP etc.); testar em staging | Notificações de e-mail e token dereset ficam `not_configured`; use `reset-password` via CLI como fallback operacional |
| WhatsApp Cloud API | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION` | App Meta Business, número aprovado, token permanente; consentimento do cliente é obrigatório no agendamento | Notificações de WhatsApp ficam `not_configured` |
| Sentry | `SENTRY_DSN` | Criar projeto FastAPI e definir DSN | Apenas logs estruturados JSON com `request_id` (sem relatório de erros externo) |

Notas:

- Notificações são enfileiradas em `notifications`. Com SMTP/WhatsApp configurados, `POST /api/barber/notifications/process` (owner/manager) tenta o envio; falhas incrementam `attempts` com backoff exponencial (`2 ** attempts` minutos) até `max_attempts` (`failed`). Sem configuração, o status permanece `not_configured` e nenhum envio é simulado.
- O processamento é manual/agendado pela aplicação (`CLI process-notifications`, `send-reminders`). Se quiser envio automático, inclua um cron/worker chamando o CLI a cada poucos minutos (ex.: a cada 5 min) no ambiente escolhido.
- Webhooks Stripe são idempotentes via tabela `webhook_events` (`UNIQUE(provider, event_id)`), com verificação HMAC e tolerância de 5 minutos.
- Tokens de redefinição de senha: quando SMTP não está configurado, o endpoint responde de forma genérica e não envia nada; o operador usa `python -m app.cli reset-password --email ... --password ...`.

## 7. Monitoramento e operação

- Logs estruturados JSON (`LOG_LEVEL`), incluindo `request_id` propagado em `X-Request-ID` e duração das requisições; colete por agente (Docker/CloudWatch/Loki etc.).
- `GET /health/ready` verifica o banco (use como readiness probe; `/health` é liveness).
- Sentry opcional via `SENTRY_DSN` (não inicializado sem DSN).
- Rate limiting em memória por processo (janela deslizante): buckets `general`, `auth` e público (30/min por IP para criação de agendamento público e lookup). Em múltiplas réplicas, cada instância tem seu próprio contador — para limite global consistente, coloque WAF/rate limit no proxy ou evolua para Redis (ver `docs/ROADMAP.md`).
- Backups e teste de restauração (seção 5) fazem parte da operação obrigatória.

## 8. O que ainda está pendente de verificação real

- Subir o `docker-compose.yml` em ambiente com Docker e validar PostgreSQL em runtime (extensão `btree_gist`, constraint de exclusão de agenda, migração Alembic e restore).
- Executar checkout/webhook do Stripe em modo de teste com chaves reais de sandbox.
- Enviar e-mail real via SMTP e mensagem real via WhatsApp Cloud API.
- Receber eventos no Sentry.
- Estimativa de custos, escolha de domínio/provedor e provisionamento de TLS/CI/CD de deploy — decisões operacionais fora deste ambiente.

Nenhuma dessas integrações é apresentada como "ativa" enquanto as credenciais e a validação real não existirem.
