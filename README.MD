# BarbaFlow

SaaS multi-tenant de gestão e agendamento online para barbearias. Reúne página pública de agendamento, **conta própria de cliente**, painel completo da barbearia (agenda, serviços, profissionais, clientes, financeiro e notificações) e painel de administração da plataforma (barbearias, usuários, auditoria e configurações).

> **Escopo atual:** não há checkout, cobrança online, assinaturas SaaS, pagamentos por gateway nem integração com WhatsApp. O controle financeiro é interno e manual, feito dentro do painel da barbearia (valores, forma de pagamento, recebidos, pendentes, despesas, lucro e CSV). As **notificações internas (in-app)** funcionam sempre; os **e-mails transacionais** usam SMTP real e, sem SMTP configurado, ficam registrados como `not_configured` — nada é simulado.
>
> **Estado:** aplicação completa em código, com backend, frontend, migrações, testes e documentação. A revisão final adicionou scripts de início/parada no Windows, configuração local persistente (`backend/.env`), endurecimento de sessão/configuração de produção, correções de validação e RBAC do barbeiro. PostgreSQL em runtime, Docker, SMTP real e Sentry **não foram executados com credenciais/serviços reais** neste ambiente; o que foi validado localmente está em [Testes e qualidade](#testes-e-qualidade).

## Sumário

- [Stack](#stack)
- [Funcionalidades](#funcionalidades)
- [Estrutura do repositório](#estrutura-do-repositório)
- [Início rápido no Windows (scripts)](#início-rápido-no-windows-scripts)
- [Começando localmente](#começando-localmente)
- [Guia do dia a dia](#guia-do-dia-a-dia)
- [Primeiro dono e barbearia (CLI)](#primeiro-dono-e-barbearia-cli)
- [Conta de cliente](#conta-de-cliente)
- [Barbeiros, acessos e permissões](#barbeiros-acessos-e-permissões)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [CLI administrativa](#cli-administrativa)
- [Notificações e SMTP](#notificações-e-smtp)
- [Backup e restauração](#backup-e-restauração)
- [Solução de problemas](#solução-de-problemas)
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
| Frontend | React 18, TypeScript, Vite 6, React Router 7, Lucide Icons |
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
- **Permissões por papel (`owner`, `manager`, `barber`):** o backend aplica RBAC em todas as rotas. Dono/gerente gerenciam catálogo, horários, financeiro, configurações e notificações da equipe; o **barbeiro** vê a própria agenda/visão geral e os clientes com quem tem atendimento, gerencia apenas os próprios atendimentos (status, reagendamento) e não acessa financeiro, configurações, auditoria nem exportação/anonimização. Desativar um profissional vinculado também desativa o login do barbeiro. Itens restritos são ocultados na navegação e as páginas administrativas bloqueiam acesso direto por URL.

### Plataforma (`/plataforma`, somente superadmin)
- Indicadores globais (barbearias, ativas, suspensas, usuários, clientes, agendamentos), barbearias (criação com proprietário, edição, suspensão/reativação), usuários (ativar/desativar), auditoria global e configurações da plataforma.
- Sem planos, assinaturas, checkout ou cobrança SaaS nesta fase.
- Superadmin inicial é provisionado **apenas via CLI**, sem senha padrão hardcoded.

### Multi-tenant e segurança
- Isolamento por `tenant_id` em todas as tabelas de negócio; contexto de tenant via header `X-Tenant-Id` validado contra `tenant_members` (nunca confiando no frontend).
- Autenticação e sessão: Argon2, política de força, bloqueio temporário após tentativas falhas, rate limiting, rotação atômica de refresh token em cookie `httpOnly`/`SameSite`/`Secure` (produção exige `COOKIE_SECURE=true` e HTTPS), revogação de sessões em logout/reset/troca de senha/desativação de usuário, CORS por allowlist, headers de segurança e CSP.
- Validação Pydantic rejeita campos obrigatórios enviados como `null` (422 em vez de 500) e respostas 422 não ecoam senhas/tokens.
- Agenda protegida contra sobreposição por triggers (SQLite, desenvolvimento/testes) e constraint de exclusão PostgreSQL (`btree_gist`).
- Auditoria de ações sensíveis, logs estruturados com `X-Request-ID`, health/readiness. Isolamento por tenant validado também em E2E com uma segunda barbearia.

## Estrutura do repositório

```text
barbaflow/
├─ backend/
│  ├─ app/
│  │  ├─ api/routes/      # auth, client, platform, barber, barber_catalog, appointments,
│  │  │                   # finance, barber_notifications, public, health
│  │  ├─ core/            # config, security, rate_limit, logging, timeutils
│  │  ├─ db/              # base, models (24 tabelas da aplicação + alembic_version), session
│  │  ├─ schemas/         # contratos Pydantic (inclui client.py)
│  │  ├─ services/        # booking, billing, notifications, audit, helpers
│  │  ├─ cli.py           # comandos administrativos
│  │  └─ main.py          # app FastAPI, middlewares, SPA opcional
│  ├─ migrations/         # Alembic (inicial + 9b3f5c7d1a20 contas de cliente/in-app)
│  ├─ tests/              # 67 testes (unitários, integração, segurança, isolamento, revisão final)
│  ├─ .env                # NÃO versionado: configuração local persistente (criado neste ambiente)
│  ├─ Dockerfile
│  ├─ requirements.txt / requirements-dev.txt / pyproject.toml
│  └─ barberup.db         # banco legado preservado apenas para importação (não usar em produção)
├─ frontend/
│  ├─ src/                # landing, área do cliente, painel da barbearia, plataforma
│  ├─ e2e/                # 12 fluxos Playwright + script de seed/servidor
│  ├─ Dockerfile / nginx.conf
│  └─ playwright.config.ts
├─ docs/                  # auditoria, arquitetura, segurança, roadmap, fluxo git
├─ docker-compose.yml
├─ start-barbaflow.ps1    # inicia backend + frontend em janelas separadas (Windows)
├─ stop-barbaflow.ps1     # encerra os servidores locais com segurança
├─ .env.example
├─ DEPLOYMENT.md
└─ README.MD
```

## Início rápido no Windows (scripts)

Para quem já tem o ambiente preparado (venv em `backend\.venv`, `node_modules` em `frontend`, `backend\.env` e banco local), na raiz do projeto:

```powershell
powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1
```

O script `start-barbaflow.ps1`:

- abre **duas janelas PowerShell separadas** — backend (`uvicorn app.main:app` em `127.0.0.1:8000`) e frontend (`npm run dev` em `127.0.0.1:5173`);
- usa a configuração persistente de `backend\.env` (não depende de variáveis digitadas no terminal);
- **não** recria usuários, **não** executa provisionamento/seed e **não** apaga ou altera o banco;
- aguarda o backend responder `GET /api/health` e a porta do frontend abrir, mostrando as URLs;
- se uma porta já estiver em uso pelo próprio BarbaFlow, informa e não inicia duplicado;
- pode ser fechado o terminal que chamou o script: as duas janelas continuam rodando.

URLs após iniciar:

- Site: `http://localhost:5173` · Login da equipe: `http://localhost:5173/login` · Área do cliente: `http://localhost:5173/cliente`
- API/health: `http://127.0.0.1:8000/api/health` · documentação (somente desenvolvimento): `http://127.0.0.1:8000/docs`

Para **encerrar os dois servidores** (funciona também após reiniciar o Windows, pois usa as portas 8000/5173):

```powershell
powershell -ExecutionPolicy Bypass -File .\stop-barbaflow.ps1
```

O `stop-barbaflow.ps1` encerra somente processos que estejam ouvindo nas portas 8000/5173 e correspondam ao uvicorn/Vite deste projeto; se outro programa estiver usando a porta, apenas avisa e não o encerra. Dados, usuários, `.env` e bancos não são tocados. Também é possível usar `Ctrl+C` em cada janela.

Para **reiniciar sem perder dados**: rode o `stop`, depois o `start` novamente. O banco usado é `backend/data/barbaflow.db` (configurado em `backend\.env`); o dono, a barbearia e os atendimentos já cadastrados continuam intactos — nada precisa ser recriado.

### Configuração persistente já criada neste ambiente

O arquivo `backend\.env` (ignorado pelo Git) existe apenas nesta máquina e contém:

- `ENVIRONMENT=development`, `DEBUG=false`, `LOG_LEVEL=INFO`
- `DATABASE_URL=sqlite:///./data/barbaflow.db`
- `AUTO_CREATE_SCHEMA=false` (o schema é versionado por Alembic; o banco existente é preservado)
- `JWT_SECRET` aleatório forte (64 caracteres) gerado com `secrets.token_urlsafe(48)` — **não** é exibido em logs/documentação
- `COOKIE_SECURE=false`, `COOKIE_SAMESITE=lax` (HTTP local)
- `CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173`, `FRONTEND_URL` e `PUBLIC_BASE_URL` locais
- `TRUST_PROXY_HEADERS=false`, limites padrão (`RATE_LIMIT_PER_MINUTE=240`, `LOGIN_RATE_LIMIT_PER_MINUTE=12`) e SMTP vazio (notificações in-app funcionam; e-mails ficam `not_configured`)

O template para uma máquina nova é `backend\.env.development.example`. Nunca versione o `.env` real.

## Começando localmente

Pré-requisitos: Python 3.12+, Node.js 20+ e (para E2E) Google Chrome instalado. Não é necessário Docker para desenvolvimento.

### 1. Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt

# Crie a configuração local persistente apenas se backend\.env ainda não existir:
Copy-Item .env.development.example .env
.\.venv\Scripts\python.exe -c "import secrets; print(secrets.token_urlsafe(48))"
# Edite backend\.env e cole o valor em JWT_SECRET. Recomendado: AUTO_CREATE_SCHEMA=false.

# Crie/atualize o schema pelo Alembic (não apaga dados existentes):
.\.venv\Scripts\python.exe -m alembic upgrade head

# Provisionamento inicial (somente se ainda não existir superadmin/dono):
.\.venv\Scripts\python.exe -m app.cli create-superadmin --email "super@barbaflow.com" --password "SuaSenha#Forte123" --name "Super Admin"
.\.venv\Scripts\python.exe -m app.cli create-tenant-owner `
  --shop-name "Minha Barbearia" --slug minha-barbearia `
  --owner-name "Nome do Dono" --owner-email "dono@minhabarbearia.com" `
  --owner-password "SuaSenha#Forte123"
# Opcional para demonstração com dados de exemplo (inclui dono e barbeiro demo):
.\.venv\Scripts\python.exe -m app.cli seed-demo --slug demo --name "Barbearia BarbaFlow Demo" --email "dono@demo.barbaflow.com" --password "SuaSenha#Forte123"
```

> **Atenção:** se `backend\data\barbaflow.db` já existir (como neste ambiente), **não** execute `init-db` nem apague o arquivo; use `alembic upgrade head` e apenas os comandos de provisionamento de contas que ainda não existem. Faça backup antes de qualquer migração.

- API: `http://127.0.0.1:8000` · documentação interativa (apenas fora de produção): `http://127.0.0.1:8000/docs`
- Health: `GET /health` · Readiness: `GET /health/ready` · equivalentes em `/api/health` e `/api/health/ready`
- O `seed-demo` gera uma barbearia com serviços, profissionais, horários, clientes, lançamentos financeiros e uma conta de barbeiro demo (`--barber-email`, padrão `barbeiro@demo.barbaflow.local`). O login demo é vinculado ao primeiro profissional (“Rafael Almeida”) para gerenciar a própria agenda. Se `--password` não for informado, uma senha aleatória é gerada e exibida na saída. Use apenas em desenvolvimento.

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

Ou, com o ambiente já instalado, use `.\start-barbaflow.ps1` / `.\stop-barbaflow.ps1` conforme o início rápido acima. Para rodar manualmente o backend: `.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000` (dentro de `backend`).

### 3. Build de produção (single-origin opcional)

```powershell
cd frontend
npm run build          # gera frontend/dist
cd ..\backend
# Com ENVIRONMENT=production e PostgreSQL configurado, o FastAPI serve o SPA automaticamente se frontend/dist existir
```

O caminho do build pode ser alterado por `FRONTEND_DIST`. No `docker-compose.yml` o frontend é servido por Nginx e faz proxy de `/api` para o backend.

## Guia do dia a dia

### Acessar cada painel

| Perfil | Como entrar | Onde cai |
| --- | --- | --- |
| Dono / gerente / barbeiro | `http://localhost:5173/login` | `/app` (painel da barbearia) |
| Superadmin da plataforma | `http://localhost:5173/login` | `/plataforma` |
| Cliente | `http://localhost:5173/cliente/login` ou `/cliente/cadastro` | `/cliente` |
| Cliente sem conta (agendamento público) | `http://localhost:5173/b/<slug-da-barbearia>` | Confirmação + link `/meus-agendamentos?token=...` |

O login da equipe e o login de cliente são separados. Uma conta de cliente nunca acessa `/app` ou `/plataforma`; uma conta de equipe não entra pela área do cliente.

### Painel do dono (`/app`)

- **Visão geral:** atendimentos de hoje, próximos, indicadores do período e atalhos.
- **Agenda:** abra por dia/semana/mês/lista, filtre por profissional/status e busque por cliente ou código. Clique em um atendimento para ver histórico, avançar status (confirmar → iniciar → concluir/cancelar/no-show), reagendar e, para dono/gerente, registrar pagamento quando concluído. O botão “Novo agendamento” cria um atendimento manual escolhendo cliente existente ou informando nome/telefone.
- **Serviços:** cadastro/edição/ativação/desativação de serviços com nome, descrição, categoria, **preço (R$) e duração (min)**, vínculo de profissionais e ordem. Serviço com atendimento futuro ativo não pode ser excluído — desative-o. O nome de um serviço removido continua reservado no histórico (a API responde 409 se tentar reutilizá-lo).
- **Profissionais (barbeiros):** cadastro/edição de nome, contato, bio, serviços que realiza, expediente semanal (botão “Expediente”) e status ativo/inativo. Profissional com atendimento futuro ativo não pode ser excluído — desative-o. Desativar um profissional vinculado também desativa o login do barbeiro correspondente.
- **Horários:** horário de funcionamento por dia da semana (abertura, fechamento, intervalo), expediente por profissional e bloqueios de agenda (dia inteiro, profissional específico ou motivo).
- **Clientes:** busca, cadastro, edição, histórico de atendimentos, consentimentos de e-mail/marketing. Dono/gerente também exportam os dados do cliente e anonimizam (LGPD). O barbeiro vê somente clientes com quem já tem atendimento e em modo leitura.
- **Financeiro (dono/gerente):** recebidos, pendentes, despesas, lucro estimado, pagamentos, despesas e exportação CSV. É controle interno/manual; nenhum lançamento cobra do cliente automaticamente. Excluir pagamento é permitido apenas ao proprietário.
- **Notificações:** aba “Minha central” (in-app, todos os papéis) e, para dono/gerente, aba “Envios e fila” com status do SMTP, processamento da fila de e-mails e geração de lembretes.
- **Configurações (dono/gerente):** dados públicos da barbearia (nome, slug, descrição, logo, contato, endereço, cidade/UF/CEP, fuso IANA) e regras de agendamento (antecedência mínima, antecedência máxima em dias, janela de cancelamento, permitir cancelamento pelo cliente, passo dos horários, confirmação automática).
- **Auditoria (somente proprietário):** histórico de ações da barbearia.

### Painel do barbeiro (`/app` como papel `barber`)

- Vê **apenas** os atendimentos do(s) profissional(is) vinculado(s) ao seu login e pode avançar status, reagendar e consultar histórico desses atendimentos.
- A visão geral, a agenda, os clientes e os bloqueios exibidos são limitados ao próprio expediente. Não acessa financeiro, configurações, auditoria nem exportação/anonimização; essas páginas mostram “Acesso restrito à gestão” mesmo se a URL for digitada diretamente.
- A central de notificações in-app é individual (marca lida/todas). Por regra da equipe, todo novo agendamento ainda gera um alerta in-app para cada membro ativo (dono, gerente e barbeiros), mesmo que seja de outro profissional.

### Área do cliente (`/cliente`)

- Cadastro/login próprios, agendamento em barbearias ativas, visualização dos próprios agendamentos e notificações, cancelamento e reagendamento dentro das regras da barbearia.
- A página pública `/b/:slug` continua disponível sem login; o comprovante traz código e link seguro de gerenciamento.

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
- O vínculo é feito por `customers.user_id` (mesma barbearia) ou por telefone já existente na barbearia; se o telefone já pertencer a outro usuário, a API responde 409. Se o cadastro antigo já tiver e-mail diferente do e-mail da nova conta, a API também responde 409 para evitar que alguém tome o histórico apenas informando o telefone. Contas públicas nunca recebem papel de equipe/superadmin.
- **Limitação conhecida:** não há verificação de posse por SMS/código enviado ao telefone nem confirmação de e-mail. O vínculo por telefone (quando o cadastro antigo não tem e-mail) depende de o telefone ser real do cliente; não use essa área para dados sensíveis sem adicionar verificação.
- No primeiro agendamento autenticado, o backend cria/localiza o `Customer`, vincula `user_id`, marca `source="client"` e emite notificações transacionais. O cliente acompanha tudo em `/cliente` e `/cliente/notificacoes`.
- A conta de equipe (dono, gerente, barbeiro) não é criada por cadastro público; é provisionada por CLI/plataforma.

## Barbeiros, acessos e permissões

- O dono cadastra/edita/ativa/desativa o **profissional** pelo site em `/app/profissionais` (nome, contato, serviços, expediente, status). Essa é a identidade operacional do barbeiro na agenda e na página pública.
- O **login de acesso ao painel** do barbeiro é provisionado pela CLI e vinculado a um profissional existente (a partir de `backend/`, com a venv):

```powershell
.\.venv\Scripts\python.exe -m app.cli create-barber-access `
  --tenant-slug minha-barbearia `
  --professional-id 1 `
  --email "barbeiro@minhabarbearia.com" `
  --password "SenhaForte#Barbeiro123"
```

- O comando cria (ou atualiza) o usuário `platform_role="user"`, o vínculo `tenant_members.role="barber"` e grava `professionals.user_id`. Se o e-mail já existir, atualiza a senha e revoga as sessões antigas; recusa e-mail de superadmin, de cliente ou usuário com outro papel na mesma barbearia. A senha também pode vir da variável `BARBAFLOW_BARBER_PASSWORD`. O profissional precisa estar ativo; para redefinir a senha depois, rode o mesmo comando com o mesmo e-mail.
- **Limitação conhecida:** ainda **não há tela** no painel do dono para convidar/criar o login do barbeiro nem para redefinir a senha dele; isso é feito pela CLI acima. O dono consegue ativar/desativar o profissional pelo site (o que também ativa/desativa o vínculo do login), mas a criação inicial do acesso exige a CLI.
- Regras aplicadas pelo backend para `barber`: somente atendimentos, clientes e visão geral do próprio profissional; criação/edição de atendimento apenas para o próprio expediente; sem acesso a catálogo (escrita), financeiro, configurações, auditoria, exportação/anonimização e processamento de fila. Tentar ID de atendimento/cliente de outro profissional retorna 404; tentar criar/editar para outro profissional retorna 403.
- `manager` tem permissões de gestão equivalentes ao dono em catálogo, agenda, financeiro e configurações, exceto excluir pagamento e ver auditoria (somente `owner`). Não há tela de provisionamento de `manager`; hoje é um papel de banco/CLI.

## Variáveis de ambiente

Todas as variáveis estão documentadas em [`.env.example`](.env.example). Resumo:

| Grupo | Variáveis | Observações |
| --- | --- | --- |
| Aplicação | `ENVIRONMENT`, `LOG_LEVEL`, `APP_VERSION` | `production` ativa validações rígidas e desativa `/docs` |
| Banco | `DATABASE_URL`, `AUTO_CREATE_SCHEMA` | Em produção SQLite é rejeitado; use `postgresql+psycopg://...` e `AUTO_CREATE_SCHEMA=false` |
| Segurança | `JWT_SECRET`, `ACCESS_TOKEN_MINUTES`, `REFRESH_TOKEN_DAYS`, `COOKIE_SECURE`, `COOKIE_SAMESITE` | Produção exige `JWT_SECRET` ≥ 32 caracteres aleatórios (rejeita `dev`/`change`/`troque`), `COOKIE_SECURE=true`; `COOKIE_SAMESITE` aceita `lax`/`strict`/`none` |
| Rede | `CORS_ORIGINS`, `FRONTEND_URL`, `PUBLIC_BASE_URL`, `TRUST_PROXY_HEADERS` | Produção exige origens https explícitas (sem `*`) e `FRONTEND_URL`/`PUBLIC_BASE_URL` https; `TRUST_PROXY_HEADERS=true` só atrás de proxy confiável |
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
| `reset-password --email --password` | Redefine a senha de um usuário (fallback quando SMTP não está configurado); revoga sessões e tokens de reset pendentes |
| `create-barber-access --tenant-slug --professional-id --email (--password \| BARBAFLOW_BARBER_PASSWORD)` | Cria/atualiza o login de um barbeiro, vincula ao profissional e ao vínculo `barber` |
| `import-legacy --path backend/barberup.db` | Importa usuários do banco legado BarberUp preservando hashes bcrypt (convertidos no próximo login) |
| `seed-demo --slug --name --owner-name --email --password [--barber-email]` | Cria barbearia de demonstração com dados reais de exemplo (somente desenvolvimento) |
| `send-reminders` | Enfileira lembretes dos atendimentos das próximas 24h |
| `process-notifications` | Processa a fila de e-mails pendentes (envia somente se SMTP configurado) |

## Notificações e SMTP

- **Central in-app:** todo novo agendamento gera um alerta in-app para cada membro ativo da equipe (dono, gerente, barbeiro). Confirmação, cancelamento, reagendamento e lembretes geram avisos in-app para o cliente vinculado à conta. Funciona independentemente do SMTP. Cada usuário só lê/marca as próprias notificações.
- **E-mail real via SMTP:** `SMTP_HOST` + `SMTP_FROM` habilitam o envio (`SMTP_USE_TLS=true` usa STARTTLS; login opcional com `SMTP_USER`/`SMTP_PASSWORD`). Eventos transacionais (`booking_confirmed`, `booking_cancelled`, `booking_rescheduled`, `password_reset`) são enviados mesmo sem consentimento de marketing; `booking_created`/`booking_reminder` exigem `consent_email`. O e-mail do novo agendamento vai para o e-mail público da barbearia, se cadastrado.
- **Sem SMTP:** cada registro de e-mail nasce com status `not_configured`; nenhum envio é simulado. A central in-app continua registrando status `delivered`.
- **Fila e testes:** em `/app/notificacoes` (dono/gerente, aba “Envios e fila”) ou via `GET /api/barber/notifications/status`, `POST /api/barber/notifications/process`, `POST /api/barber/notifications/reminders`, além da CLI `process-notifications`/`send-reminders`. O status só vira `sent` após `smtplib.SMTP.send_message` real; falhas incrementam `attempts`, guardam `last_error` e aplicam backoff (`2**attempts` minutos) até `max_attempts` (`failed`).
- **Como testar SMTP localmente:** configure as variáveis `SMTP_*` (por exemplo um servidor de testes como MailHog/aiosmtpd em `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_USE_TLS=false`, `SMTP_FROM=no-reply@seudominio.test`), reinicie o backend, agende ou gere lembretes e clique em “Processar fila”. O e-mail deve aparecer no servidor de teste e o status mudar para “Enviado”.

## Backup e restauração

### SQLite local (desenvolvimento)

O banco fica em `backend/data/barbaflow.db` (mais `-wal`/`-shm` enquanto o servidor roda). Para um backup consistente, pare os servidores antes de copiar:

```powershell
powershell -ExecutionPolicy Bypass -File .\stop-barbaflow.ps1
New-Item -ItemType Directory -Force backups | Out-Null
Copy-Item backend\data\barbaflow.db "backups\barbaflow-$(Get-Date -Format yyyyMMdd-HHmmss).db"
powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1
```

Para restaurar (substitui o banco atual — guarde o atual antes):

```powershell
powershell -ExecutionPolicy Bypass -File .\stop-barbaflow.ps1
Copy-Item backups\barbaflow-AAAAAMMDD-HHMMSS.db backend\data\barbaflow.db -Force
powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1
```

Notas importantes:

- `backend/data/` e `*.db` estão no `.gitignore`; nunca versione bancos. Neste ambiente já existem backups em `backend/data/backup-20261224-*.db`; o backup `backup-20261224-180259.db` foi feito com a API de backup do SQLite antes da revisão final e contém o dono/tenant originais.
- O backup online (sem parar servidor) pode ser feito com a API `sqlite3.Connection.backup`, que inclui o conteúdo do WAL; cópias manuais apenas do `.db` com o servidor rodando podem ficar inconsistentes.
- **Não apague** `backend/data/barbaflow.db` nem `backend/barberup.db` (legado). Para uma máquina nova, o banco é criado por `alembic upgrade head` (ou `init-db` em desenvolvimento) e depois provisionado via CLI.
- Em produção PostgreSQL, use `pg_dump`/`pg_restore` conforme [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Solução de problemas

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| `start-barbaflow.ps1` não executa / “execução de scripts desabilitada” | Política do PowerShell | Rode com `powershell -ExecutionPolicy Bypass -File .\start-barbaflow.ps1` |
| “Backend ja esta rodando na porta 8000” ou “Frontend ja esta rodando” | Já existe instância (ou outro processo) na porta | Use o site normalmente ou rode `.\stop-barbaflow.ps1`. O script não inicia duplicado |
| “Backend nao respondeu em .../api/health” | Erro na janela do backend, `.env` inválido ou banco bloqueado | Leia a janela “BarbaFlow Backend”; confira `backend\.env`; rode `.\stop-barbaflow.ps1` e tente de novo |
| `Arquivo de configuracao nao encontrado: backend\.env` | `.env` não criado | Copie `backend\.env.development.example` para `backend\.env` e gere um `JWT_SECRET` forte (não sobrescreva um `.env` existente) |
| `Python da venv nao encontrado` / `node_modules nao encontrado` | Ambiente não instalado | Siga “Começando localmente”: crie `backend\.venv` com `pip install -r requirements.txt -r requirements-dev.txt` e rode `npm install` em `frontend` |
| Tela de login não mantém sessão ao recarregar | Em produção/local com HTTPS, `COOKIE_SECURE=true` e site acessado por HTTP (ou domínio diferente do configurado) | Acesse via HTTPS e configure `FRONTEND_URL`/`PUBLIC_BASE_URL`/`CORS_ORIGINS` com o mesmo domínio; em desenvolvimento local use `COOKIE_SECURE=false` e `http://localhost:5173` |
| “Sessão expirada” | Access token expira em 15 min; refresh expira em 7 dias ou foi revogado (logout, troca/reset de senha, desativação) | Faça login novamente. Se persistir, verifique cookies/HTTPS e o relógio do servidor |
| Login bloqueado (“Muitas tentativas de login”) | 5 falhas em 15 min para o e-mail ou limite de 12/min por IP | Aguarde a janela ou use `reset-password` via CLI; atrás de proxy, configure `X-Forwarded-For` confiável |
| Não chega e-mail de recuperação/notificação | SMTP não configurado (`not_configured`) | Funciona por desenho; use a central in-app e o fallback `python -m app.cli reset-password --email ... --password ...`. Para envio real, configure `SMTP_*` e processe a fila |
| E2E falha dizendo que a porta já está em uso / `reuseExistingServer` | Servidores locais rodando nas portas 8000/5173 | Rode `.\stop-barbaflow.ps1` antes de `npm run test:e2e` (o Playwright recria `backend/data/e2e.db` e sobe servidores próprios) |
| `npm run build`/E2E após atualizar código | `node_modules` desatualizado (ex.: React Router 7) | Rode `npm install` em `frontend` |
| Erro 409 ao criar serviço | Já existe serviço com esse nome (inclusive removido, cujo nome fica reservado pelo histórico) | Escolha outro nome ou edite o serviço existente |
| Barbeiro sem agenda / “sem permissão” | Login não vinculado a um profissional ativo, ou profissional desativado | Use `create-barber-access` vinculando ao `--professional-id` correto e mantenha o profissional ativo |
| Cliente não vê histórico antigo | Cadastro antigo tem e-mail diferente da conta ou telefone já vinculado a outro usuário | Regularize o cadastro na barbearia (edite o e-mail/telefone do cliente no CRM) ou use a conta correta |
| Banco “database is locked” | Duas instâncias/processos escrevendo no mesmo SQLite ou backup manual em execução | Rode `stop-barbaflow.ps1`, verifique processos remanescentes e use apenas uma instância local |
| `pip-audit`/`npm audit` | Auditoria de dependências | Execute `backend\.venv\Scripts\python.exe -m pip_audit` (após instalar `pip-audit`) e `npm audit` em `frontend`; nesta revisão ambos ficaram sem vulnerabilidades conhecidas |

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

- **Backend:** `ruff check app tests` sem achados e **67 testes passando** (autenticação, segurança, isolamento entre tenants, agendamento público, painel, financeiro, contas de cliente, notificações in-app/SMTP, provisionamento inicial, ausência de rotas/chamadas de checkout e WhatsApp, health, validação de nulos, RBAC do barbeiro, fila por tenant, CLI de acesso de barbeiro).
- **Frontend:** ESLint sem erros, `tsc --noEmit` sem erros e `vite build` concluindo.
- **E2E (Playwright/Chrome):** **12 fluxos passando** — os 11 anteriores (landing, proteção de rotas, agendamento público em 7 etapas, agenda/status/pagamento, edição/cancelamento/consulta por código, cadastro de cliente e isolamento de área, login/agendamento/notificações/cancelamento do cliente, separação de logins, barbeiro com permissões restritas + agenda própria + bloqueio de páginas administrativas, fila de notificações sem SMTP, painel superadmin) e um novo fluxo de **isolamento entre duas barbearias** (superadmin cria a segunda empresa, a dona entra pela interface e o dono da demo recebe 404/403 ao tentar acessar dados cruzados). O `playwright.config.ts` sobe backend e frontend automaticamente, recriando `backend/data/e2e.db` com dados de teste. Requer portas `8000` e `5173` livres (`.\stop-barbaflow.ps1` antes) e `backend/.venv` instalada.
- **Dependências:** `pip-audit` sem vulnerabilidades conhecidas após atualizar `pytest` para a faixa `>=9.0.3,<10` (instalado 9.2.0); `npm audit` com **0 vulnerabilidades** após atualizar `react-router-dom` de 6.x para `^7.18.8` (corrige advisories de open redirect/ReDoS/SSR) e revalidar lint/tsc/build/E2E.
- **Persistência local:** `backend/.env` criado (fora do Git) e servidores iniciados/parados/reiniciados com `start-barbaflow.ps1` e `stop-barbaflow.ps1`; dono `majestic7code@gmail.com`, tenant `Barbearia Teste` e vínculo `owner` preservados, `integrity_check=ok`.

### Limitações conhecidas (não simuladas)

- PostgreSQL/Docker/`psql`: não disponíveis neste ambiente; o compose/Dockerfiles e a migração foram revisados, mas **não executados** em runtime. O SQLite local foi o único banco validado; não há declaração de PostgreSQL validado.
- SMTP real e Sentry: sem credenciais/serviços; SMTP foi testado apenas com mock e o comportamento sem SMTP é `not_configured`; Sentry não inicializa sem DSN.
- Login de barbeiro e de `manager`: criados por CLI/banco (não há tela de convite no painel do dono).
- Vínculo de cliente por telefone sem verificação de posse por SMS/e-mail; contorno parcial por comparação de e-mail existente.
- Nomes de serviços removidos ficam reservados (histórico preservado); não é possível recriar com o mesmo nome.
- Rate limit em memória é por processo/instância; sem Redis/WAF em múltiplas réplicas.
- Nenhum pagamento online/checkout/WhatsApp; não há upload de arquivos (logo/avatar são URLs).
- Backups locais SQLite são manuais (ver seção própria); não há agendamento automático de backup local.

## Integrações e status real

| Integração | Código | Status neste ambiente | Comportamento sem credenciais |
| --- | --- | --- | --- |
| PostgreSQL | SQLAlchemy 2 + `psycopg` + Alembic + `docker-compose.yml` + constraint `btree_gist` | **Pendente de execução** (sem Docker/psql neste ambiente) | Produção rejeita SQLite; compose pronto para uso |
| Docker/Compose | `backend/Dockerfile`, `frontend/Dockerfile`, `frontend/nginx.conf`, `docker-compose.yml` | **Pendente de execução** (Docker indisponível) | Arquivos revisados; `COOKIE_SECURE` padrão `true` e URLs `https` no compose para produção atrás de TLS |
| SMTP | Envio real via `smtplib` (notificações e recuperação de senha) | **Não configurado** | E-mails ficam como `not_configured`; central in-app segue funcionando; nenhum e-mail é simulado |
| Sentry | Inicialização opcional quando `SENTRY_DSN` existe | **Não configurado** | Apenas logs estruturados com `request_id` |

Não há integração de pagamentos/checkout nem de WhatsApp no código atual. Detalhes e procedimentos de ativação em [`DEPLOYMENT.md`](DEPLOYMENT.md).

## Banco de dados e migrações

- 24 tabelas da aplicação (`users`, `refresh_tokens`, `password_reset_tokens`, `login_attempts`, `tenants`, `tenant_members`, `plans`, `subscriptions`, `subscription_payments`, `professionals`, `services`, `professional_services`, `business_hours`, `professional_schedules`, `schedule_blocks`, `customers`, `appointments`, `appointment_status_history`, `payments`, `expenses`, `notifications`, `audit_logs`, `platform_settings`, `webhook_events`) + `alembic_version` no SQLite (25 tabelas no total local).
- Tabelas/colunas legadas (`plans`, `subscriptions`, `subscription_payments`, `webhook_events`, `tenants.whatsapp`, `customers.consent_whatsapp`) permanecem apenas para **preservar dados existentes**; o código da aplicação não as lê, escreve ou expõe.
- **Banco legado `backend/barberup.db`:** arquivo de 16 KB preservado, fora do runtime, com tabela `users` e 2 hashes bcrypt de usuários antigos; usado apenas por `import-legacy`. Não foi apagado nem alterado. Estratégia: manter o arquivo (backup fora do Git) enquanto houver migração pendente e só removê-lo do repositório após confirmar que não há mais contas a importar.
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

Checklist mínimo de produção:

- [ ] `ENVIRONMENT=production`, `DATABASE_URL` PostgreSQL, `AUTO_CREATE_SCHEMA=false` (validado por `alembic upgrade head` como job único antes do deploy).
- [ ] `JWT_SECRET` forte (≥32 caracteres aleatórios, sem `dev`/`change`/`troque`), `COOKIE_SECURE=true`, `COOKIE_SAMESITE=lax` (ou `strict`), HTTPS obrigatório no domínio público.
- [ ] `CORS_ORIGINS` com origens `https://` explícitas (sem `*`), `FRONTEND_URL` e `PUBLIC_BASE_URL` em `https://`; `TRUST_PROXY_HEADERS=true` apenas atrás de proxy confiável que substitua `X-Forwarded-For` (como o `nginx.conf` do projeto).
- [ ] Superadmin e primeiro dono/barbearia provisionados via CLI; senhas iniciais fortes e trocadas; nenhuma credencial de demo em produção.
- [ ] SMTP configurado e testado (ou aceito explicitamente como não configurado, usando `reset-password` via CLI como fallback); worker/cron para `process-notifications` e `send-reminders` se quiser envio automático.
- [ ] Backup automático do PostgreSQL, retenção externa e **teste de restauração** documentado; monitoramento de logs/`/health/ready` e Sentry (se desejado).
- [ ] Docker Compose atrás de proxy TLS (o compose usa `https://` e cookies `Secure` por padrão; não use HTTP puro em produção) ou hospedagem gerenciada equivalente.
- [ ] `pip-audit`, `npm audit`, testes backend/frontend/E2E verdes no CI; rate limit distribuído/WAF se houver mais de uma réplica; revisar as limitações conhecidas acima.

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
