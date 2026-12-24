import { useEffect } from 'react'
import type { ReactNode } from 'react'
import {
  BrowserRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom'
import {
  BarChart3,
  Bell,
  CalendarDays,
  Clock,
  History,
  LayoutDashboard,
  Scissors,
  Settings,
  Settings2,
  ShieldCheck,
  Store,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react'
import { AuthProvider, useAuth } from './context/AuthContext'
import { ToastProvider } from './context/ToastContext'
import { Shell } from './components/Shell'
import type { NavItem } from './components/Shell'
import { LoadingBlock } from './components/ui'
import { ForgotPasswordPage, LandingPage, LoginPage, ResetPasswordPage } from './pages/auth'
import { PrivacyPage } from './pages/Privacy'
import { PublicBooking } from './pages/Booking'
import { ManageAppointments } from './pages/Manage'
import { ClientLoginPage, ClientRegisterPage } from './pages/client/Auth'
import { ClientArea } from './pages/client/Area'
import { ClientBook } from './pages/client/Book'
import { ClientNotifications } from './pages/client/Notifications'
import { BarberDashboard } from './pages/barber/Dashboard'
import { BarberAgenda } from './pages/barber/Agenda'
import { BarberServices } from './pages/barber/Services'
import { BarberProfessionals } from './pages/barber/Professionals'
import { BarberHours } from './pages/barber/Hours'
import { BarberCustomers } from './pages/barber/Customers'
import { BarberFinance } from './pages/barber/Finance'
import { BarberNotifications } from './pages/barber/Notifications'
import { BarberSettings } from './pages/barber/Settings'
import { BarberAudit } from './pages/barber/Audit'
import { PlatformOverview } from './pages/platform/Overview'
import { PlatformTenants } from './pages/platform/Tenants'
import { PlatformUsers } from './pages/platform/Users'
import { PlatformAudit } from './pages/platform/Audit'
import { PlatformSettings } from './pages/platform/Settings'
import { homePathFor, isClientAccount } from './lib/roles'

function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

function BootingScreen() {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <LoadingBlock label="Verificando sua sessão..." />
    </div>
  )
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, tenants, booting } = useAuth()
  const location = useLocation()

  if (booting) return <BootingScreen />
  if (!user) {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }
  if (isClientAccount(user, tenants)) {
    return <Navigate to="/cliente" replace />
  }
  return <>{children}</>
}

function RequireClient({ children }: { children: ReactNode }) {
  const { user, tenants, booting } = useAuth()
  const location = useLocation()

  if (booting) return <BootingScreen />
  if (!user) {
    return <Navigate to="/cliente/login" replace state={{ from: `${location.pathname}${location.search}` }} />
  }
  if (!isClientAccount(user, tenants)) {
    return <Navigate to={homePathFor(user, tenants)} replace />
  }
  return <>{children}</>
}

function AccessDenied({ title, text, to, label }: { title: string; text: string; to: string; label: string }) {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="card card-pad" style={{ maxWidth: 480, textAlign: 'center' }}>
        <div className="empty-icon" style={{ margin: '0 auto 12px' }}>
          <ShieldCheck size={24} />
        </div>
        <h1 style={{ fontSize: 22 }}>{title}</h1>
        <p className="muted small" style={{ margin: '8px 0 18px' }}>
          {text}
        </p>
        <Link to={to} className="btn btn-primary">
          {label}
        </Link>
      </div>
    </div>
  )
}

function RequireSuperadmin({ children }: { children: ReactNode }) {
  const { user, tenants } = useAuth()
  if (isClientAccount(user, tenants)) {
    return <Navigate to="/cliente" replace />
  }
  if (user?.platform_role !== 'superadmin') {
    return (
      <AccessDenied
        title="Acesso restrito à plataforma"
        text="Esta área é exclusiva para superadministradores do BarbaFlow. Se você administra uma barbearia, acesse o painel da sua loja."
        to="/app"
        label="Ir para meu painel"
      />
    )
  }
  return <>{children}</>
}

function RequireTenant({ children }: { children: ReactNode }) {
  const { activeTenant, logout, user } = useAuth()
  if (!activeTenant) {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
        <div className="card card-pad" style={{ maxWidth: 500, textAlign: 'center' }}>
          <div className="empty-icon" style={{ margin: '0 auto 12px' }}>
            <Store size={24} />
          </div>
          <h1 style={{ fontSize: 22 }}>Nenhuma barbearia vinculada</h1>
          <p className="muted small" style={{ margin: '8px 0 18px' }}>
            Olá, {user?.name}. Sua conta ainda não possui vínculo ativo com uma barbearia. Peça ao proprietário para convidar seu e-mail ou
            entre em contato com o suporte.
          </p>
          <div className="row" style={{ justifyContent: 'center' }}>
            {user?.platform_role === 'superadmin' ? (
              <Link to="/plataforma" className="btn btn-primary">
                Ir para a plataforma
              </Link>
            ) : null}
            <button type="button" className="btn btn-outline" onClick={() => void logout()}>
              Sair
            </button>
          </div>
        </div>
      </div>
    )
  }
  return <>{children}</>
}

function RequireManagement({ children }: { children: ReactNode }) {
  const { activeTenant } = useAuth()
  if (activeTenant?.role === 'barber') {
    return (
      <AccessDenied
        title="Acesso restrito à gestão"
        text="Esta página é exclusiva do proprietário ou gerente da barbearia. Como barbeiro, você pode acompanhar sua agenda, seus atendimentos e sua central de notificações."
        to="/app"
        label="Voltar ao painel"
      />
    )
  }
  return <>{children}</>
}

function barberNav(role: string): { label?: string; items: NavItem[] }[] {
  const isBarber = role === 'barber'
  const groups: { label?: string; items: NavItem[] }[] = [
    {
      items: [
        { to: '/app', label: 'Visão geral', icon: <LayoutDashboard size={18} />, end: true },
        { to: '/app/agenda', label: 'Agenda', icon: <CalendarDays size={18} /> },
      ],
    },
    {
      label: 'Catálogo',
      items: [
        { to: '/app/servicos', label: 'Serviços', icon: <Scissors size={18} /> },
        { to: '/app/profissionais', label: 'Profissionais', icon: <Users size={18} /> },
        { to: '/app/horarios', label: 'Horários', icon: <Clock size={18} /> },
      ],
    },
    {
      label: 'Relacionamento',
      items: [
        { to: '/app/clientes', label: 'Clientes', icon: <UserRound size={18} /> },
        { to: '/app/financeiro', label: 'Financeiro', icon: <Wallet size={18} />, ownerOnly: true },
        { to: '/app/notificacoes', label: 'Notificações', icon: <Bell size={18} /> },
      ],
    },
    {
      label: 'Administração',
      items: [
        { to: '/app/configuracoes', label: 'Configurações', icon: <Settings size={18} />, ownerOnly: true },
        { to: '/app/auditoria', label: 'Auditoria', icon: <History size={18} />, ownerOnly: true },
      ],
    },
  ]
  if (!isBarber) {
    if (role === 'manager') {
      return groups.map((group) => ({
        ...group,
        items: group.items.filter((item) => item.to !== '/app/auditoria'),
      }))
    }
    return groups
  }
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => !item.ownerOnly) }))
    .filter((group) => group.items.length > 0)
}

function BarberLayout() {
  const { activeTenant, user } = useAuth()
  const role = activeTenant?.role || 'barber'
  return (
    <Shell
      brandSub="Painel da barbearia"
      nav={barberNav(role)}
      tenantSwitcher
      publicLink={activeTenant ? `/b/${activeTenant.slug}` : null}
      footLink={user?.platform_role === 'superadmin' ? { to: '/plataforma', label: 'Painel da plataforma' } : null}
    >
      <Outlet />
    </Shell>
  )
}

const CLIENT_NAV: { label?: string; items: NavItem[] }[] = [
  {
    label: 'Minha conta',
    items: [
      { to: '/cliente', label: 'Meus agendamentos', icon: <CalendarDays size={18} />, end: true },
      { to: '/cliente/agendar', label: 'Agendar atendimento', icon: <Scissors size={18} /> },
      { to: '/cliente/notificacoes', label: 'Notificações', icon: <Bell size={18} /> },
    ],
  },
]

function ClientLayout() {
  return (
    <Shell brandSub="Área do cliente" nav={CLIENT_NAV} logoutTo="/cliente/login">
      <Outlet />
    </Shell>
  )
}

const PLATFORM_NAV: { label?: string; items: NavItem[] }[] = [
  {
    items: [{ to: '/plataforma', label: 'Visão geral', icon: <BarChart3 size={18} />, end: true }],
  },
  {
    label: 'Gestão',
    items: [
      { to: '/plataforma/barbearias', label: 'Barbearias', icon: <Store size={18} /> },
      { to: '/plataforma/usuarios', label: 'Usuários', icon: <Users size={18} /> },
    ],
  },
  {
    label: 'Governança',
    items: [
      { to: '/plataforma/auditoria', label: 'Auditoria', icon: <History size={18} /> },
      { to: '/plataforma/configuracoes', label: 'Configurações', icon: <Settings2 size={18} /> },
    ],
  },
]

function PlatformLayout() {
  return (
    <Shell
      brandSub="Administração da plataforma"
      nav={PLATFORM_NAV}
      footLink={{ to: '/app', label: 'Painel da barbearia' }}
    >
      <Outlet />
    </Shell>
  )
}

function NotFound() {
  return (
    <div className="public-shell" style={{ minHeight: '100vh' }}>
      <div className="public-body" style={{ display: 'grid', placeItems: 'center' }}>
        <div className="card card-pad" style={{ maxWidth: 460, textAlign: 'center', marginTop: 60 }}>
          <div className="empty-icon" style={{ margin: '0 auto 12px' }}>
            <Scissors size={24} />
          </div>
          <h1 style={{ fontSize: 24 }}>Página não encontrada</h1>
          <p className="muted small" style={{ margin: '8px 0 18px' }}>
            O endereço informado não existe ou foi movido.
          </p>
          <Link to="/" className="btn btn-primary">
            Voltar ao início
          </Link>
        </div>
      </div>
    </div>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ScrollToTop />
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
            <Route path="/privacidade" element={<PrivacyPage />} />
            <Route path="/b/:slug" element={<PublicBooking />} />
            <Route path="/meus-agendamentos" element={<ManageAppointments />} />

            <Route path="/cliente/login" element={<ClientLoginPage />} />
            <Route path="/cliente/cadastro" element={<ClientRegisterPage />} />
            <Route
              path="/cliente"
              element={
                <RequireClient>
                  <ClientLayout />
                </RequireClient>
              }
            >
              <Route index element={<ClientArea />} />
              <Route path="agendar" element={<ClientBook />} />
              <Route path="notificacoes" element={<ClientNotifications />} />
            </Route>

            <Route
              path="/app"
              element={
                <RequireAuth>
                  <RequireTenant>
                    <BarberLayout />
                  </RequireTenant>
                </RequireAuth>
              }
            >
              <Route index element={<BarberDashboard />} />
              <Route path="agenda" element={<BarberAgenda />} />
              <Route path="servicos" element={<BarberServices />} />
              <Route path="profissionais" element={<BarberProfessionals />} />
              <Route path="horarios" element={<BarberHours />} />
              <Route path="clientes" element={<BarberCustomers />} />
              <Route path="financeiro" element={<RequireManagement><BarberFinance /></RequireManagement>} />
              <Route path="notificacoes" element={<BarberNotifications />} />
              <Route path="configuracoes" element={<RequireManagement><BarberSettings /></RequireManagement>} />
              <Route path="auditoria" element={<RequireManagement><BarberAudit /></RequireManagement>} />
            </Route>

            <Route
              path="/plataforma"
              element={
                <RequireAuth>
                  <RequireSuperadmin>
                    <PlatformLayout />
                  </RequireSuperadmin>
                </RequireAuth>
              }
            >
              <Route index element={<PlatformOverview />} />
              <Route path="barbearias" element={<PlatformTenants />} />
              <Route path="usuarios" element={<PlatformUsers />} />
              <Route path="auditoria" element={<PlatformAudit />} />
              <Route path="configuracoes" element={<PlatformSettings />} />
            </Route>

            <Route path="*" element={<NotFound />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  )
}
