# Fluxo de trabalho Git — BarbaFlow

## 1. Estado do repositório

| Item | Valor |
| --- | --- |
| Repositório oficial | `https://github.com/Majestic7code/BarberUp.git` (`origin`) |
| Diretório local | `D:\CODE_PROJECTS\barbaFlow\BarberUp` |
| Branch | `main` |
| Histórico existente | `4193f19` Initial commit → `5f91ef6` New Project → `9f0d04f` Atualização |
| Backup pré-migração | `D:\CODE_PROJECTS\barbaFlow\backups\BarberUp-pre-barbaflow-20261223-203816.zip` |
| Estado atual | Reconstrução completa **não commitada e não enviada** ao GitHub |

Nenhum force-push foi feito, nenhum commit foi reescrito e nada foi enviado ao remoto. O histórico original foi preservado.

## 2. Regras do repositório

1. **Nunca** commitar `.env`, segredos, tokens, chaves, dumps de banco ou `node_modules`/`.venv`/`dist`.
2. **Nunca** usar `git push --force`/`--force-with-lease` em `main` ou em branches compartilhadas.
3. **Nunca** fazer push automático ou sem revisão; alterações são revisadas em branch + Pull Request.
4. Commits pequenos, com mensagem no padrão Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`).
5. `main` deve permanecer estável; desenvolvimento em `feat/...`, `fix/...`, `docs/...`, `chore/...`.
6. Antes de abrir PR: rodar as verificações da seção 4 e revisar `git status`/`git diff` para garantir que nenhum arquivo sensível/gerado foi incluído.
7. O arquivo legado `backend/barberup.db` está rastreado desde o histórico original (usado apenas por `import-legacy`). Não adicione novos bancos ao Git; o `.gitignore` cobre `*.db*`, `.env`, `.venv/`, `node_modules/`, `dist/`, relatórios e artefatos.

## 3. Situação atual das alterações (não commitadas)

Resumo do que aparece no working tree:

- **Modificados:** `README.MD` (substituído pelo novo README do BarbaFlow) e remoção dos arquivos do backend legado (`backend/main.py`, `backend/app/database/*`, `backend/security/*`, `backend/routes/*`, `backend/models/*`, `backend/schemas/*`, `backend/services/*`, caches `.pyc`).
- **Novos (não rastreados):**
  - `.gitignore`, `.env.example`, `DEPLOYMENT.md`, `README.MD`, `docker-compose.yml`,
  - `backend/` reconstruído: `app/`, `migrations/`, `tests/`, `alembic.ini`, `requirements*.txt`, `pyproject.toml`, `Dockerfile`, `.dockerignore`, `.env.development.example`,
  - `frontend/` completo: `src/`, `e2e/`, configurações, `Dockerfile`, `nginx.conf`, `package.json`, `package-lock.json`, `.dockerignore`,
  - `docs/` (auditorias, arquitetura, roadmap, este documento).
- **Ignorados corretamente pelo `.gitignore`:** `backend/.venv/`, `backend/data/`, `backend/.pytest_cache/`, `backend/.ruff_cache/`, `frontend/node_modules/`, `frontend/dist/`, `frontend/test-results/`, `frontend/playwright-report/`, `frontend/e2e-last-run.log`, `__pycache__/`, `*.db*` (os não rastreados).

Recomendação: revisar com `git status` e `git diff --stat`, criar uma branch (ex.: `feat/barbaflow-saas`) e commitar de forma organizada. Não fazer push sem revisão humana.

Exemplo de organização de commits (quando for commitar):

```powershell
git switch -c feat/barbaflow-saas
git add .gitignore .env.example README.MD README.md 2>$null
git add backend/requirements.txt backend/requirements-dev.txt backend/pyproject.toml backend/alembic.ini backend/Dockerfile backend/.dockerignore backend/.env.development.example backend/migrations backend/app backend/tests
git add frontend/package.json frontend/package-lock.json frontend/tsconfig.json frontend/vite.config.ts frontend/eslint.config.js frontend/index.html frontend/public frontend/playwright.config.ts frontend/e2e frontend/src frontend/Dockerfile frontend/nginx.conf frontend/.dockerignore
git add docs DEPLOYMENT.md docker-compose.yml README.md
git status
git commit -m "feat: reconstruir BarbaFlow como SaaS multi-tenant de barbearias"
```

> Observação: em Windows (filesystem case-insensitive), `README.MD` e `README.md` são o mesmo arquivo; use `git mv` em duas etapas se quiser normalizar o nome no índice (ex.: `git mv README.MD README.tmp && git mv README.tmp README.md`). O conteúdo novo já está no arquivo.

## 4. Verificações antes de commit/PR

```powershell
# Backend
cd backend
.\.venv\Scripts\ruff.exe check app tests
.\.venv\Scripts\python.exe -m pytest

# Frontend
cd ..\frontend
npm.cmd run lint
npm.cmd run build
npm.cmd run test:e2e

# Revisão de conteúdo
cd ..
git status --short
git diff --stat
git diff --cached --name-only   # após git add
```

Critérios: ruff sem erros, 49 testes backend passando, lint sem erros, build TS/Vite concluindo, 5 testes E2E passando, nenhum segredo/arquivo gerado no stage. E2E requer portas 8000 e 5173 livres, `backend/.venv` instalada e Google Chrome instalado.

## 5. Branches e Pull Request

- `main`: código estável/deployável.
- `feat/<escopo>`: novas funcionalidades; `fix/<escopo>`: correções; `docs/<escopo>`; `chore/<escopo>`.
- Abrir PR descrevendo: o que mudou, por quê, riscos, evidências de teste (saídas de pytest/lint/build/E2E), impacto em migrações/env e checklist de segurança.
- Revisão obrigatória antes do merge; preferir squash merge ou merge commit conforme política do time, sem reescrever histórico de `main`.
- Tags de release (`v1.0.0`) apenas em commits revisados e com deploy validado.

## 6. Migrações e deploy no fluxo Git

- Alterações de schema entram no mesmo PR que altera modelos e migração Alembic correspondente.
- Migrações são aditivas sempre que possível; remoções destrutivas exigem plano de rollback e backup.
- Deploy de produção: build da imagem/tag do commit, rodar `alembic upgrade head` como job único, subir backend/frontend, validar `/health/ready`, monitorar logs.

## 7. Segurança no Git

- Se um segredo for exposto acidentalmente: revogar/rotacionar imediatamente, remover do arquivo, avaliar limpeza de histórico (com coordenação do time) e nunca apenas "commitar por cima".
- Habilitar no GitHub (quando disponível): branch protection em `main`, required status checks, secret scanning/push protection e Dependabot.
- Revisar permissões de colaboradores e chaves de deploy.
- O remoto e o push dependem de credenciais do mantenedor (`Majestic7code`); este ambiente não possui `gh` nem push automático autorizado.
