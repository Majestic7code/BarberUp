# Fluxo de trabalho Git — BarbaFlow

## 1. Estado do repositório

| Item | Valor |
| --- | --- |
| Repositório oficial | `https://github.com/Majestic7code/BarberUp.git` (`origin`) |
| Diretório local | `D:\CODE_PROJECTS\barbaFlow\BarberUp` |
| Branch de trabalho | `feat/gestao-sem-checkout-acesso-notificacoes` (`main` permanece estável em `6a3c846`) |
| Histórico | `4193f19` → `5f91ef6` → `9f0d04f` → `6a3c846` (BarbaFlow completo) → `dfd7b95` (backend: contas de cliente, central in-app, SMTP, remoção de checkout/WhatsApp) → commits desta entrega (frontend, E2E, docs, CLI demo) |
| Backup pré-migração | `D:\CODE_PROJECTS\barbaFlow\backups\BarberUp-pre-barbaflow-20261223-203816.zip` |
| Estado | Revisão final aplicada na branch de trabalho (commit local, **nada enviado ao remoto** — push não autorizado automaticamente) |

Nenhum force-push foi feito, nenhum commit foi reescrito e nada foi enviado ao remoto. O histórico original foi preservado.

## 2. Regras do repositório

1. **Nunca** commitar `.env`, segredos, tokens, chaves, dumps de banco ou `node_modules`/`.venv`/`dist`.
2. **Nunca** usar `git push --force`/`--force-with-lease` em `main` ou em branches compartilhadas.
3. **Nunca** fazer push automático ou sem revisão; alterações são revisadas em branch + Pull Request. **Nunca** fazer push direto em `main` nem deploy automático.
4. Commits pequenos, com mensagem no padrão Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `refactor:`).
5. `main` deve permanecer estável; desenvolvimento em `feat/...`, `fix/...`, `docs/...`, `chore/...`.
6. Antes de abrir PR: rodar as verificações da seção 4 e revisar `git status`/`git diff` para garantir que nenhum arquivo sensível/gerado foi incluído.
7. O arquivo legado `backend/barberup.db` está rastreado desde o histórico original (usado apenas por `import-legacy`). Não adicione novos bancos ao Git; o `.gitignore` cobre `*.db*`, `.env`, `.venv/`, `node_modules/`, `dist/`, relatórios e artefatos.

## 3. Organização dos commits desta entrega

Branch `feat/gestao-sem-checkout-acesso-notificacoes`, commits organizados por assunto:

1. `feat(backend): contas de cliente, central in-app, SMTP e remocao de checkout/WhatsApp` (`dfd7b95`) — modelos + migração `9b3f5c7d1a20`, serviços, schemas, rotas, CLI, testes.
2. `chore(backend): criar barbeiro demo no seed para E2E` — `backend/app/cli.py` (`--barber-email` no `seed-demo`).
3. `feat(frontend): landing com dois caminhos, area do cliente, central in-app e remocao de planos/checkout` — `frontend/src/**`, remoção de `Plans.tsx`/`Subscriptions.tsx`.
4. `test(e2e): fluxos de cliente, barbeiro, notificacoes e plataforma sem checkout` — `frontend/e2e/**`.
5. `docs: documentar gestao sem checkout, contas de cliente, SMTP e provisionamento inicial` — `README.MD`, `DEPLOYMENT.md`, `.env.example`, `backend/.env.development.example`, `docker-compose.yml`, `docs/**`.
6. Revisão final (commit local nesta branch): scripts `start-barbaflow.ps1`/`stop-barbaflow.ps1`, endurecimento de sessão/configuração de produção/RBAC do barbeiro/validações, testes `backend/tests/test_final_audit.py`, E2E ampliado (12 fluxos, isolamento entre barbearias), dependências (`react-router-dom` 7.18.8+, `pytest` 9.x), documentação de operação/backup/troubleshooting e `docs/**`. `backend/.env`, bancos `*.db` e backups continuam fora do Git (ignorados).
7. Exemplo de comandos (a partir da raiz):

```powershell
git switch feat/gestao-sem-checkout-acesso-notificacoes
git add backend/app/cli.py
git commit -m "chore(backend): criar barbeiro demo no seed para E2E"
git add frontend/src
git commit -m "feat(frontend): landing com dois caminhos, area do cliente, central in-app e remocao de planos/checkout"
git add frontend/e2e
git commit -m "test(e2e): fluxos de cliente, barbeiro, notificacoes e plataforma sem checkout"
git add README.MD DEPLOYMENT.md .env.example backend/.env.development.example docker-compose.yml docs
git commit -m "docs: documentar gestao sem checkout, contas de cliente, SMTP e provisionamento inicial"
git status
```

> Observação: em Windows (filesystem case-insensitive), `README.MD` e `README.md` são o mesmo arquivo; o índice rastreia `README.MD`. Use `git mv` em duas etapas se quiser normalizar o nome no índice no futuro.

## 4. Verificações antes de commit/PR

```powershell
# Backend
cd backend
.\.venv\Scripts\ruff.exe check app tests
.\.venv\Scripts\python.exe -m pytest -o addopts="" -q

# Frontend
cd ..\frontend
npm.cmd run lint
npm.cmd exec tsc -- --noEmit
npm.cmd run build
npm.cmd run test:e2e

# Revisão de conteúdo
cd ..
git status --short
git diff --stat
git diff --cached --name-only   # após git add
```

Critérios: ruff sem erros, **67 testes backend passando**, `pip-audit` sem vulnerabilidades conhecidas, ESLint sem erros, `tsc --noEmit` sem erros, Vite build concluindo, `npm audit` 0 vulnerabilidades, **12 testes E2E passando**, nenhum segredo/arquivo gerado no stage. E2E requer portas 8000 e 5173 livres (`.\stop-barbaflow.ps1` antes), `backend/.venv` instalada e Google Chrome instalado. Confirme com `git check-ignore -v backend/.env` que o `.env` local não entra no stage.

## 5. Branches e Pull Request

- `main`: código estável/deployável.
- `feat/<escopo>`: novas funcionalidades; `fix/<escopo>`: correções; `docs/<escopo>`; `chore/<escopo>`.
- Abrir PR descrevendo: o que mudou, por quê, riscos, evidências de teste (saídas de pytest/lint/tsc/build/E2E), impacto em migrações/env e checklist de segurança.
- Revisão obrigatória antes do merge; preferir squash merge ou merge commit conforme política do time, sem reescrever histórico de `main`.
- Tags de release (`v1.0.0`) apenas em commits revisados e com deploy validado.

## 6. Migrações e deploy no fluxo Git

- Alterações de schema entram no mesmo PR que altera modelos e migração Alembic correspondente.
- Migrações são aditivas sempre que possível; remoções destrutivas exigem plano de rollback e backup. A migração `9b3f5c7d1a20` é aditiva/reversível e preserva todas as tabelas/colunas legadas.
- Deploy de produção: build da imagem/tag do commit, rodar `alembic upgrade head` como job único, subir backend/frontend, validar `/health/ready`, monitorar logs.

## 7. Segurança no Git

- Se um segredo for exposto acidentalmente: revogar/rotacionar imediatamente, remover do arquivo, avaliar limpeza de histórico (com coordenação do time) e nunca apenas "commitar por cima".
- Habilitar no GitHub (quando disponível): branch protection em `main`, required status checks, secret scanning/push protection e Dependabot.
- Revisar permissões de colaboradores e chaves de deploy.
- O remoto e o push dependem de credenciais do mantenedor (`Majestic7code`); este ambiente não possui `gh` nem push automático autorizado.
