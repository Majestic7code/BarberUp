import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  CalendarCheck2,
  CalendarDays,
  Clock,
  Lock,
  Scissors,
  ShieldCheck,
  Sparkles,
  Store,
  TrendingUp,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { errorMessage, api } from '../lib/api'
import { homePathFor, isClientAccount } from '../lib/roles'
import { LoadingBlock } from '../components/ui'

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

function BrandRow() {
  return (
    <div className="row" style={{ marginBottom: 22 }}>
      <div className="brand-mark">B</div>
      <span className="brand-name" style={{ color: 'var(--ink)' }}>
        Barba<span style={{ color: 'var(--gold)' }}>Flow</span>
      </span>
    </div>
  )
}

export function LoginPage() {
  const { user, tenants, booting, login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const from = (location.state as { from?: string } | null)?.from

  if (booting) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <LoadingBlock label="Verificando sua sessão..." />
      </div>
    )
  }

  if (user) {
    const home = homePathFor(user, tenants)
    const canReturn = from && (from.startsWith('/app') || from.startsWith('/plataforma')) && !isClientAccount(user, tenants)
    return <Navigate to={canReturn ? from : home} replace />
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const data = await login(email.trim(), password)
      if (isClientAccount(data.user, data.tenants)) {
        navigate('/cliente', { replace: true })
      } else if (from && (from.startsWith('/app') || from.startsWith('/plataforma'))) {
        navigate(from, { replace: true })
      } else {
        navigate(homePathFor(data.user, data.tenants), { replace: true })
      }
    } catch (err) {
      if (err instanceof Error && err.message.toLowerCase().includes('use o acesso da equipe')) {
        setError('Esta conta é de cliente. Use a área do cliente para entrar.')
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <AuthHero />
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <BrandRow />
          <span className="eyebrow">Acesso da equipe</span>
          <h2 style={{ marginTop: 10 }}>Painel da barbearia</h2>
          <p>Área exclusiva para donos, gerentes e barbeiros da barbearia e para a administração da plataforma.</p>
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
            <Link className="link" to="/meus-agendamentos">Consultar por código</Link>
          </div>
          <div className="divider" style={{ margin: '22px 0 14px' }} />
          <div className="stack" style={{ gap: 10 }}>
            <Link to="/cliente/login" className="btn btn-outline btn-block">
              <UserRound size={16} /> Sou cliente — entrar na minha conta
            </Link>
            <Link to="/cliente/cadastro" className="link small" style={{ textAlign: 'center' }}>
              Ainda não tenho conta de cliente — cadastrar
            </Link>
          </div>
          <div className="row small muted" style={{ justifyContent: 'center', marginTop: 16 }}>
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
          <BrandRow />
          <h2>Recuperar senha</h2>
          <p>Informe o e-mail cadastrado (conta de cliente ou de equipe). Enviaremos um link válido por 30 minutos.</p>
          {message ? <div className="alert alert-success" style={{ marginBottom: 14 }}>{message}</div> : null}
          {error ? <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>{error}</div> : null}
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="forgot-email">E-mail</label>
              <input id="forgot-email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Enviando...' : 'Enviar instruções'}
            </button>
          </div>
          <div className="auth-links">
            <Link className="link" to="/login">Login da equipe</Link>
            <Link className="link" to="/cliente/login">Login do cliente</Link>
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
          <BrandRow />
          <h2>Definir nova senha</h2>
          <p>
            Use no mínimo 8 caracteres, com letras maiúsculas, minúsculas, número e caractere especial.
            {location.state ? ' Link aplicado com sucesso.' : ''}
          </p>
          {!token ? <div className="alert alert-error" style={{ marginBottom: 14 }}>Link inválido: token ausente. Solicite uma nova recuperação.</div> : null}
          {error ? <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>{error}</div> : null}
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

const CLIENT_BENEFITS = [
  { icon: <Store size={18} />, title: 'Encontre sua barbearia', text: 'Busque a barbearia pelo nome ou slug e veja serviços, profissionais e horários disponíveis.' },
  { icon: <Scissors size={18} />, title: 'Agende o seu serviço', text: 'Escolha serviço, profissional, dia e horário em poucos passos, sem ligação e sem pagamento online.' },
  { icon: <CalendarDays size={18} />, title: 'Consulte seus agendamentos', text: 'Veja todos os seus horários, o histórico e a situação de cada atendimento na sua conta.' },
  { icon: <Bell size={18} />, title: 'Acompanhe e gerencie', text: 'Receba avisos de confirmação, cancelamento e lembrete e solicite alterações respeitando as regras da barbearia.' },
]

const BARBER_BENEFITS = [
  { icon: <CalendarDays size={18} />, title: 'Gerencie a agenda', text: 'Visões de dia, semana, mês e lista, bloqueios de horário e controle de status dos atendimentos.' },
  { icon: <Scissors size={18} />, title: 'Cadastre serviços e profissionais', text: 'Defina preços, durações, expedientes e quais profissionais atendem cada serviço.' },
  { icon: <Users size={18} />, title: 'Gerencie seus clientes', text: 'CRM com histórico, consentimentos de e-mail e ferramentas de privacidade e LGPD.' },
  { icon: <Wallet size={18} />, title: 'Controle o financeiro', text: 'Registre recebimentos presenciais, despesas e acompanhe recebidos, pendentes, lucro e relatórios.' },
  { icon: <Bell size={18} />, title: 'Central de notificações', text: 'Receba alertas de novos agendamentos na central in-app e acompanhe os e-mails transacionais enviados por SMTP.' },
  { icon: <Clock size={18} />, title: 'Entre no painel', text: 'Acesse com sua conta de equipe e veja a página pública pronta para receber seus clientes.' },
]

export function LandingPage() {
  const { user, tenants, booting } = useAuth()

  if (booting) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <LoadingBlock label="Verificando sua sessão..." />
      </div>
    )
  }

  if (user) {
    return <Navigate to={homePathFor(user, tenants)} replace />
  }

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
          <Link to="/cliente/login" className="btn btn-ghost" style={{ color: '#c9c5bd' }}>
            Entrar como cliente
          </Link>
          <Link to="/login" className="btn btn-primary">
            Acessar minha barbearia
          </Link>
        </div>
      </nav>

      <section className="landing-hero landing-hero-paths">
        <div>
          <span className="eyebrow"><Sparkles size={13} /> Plataforma completa para barbearias</span>
          <h1>
            Menos telefone tocando. Mais <span>cadeira ocupada</span>.
          </h1>
          <p className="lead">
            O BarbaFlow organiza a agenda da sua barbearia, recebe agendamentos online e dá ao cliente uma conta própria para acompanhar
            seus horários — em um painel elegante, rápido e seguro. O pagamento é sempre presencial, na barbearia.
          </p>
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

        <div className="path-grid">
          <article className="path-card path-card-client">
            <div className="path-card-head">
              <span className="path-icon"><UserRound size={22} /></span>
              <div>
                <span className="path-kicker">Para quem quer cuidar do visual</span>
                <h2>Sou cliente</h2>
              </div>
            </div>
            <p>Encontre uma barbearia, agende seu atendimento, consulte seus agendamentos e acompanhe seus avisos pela sua conta.</p>
            <ul className="path-list">
              <li><Store size={15} /> Encontrar uma barbearia</li>
              <li><Scissors size={15} /> Agendar um serviço</li>
              <li><CalendarDays size={15} /> Consultar meus agendamentos</li>
              <li><Bell size={15} /> Acessar minha conta e notificações</li>
            </ul>
            <div className="stack" style={{ gap: 10 }}>
              <Link to="/cliente/login" className="btn btn-primary btn-block" data-testid="landing-client-cta">
                Sou cliente — Agendar atendimento <ArrowRight size={16} />
              </Link>
              <Link to="/cliente/cadastro" className="btn btn-outline btn-block">
                Criar conta de cliente
              </Link>
              <Link to="/meus-agendamentos" className="link small" style={{ textAlign: 'center' }}>
                Já tenho um agendamento — consultar por código
              </Link>
            </div>
          </article>

          <article className="path-card path-card-barber">
            <div className="path-card-head">
              <span className="path-icon"><Scissors size={22} /></span>
              <div>
                <span className="path-kicker">Para quem vive da tesoura</span>
                <h2>Sou barbeiro</h2>
              </div>
            </div>
            <p>Administre a sua barbearia em um painel completo: agenda, serviços, profissionais, clientes e financeiro.</p>
            <ul className="path-list">
              <li><CalendarDays size={15} /> Gerenciar a agenda</li>
              <li><Scissors size={15} /> Cadastrar serviços e profissionais</li>
              <li><Users size={15} /> Gerenciar clientes</li>
              <li><Wallet size={15} /> Controlar o financeiro e os atendimentos</li>
            </ul>
            <div className="stack" style={{ gap: 10 }}>
              <Link to="/login" className="btn btn-primary btn-block" data-testid="landing-barber-cta">
                Sou barbeiro — Acessar minha barbearia <ArrowRight size={16} />
              </Link>
              <Link to="/login" className="btn btn-outline btn-block">
                Entrar no painel da barbearia
              </Link>
            </div>
          </article>
        </div>
      </section>

      <section className="landing-section">
        <div className="landing-section-inner">
          <div className="audience-block audience-client">
            <span className="eyebrow" style={{ background: 'rgba(201,164,92,.16)', color: '#7c5d17', borderColor: 'rgba(201,164,92,.35)' }}>
              <UserRound size={13} /> Área do cliente
            </span>
            <h2>Seu horário resolvido em poucos cliques.</h2>
            <div className="feature-grid feature-grid-4">
              {CLIENT_BENEFITS.map((item) => (
                <div className="feature-card" key={item.title}>
                  <div className="stat-icon">{item.icon}</div>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </div>
              ))}
            </div>
            <div className="row row-wrap">
              <Link to="/cliente/cadastro" className="btn btn-primary">
                Sou cliente — Agendar atendimento <ArrowRight size={16} />
              </Link>
              <Link to="/cliente/login" className="btn btn-outline">
                Já tenho conta de cliente
              </Link>
            </div>
          </div>

          <div className="audience-block audience-barber">
            <span className="eyebrow" style={{ background: 'rgba(201,164,92,.16)', color: '#7c5d17', borderColor: 'rgba(201,164,92,.35)' }}>
              <Scissors size={13} /> Painel da barbearia
            </span>
            <h2>Feito para o dia a dia de quem administra uma barbearia de verdade.</h2>
            <div className="feature-grid feature-grid-3">
              {BARBER_BENEFITS.map((item) => (
                <div className="feature-card" key={item.title}>
                  <div className="stat-icon">{item.icon}</div>
                  <h3>{item.title}</h3>
                  <p>{item.text}</p>
                </div>
              ))}
            </div>
            <div className="row row-wrap">
              <Link to="/login" className="btn btn-primary">
                Sou barbeiro — Acessar minha barbearia <ArrowRight size={16} />
              </Link>
              <span className="small muted">O acesso da equipe é criado pelo proprietário ou pela CLI de provisionamento.</span>
            </div>
          </div>
        </div>
      </section>

      <footer className="landing-footer">
        <span>© {new Date().getFullYear()} BarbaFlow. Plataforma de gestão para barbearias.</span>
        <div className="row row-wrap">
          <Link to="/privacidade" className="link" style={{ color: '#c9a45c' }}>Privacidade e LGPD</Link>
          <Link to="/cliente/login" className="link" style={{ color: '#c9a45c' }}>Área do cliente</Link>
          <Link to="/login" className="link" style={{ color: '#c9a45c' }}>Acesso da equipe</Link>
        </div>
      </footer>
    </div>
  )
}
