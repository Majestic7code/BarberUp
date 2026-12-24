import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowRight, Bell, CalendarCheck2, Lock, Search, ShieldCheck, UserRound } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { errorMessage } from '../../lib/api'
import { homePathFor, isClientAccount } from '../../lib/roles'
import { LoadingBlock } from '../../components/ui'

function ClientAuthSide() {
  return (
    <div className="auth-hero">
      <div>
        <Link to="/" className="row" style={{ color: 'inherit', gap: 10 }}>
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name" style={{ fontSize: 21 }}>
              Barba<span>Flow</span>
            </div>
            <div className="brand-sub">Área do cliente</div>
          </div>
        </Link>
        <span className="eyebrow" style={{ marginTop: 34 }}>
          <UserRound size={13} /> Sua conta de cliente
        </span>
        <h1>
          Seu horário, seus <span>agendamentos</span>.
        </h1>
        <p>Entre ou crie sua conta para agendar em barbearias parceiras, acompanhar seus atendimentos e receber avisos de confirmação, alteração e lembrete.</p>
        <div className="auth-features">
          <div className="auth-feature">
            <span className="auth-feature-icon"><Search size={17} /></span>
            Encontre a barbearia e o serviço que você procura
          </div>
          <div className="auth-feature">
            <span className="auth-feature-icon"><CalendarCheck2 size={17} /></span>
            Agende e consulte seus horários em um só lugar
          </div>
          <div className="auth-feature">
            <span className="auth-feature-icon"><Bell size={17} /></span>
            Receba notificações e acompanhe o status do atendimento
          </div>
          <div className="auth-feature">
            <span className="auth-feature-icon"><ShieldCheck size={17} /></span>
            Seus dados ficam vinculados apenas à sua conta
          </div>
        </div>
      </div>
      <p className="small" style={{ color: '#8a867e' }}>© {new Date().getFullYear()} BarbaFlow. O pagamento é feito presencialmente na barbearia.</p>
    </div>
  )
}

function ClientBrandRow() {
  return (
    <div className="row" style={{ marginBottom: 22 }}>
      <div className="brand-mark">B</div>
      <span className="brand-name" style={{ color: 'var(--ink)' }}>
        Barba<span style={{ color: 'var(--gold)' }}>Flow</span>
      </span>
      <span className="badge" style={{ marginLeft: 6 }}>Cliente</span>
    </div>
  )
}

export function ClientLoginPage() {
  const { user, tenants, booting, loginClient } = useAuth()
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
    if (isClientAccount(user, tenants)) {
      return <Navigate to={from && from.startsWith('/cliente') ? from : '/cliente'} replace />
    }
    return <Navigate to={homePathFor(user, tenants)} replace />
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await loginClient(email.trim(), password)
      navigate(from && from.startsWith('/cliente') ? from : '/cliente', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <ClientAuthSide />
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <ClientBrandRow />
          <h2>Entrar na minha conta</h2>
          <p>Use o e-mail e a senha da sua conta de cliente. Se você faz parte da equipe de uma barbearia, use o acesso da equipe.</p>
          {error ? <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>{error}</div> : null}
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="client-login-email">E-mail</label>
              <input id="client-login-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" />
            </div>
            <div className="field">
              <label htmlFor="client-login-password">Senha</label>
              <input id="client-login-password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Sua senha" />
            </div>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Entrando...' : 'Entrar na minha conta'} {!busy ? <ArrowRight size={16} /> : null}
            </button>
          </div>
          <div className="auth-links">
            <Link className="link" to="/cliente/cadastro">Criar conta de cliente</Link>
            <Link className="link" to="/forgot-password">Esqueci minha senha</Link>
          </div>
          <div className="divider" style={{ margin: '22px 0 14px' }} />
          <div className="stack" style={{ gap: 10 }}>
            <Link to="/login" className="btn btn-outline btn-block">Sou da equipe — acessar painel</Link>
            <Link to="/" className="link small" style={{ textAlign: 'center' }}>Voltar para o início</Link>
          </div>
          <div className="row small muted" style={{ justifyContent: 'center', marginTop: 16 }}>
            <Lock size={13} /> Conexão protegida · sessão com renovação segura
          </div>
        </form>
      </div>
    </div>
  )
}

export function ClientRegisterPage() {
  const { user, tenants, booting, registerClient } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const shopSlug = (searchParams.get('barbearia') || '').trim().toLowerCase()

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    if (name.trim().length < 2) {
      setError('Informe seu nome completo')
      return
    }
    const digits = phone.replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 15) {
      setError('Telefone inválido: informe DDD + número')
      return
    }
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError('E-mail inválido')
      return
    }
    if (password !== confirm) {
      setError('As senhas não coincidem')
      return
    }
    setBusy(true)
    try {
      await registerClient({
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        password,
        shop_slug: shopSlug || undefined,
      })
      navigate(shopSlug ? `/cliente/agendar?barbearia=${encodeURIComponent(shopSlug)}` : '/cliente', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <ClientAuthSide />
      <div className="auth-panel">
        <form className="auth-card" onSubmit={submit} noValidate>
          <ClientBrandRow />
          <h2>Criar conta de cliente</h2>
          <p>Cadastro gratuito para agendar e acompanhar seus atendimentos. Sua conta não dá acesso ao painel da barbearia.</p>
          {shopSlug ? (
            <div className="alert alert-info" style={{ marginBottom: 14 }}>
              Sua conta será vinculada à barbearia <strong>{shopSlug}</strong> para você agendar com mais rapidez.
            </div>
          ) : null}
          {error ? <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>{error}</div> : null}
          <div className="stack" style={{ gap: 14 }}>
            <div className="field">
              <label htmlFor="client-register-name">Nome completo</label>
              <input id="client-register-name" className="input" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Como você quer ser chamado" />
            </div>
            <div className="field">
              <label htmlFor="client-register-email">E-mail</label>
              <input id="client-register-email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@email.com" />
            </div>
            <div className="field">
              <label htmlFor="client-register-phone">Telefone (com DDD)</label>
              <input id="client-register-phone" className="input" type="tel" inputMode="tel" autoComplete="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(11) 99999-9999" />
            </div>
            <div className="field">
              <label htmlFor="client-register-password">Senha</label>
              <input id="client-register-password" className="input" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mín. 8 caracteres, com maiúscula, número e símbolo" />
            </div>
            <div className="field">
              <label htmlFor="client-register-confirm">Confirmar senha</label>
              <input id="client-register-confirm" className="input" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Repita a senha" />
            </div>
            <p className="hint">
              A senha precisa ter no mínimo 8 caracteres, com letras maiúsculas, minúsculas, número e caractere especial. Ao criar a conta,
              você concorda com o{' '}
              <Link className="link" to="/privacidade" target="_blank">
                aviso de privacidade e LGPD
              </Link>
              .
            </p>
            <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
              {busy ? 'Criando conta...' : 'Criar minha conta'} {!busy ? <ArrowRight size={16} /> : null}
            </button>
          </div>
          <div className="auth-links">
            <Link className="link" to="/cliente/login">Já tenho conta de cliente</Link>
            <Link className="link" to="/login">Sou da equipe</Link>
          </div>
        </form>
      </div>
    </div>
  )
}
