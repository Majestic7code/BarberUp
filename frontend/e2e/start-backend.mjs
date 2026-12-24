import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const backendDir = path.resolve(here, '..', '..', 'backend')
const python = path.join(backendDir, '.venv', 'Scripts', 'python.exe')

if (!fs.existsSync(python)) {
  console.error(`Python da venv não encontrado em ${python}. Crie o backend/.venv antes de rodar o E2E.`)
  process.exit(1)
}

const env = {
  ...process.env,
  ENVIRONMENT: 'development',
  DATABASE_URL: 'sqlite:///./data/e2e.db',
  AUTO_CREATE_SCHEMA: 'true',
  JWT_SECRET: 'e2e-only-jwt-secret-not-for-production-9f3c2b1a7d6e5f40',
  CORS_ORIGINS: 'http://127.0.0.1:5173,http://localhost:5173',
  FRONTEND_URL: 'http://127.0.0.1:5173',
  PUBLIC_BASE_URL: 'http://127.0.0.1:5173',
  RATE_LIMIT_PER_MINUTE: '100000',
  LOGIN_RATE_LIMIT_PER_MINUTE: '100000',
  LOG_LEVEL: 'WARNING',
}

for (const key of [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'SMTP_FROM',
  'SMTP_USE_TLS',
  'SENTRY_DSN',
  'BARBAFLOW_OWNER_PASSWORD',
]) {
  delete env[key]
}

const dbBase = path.join(backendDir, 'data', 'e2e.db')
for (const suffix of ['', '-wal', '-shm', '-journal']) {
  fs.rmSync(dbBase + suffix, { force: true })
}

function runCli(args) {
  const result = spawnSync(python, ['-m', 'app.cli', ...args], {
    cwd: backendDir,
    env,
    stdio: 'inherit',
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

// Banco limpo e determinístico a cada execução do Playwright.
runCli(['init-db'])
runCli([
  'create-superadmin',
  '--email',
  'super@barbaflow.com',
  '--password',
  'Super#Test12345',
  '--name',
  'Super Admin',
])
runCli([
  'seed-demo',
  '--slug',
  'demo',
  '--name',
  'Barbearia BarbaFlow Demo',
  '--email',
  'dono@demo.barbaflow.com',
  '--barber-email',
  'barbeiro@demo.barbaflow.com',
  '--password',
  'Demo#Test12345',
])

const server = spawn(
  python,
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
  { cwd: backendDir, env, stdio: 'inherit' },
)

function shutdown() {
  if (!server.killed) server.kill()
}
process.on('SIGINT', () => {
  shutdown()
  process.exit(0)
})
process.on('SIGTERM', () => {
  shutdown()
  process.exit(0)
})
server.on('exit', (code) => process.exit(code ?? 0))
