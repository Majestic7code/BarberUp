import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { ExternalLink, LogOut, Menu, X } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { initials } from '../lib/format'

export interface NavItem {
  to: string
  label: string
  icon: ReactNode
  end?: boolean
  ownerOnly?: boolean
}

export function Shell({
  nav,
  brandSub,
  children,
  tenantSwitcher = false,
  publicLink,
  footLink,
}: {
  nav: { label?: string; items: NavItem[] }[]
  brandSub: string
  children: ReactNode
  tenantSwitcher?: boolean
  publicLink?: string | null
  footLink?: { to: string; label: string } | null
}) {
  const { user, tenants, activeTenant, activeTenantId, setActiveTenantId, logout } = useAuth()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    setOpen(false)
  }, [activeTenantId])

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">B</div>
          <div>
            <div className="brand-name">
              Barba<span>Flow</span>
            </div>
            <div className="brand-sub">{brandSub}</div>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" style={{ marginLeft: 'auto', color: '#a1a1a1', display: open ? 'inline-flex' : 'none' }} onClick={() => setOpen(false)} aria-label="Fechar menu">
            <X size={18} />
          </button>
        </div>

        {tenantSwitcher && tenants.length > 0 ? (
          <div style={{ padding: '0 14px 8px' }}>
            <select
              className="tenant-select"
              aria-label="Selecionar barbearia"
              value={activeTenantId ?? ''}
              onChange={(e) => setActiveTenantId(Number(e.target.value))}
            >
              {tenants.map((tenant) => (
                <option key={tenant.tenant_id} value={tenant.tenant_id}>
                  {tenant.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {tenantSwitcher && activeTenant ? (
          <div className="tenant-switch">
            <div className="avatar avatar-dark">{initials(activeTenant.name)}</div>
            <div className="tenant-switch-info">
              <div className="tenant-switch-name">{activeTenant.name}</div>
              <div className="tenant-switch-role">{activeTenant.role === 'owner' ? 'Proprietário' : activeTenant.role === 'manager' ? 'Gerente' : 'Barbeiro'}</div>
            </div>
          </div>
        ) : null}

        <nav className="nav" aria-label="Navegação principal">
          {nav.map((group, index) => (
            <div key={index}>
              {group.label ? <div className="nav-label">{group.label}</div> : null}
              {group.items.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  {item.icon}
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
          {footLink ? (
            <>
              <div className="nav-label">Plataforma</div>
              <NavLink to={footLink.to} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                <ExternalLink size={18} />
                <span>{footLink.label}</span>
              </NavLink>
            </>
          ) : null}
        </nav>

        <div className="sidebar-foot">
          {publicLink ? (
            <a className="nav-link" href={publicLink} target="_blank" rel="noreferrer">
              <ExternalLink size={18} />
              <span>Ver página pública</span>
            </a>
          ) : null}
          <div className="sidebar-user">
            <div className="avatar avatar-dark">{initials(user?.name || 'Usuário')}</div>
            <div className="grow">
              <div className="sidebar-user-name">{user?.name}</div>
              <div className="sidebar-user-email">{user?.email}</div>
            </div>
            <button type="button" className="sidebar-logout" onClick={handleLogout} aria-label="Sair" title="Sair">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <div className={`sidebar-overlay ${open ? 'open' : ''}`} onClick={() => setOpen(false)} />

      <div className="main">
        <div className="mobile-topbar">
          <button type="button" onClick={() => setOpen(true)} aria-label="Abrir menu" style={{ width: 'auto', padding: '0 10px', gap: 8, display: 'flex', alignItems: 'center', fontWeight: 600, fontSize: 13 }}>
            <Menu size={18} /> Menu
          </button>
          <div className="row">
            <div className="brand-mark">B</div>
            <span className="brand-name" style={{ fontSize: 16 }}>
              Barba<span>Flow</span>
            </span>
          </div>
          <div style={{ width: 38 }} />
        </div>
        <main className="content">{children}</main>
      </div>
    </div>
  )
}
