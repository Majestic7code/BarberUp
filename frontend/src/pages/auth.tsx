import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, CalendarCheck2, Lock, ShieldCheck, Sparkles, TrendingUp } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { errorMessage, api } from '../lib/api'

function AuthHero() {
  return (
    <div className="auth-hero">
      <div>
        <div className="row">
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name" style={{ fontSize: 21 }}>
              Barba<span>Flow</span>
            </div>
            <div className="brand-sub">Gestão para barbearias</div>
          </div>
        </div>
        <h1>
          Sua barbearia inteira em um só <span>fluxo</span>.
        </h1>
        <p>Agenda inteligente, página de agendamento online, controle financeiro e gestão de clientes com a segurança de uma plataforma multi-tenant.</p>
        <div className="auth-features">
          <div className="auth-feature">
            <span className="auth-feature-icon"><CalendarCheck2 size={17} /></span>
            Agenda por dia, semana e mês com disponibilidade real
          </div>
          <div className="auth-feature">
            <span className="auth-feature-icon"><TrendingUp size={17} /></span>
            Financeiro com recebidos, previstos, despesas e relatórios
          </div>
          <div className="auth-feature">
            <span className="auth-feature-icon"><ShieldCheck size={17} /></span>
            Isolamento total de dados entre barbearias e conformidade LGPD
          </div>
        </div>
      </div>
      <p className="small" style={{ color: '#8a867e' }}>© {new Date().getFullYear()} BarbaFlow. Feito para quem vive da tesoura.</p>
    </div>
  )
}

export function LoginPage() {
  const { user, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const from = (location.state as { from?: string } | null)?.from

  if (user) {
    return <Navigate to={from || (user.platform_role === 'superadmin' ? '/plataforma' : '/app')} replace />
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const data = await login(email.trim(), password)
      const target = from || (data.user.platform_role === 'superadmin' ? '/plataforma' : '/app')
      navigate(target, { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <AuthHero />
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <div className="row" style={{ marginBottom: 22 }}>
            <div className="brand-mark">B</div>
            <span className="brand-name" style={{ color: 'var(--ink)' }}>
              Barba<span style={{ color: 'var(--gold)' }}>Flow</span>
            </span>
          </div>
          <h2>Bem-vindo de volta</h2>
          <p>Acesse o painel da sua barbearia ou a administração da plataforma.</p>
          {error ? <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>{error}</div> : null}
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="login-email">E-mail</label>
              <input id="login-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@barbearia.com" />
            </div>
            <div className="field">
              <label htmlFor="login-password">Senha</label>
              <input id="login-password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Sua senha" />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Entrando...' : 'Entrar no painel'} {!busy ? <ArrowRight size={16} /> : null}
            </button>
          </div>
          <div className="auth-links">
            <Link className="link" to="/forgot-password">Esqueci minha senha</Link>
            <Link className="link" to="/meus-agendamentos">Consultar meu agendamento</Link>
          </div>
          <div className="divider" style={{ margin: '22px 0 14px' }} />
          <div className="row small muted" style={{ justifyContent: 'center' }}>
            <Lock size={13} /> Conexão protegida · sessão com renovação segura
          </div>
        </form>
      </div>
    </div>
  )
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setMessage('')
    setBusy(true)
    try {
      const response = await api<{ message: string }>('/auth/forgot-password', {
        method: 'POST',
        body: { email: email.trim() },
        auth: false,
      })
      setMessage(response.message)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <AuthHero />
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <h2>Recuperar senha</h2>
          <p>Informe o e-mail cadastrado. Enviaremos um link válido por 30 minutos.</p>
          {message ? <div className="alert alert-success" style={{ marginBottom: 14 }}>{message}</div> : null}
          {error ? <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div> : null}
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="forgot-email">E-mail</label>
              <input id="forgot-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@barbearia.com" />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Enviando...' : 'Enviar instruções'}
            </button>
          </div>
          <div className="auth-links">
            <Link className="link" to="/login">Voltar para o login</Link>
          </div>
        </form>
      </div>
    </div>
  )
}

export function ResetPasswordPage() {
  const [params] = useSearchParams()
  const token = params.get('token') || ''
  const navigate = useNavigate()
  const location = useLocation()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (password !== confirm) {
      setError('As senhas não coincidem')
      return
    }
    setBusy(true)
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password }, auth: false })
      navigate('/login', { state: { from: undefined }, replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <AuthHero />
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <h2>Definir nova senha</h2>
          <p>
            Use no mínimo 8 caracteres, com letras maiúsculas, minúsculas, número e caractere especial.
            {location.state ? ' Link aplicado com sucesso.' : ''}
          </p>
          {!token ? <div className="alert alert-error" style={{ marginBottom: 14 }}>Link inválido: token ausente. Solicite uma nova recuperação.</div> : null}
          {error ? <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div> : null}
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="reset-password">Nova senha</label>
              <input id="reset-password" className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="reset-confirm">Confirmar nova senha</label>
              <input id="reset-confirm" className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy || !token}>
              {busy ? 'Salvando...' : 'Redefinir senha'}
            </button>
          </div>
          <div className="auth-links">
            <Link className="link" to="/login">Voltar para o login</Link>
          </div>
        </form>
      </div>
    </div>
  )
}

export function LandingPage() {
  const { user } = useAuth()
  return (
    <div className="landing">
      <nav className="landing-nav">
        <div className="row">
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name">
              Barba<span>Flow</span>
            </div>
            <div className="brand-sub">Gestão para barbearias</div>
          </div>
        </div>
        <div className="row">
          <Link to="/meus-agendamentos" className="btn btn-ghost" style={{ color: '#c9c5bd' }}>
            Meus agendamentos
          </Link>
          <Link to={user ? (user.platform_role === 'superadmin' ? '/plataforma' : '/app') : '/login'} className="btn btn-primary">
            {user ? 'Abrir painel' : 'Entrar no painel'}
          </Link>
        </div>
      </nav>

      <section className="landing-hero">
        <div>
          <span className="eyebrow"><Sparkles size={13} /> Plataforma completa para barbearias</span>
          <h1>
            Menos telefone tocando. Mais <span>cadeira ocupada</span>.
          </h1>
          <p className="lead">
            O BarbaFlow organiza sua agenda, encanta seu cliente com agendamento online e mostra exatamente quanto sua barbearia está faturando — em um painel elegante, rápido e seguro.
          </p>
          <div className="landing-cta">
            <Link to="/login" className="btn btn-primary" style={{ minHeight: 48, padding: '0 22px', fontSize: 15 }}>
              Acessar minha barbearia <ArrowRight size={16} />
            </Link>
            <Link to="/meus-agendamentos" className="btn btn-outline" style={{ minHeight: 48, padding: '0 22px', background: 'transparent', color: '#f5f3ee', borderColor: '#3a3a3a' }}>
              Já tenho um agendamento
            </Link>
          </div>
          <div className="landing-stats">
            <div>
              <strong>24/7</strong>
              <span>Agendamento online</span>
            </div>
            <div>
              <strong>100%</strong>
              <span>Dados isolados por barbearia</span>
            </div>
            <div>
              <strong>LGPD</strong>
              <span>Anonimização e exportação</span>
            </div>
          </div>
        </div>
        <div className="hero-mock" aria-hidden="true">
          <div className="hero-mock-head">
            <span style={{ fontWeight: 600, color: '#e1c47a' }}>Agenda de hoje</span>
            <span>Barbearia premium</span>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <span className="badge badge-dark">6 atendimentos</span>
            <span className="badge badge-dark">R$ 420,00 previstos</span>
          </div>
          {[
            ['09:00', 'Rafael Almeida', 'Corte masculino · Confirmado'],
            ['10:00', 'Bruno Costa', 'Corte + barba · Confirmado'],
            ['11:30', 'Rafael Almeida', 'Barba completa · Em andamento'],
            ['14:00', 'Bruno Costa', 'Pigmentação · Aguardando'],
          ].map(([time, name, meta]) => (
            <div className="mock-row" key={time}>
              <span className="mock-time">{time}</span>
              <div className="grow">
                <strong>{name}</strong>
                <span>{meta}</span>
              </div>
              <span className="brand-mark" style={{ width: 28, height: 28, fontSize: 12, borderRadius: 8 }}>B</span>
            </div>
          ))}
        </div>
      </section>

      <section className="landing-section">
        <div className="landing-section-inner">
          <span className="eyebrow" style={{ background: 'rgba(201,164,92,.16)', color: '#7c5d17', borderColor: 'rgba(201,164,92,.35)' }}>Tudo em um só lugar</span>
          <h2 style={{ marginTop: 16 }}>Feito para o dia a dia de quem administra uma barbearia de verdade.</h2>
          <div className="feature-grid">
            <div className="feature-card">
              <div className="stat-icon"><CalendarCheck2 size={18} /></div>
              <h3>Agenda inteligente</h3>
              <p>Visões de dia, semana, mês e lista. Disponibilidade calculada em tempo real, bloqueios de horário e proteção contra agendamentos duplicados.</p>
            </div>
            <div className="feature-card">
              <div className="stat-icon"><TrendingUp size={18} /></div>
              <h3>Financeiro de verdade</h3>
              <p>Recebimentos por Pix, dinheiro, débito e crédito. Despesas, lucro estimado, ticket médio, relatórios e exportação em CSV.</p>
            </div>
            <div className="feature-card">
              <div className="stat-icon"><ShieldCheck size={18} /></div>
              <h3>Segurança e privacidade</h3>
              <p>Isolamento multi-tenant no backend, RBAC, senhas com Argon2, sessões rotativas e ferramentas de LGPD para seus clientes.</p>
            </div>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} BarbaFlow. Plataforma de gestão para barbearias.</span>
        <div className="row">
          <Link to="/privacidade" className="link" style={{ color: '#c9a45c' }}>Privacidade e LGPD</Link>
          <Link to="/login" className="link" style={{ color: '#c9a45c' }}>Entrar</Link>
        </div>
      </footer>
    </div>
  )
}
