import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { api, refreshAccessToken, setAccessToken } from '../lib/api'
import type { AuthResponse, MeResponse, TenantMembership, User } from '../lib/types'

const TENANT_KEY = 'barbaflow_active_tenant'

export interface ClientRegisterInput {
  name: string
  email: string
  phone: string
  password: string
  shop_slug?: string
}

interface AuthContextValue {
  user: User | null
  tenants: TenantMembership[]
  activeTenantId: number | null
  activeTenant: TenantMembership | null
  booting: boolean
  login: (email: string, password: string) => Promise<AuthResponse>
  loginClient: (email: string, password: string) => Promise<AuthResponse>
  registerClient: (input: ClientRegisterInput) => Promise<AuthResponse>
  logout: () => Promise<void>
  refreshMe: () => Promise<void>
  setActiveTenantId: (id: number) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [tenants, setTenants] = useState<TenantMembership[]>([])
  const [activeTenantId, setActiveTenantIdState] = useState<number | null>(null)
  const [booting, setBooting] = useState(true)

  const applyMe = useCallback((me: MeResponse) => {
    setUser(me.user)
    setTenants(me.tenants)
    setActiveTenantIdState((current) => {
      const stored = Number(localStorage.getItem(TENANT_KEY)) || null
      const preferred = current ?? stored
      const valid = me.tenants.find((t) => t.tenant_id === preferred) || me.tenants[0] || null
      if (valid) localStorage.setItem(TENANT_KEY, String(valid.tenant_id))
      return valid ? valid.tenant_id : null
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    async function boot() {
      const token = await refreshAccessToken()
      if (token) {
        try {
          const me = await api<MeResponse>('/auth/me')
          if (!cancelled) applyMe(me)
        } catch {
          if (!cancelled) {
            setAccessToken(null)
            setUser(null)
            setTenants([])
          }
        }
      }
      if (!cancelled) setBooting(false)
    }
    boot()
    const onUnauthorized = () => {
      setAccessToken(null)
      setUser(null)
      setTenants([])
      setActiveTenantIdState(null)
    }
    window.addEventListener('barbaflow:unauthorized', onUnauthorized)
    return () => {
      cancelled = true
      window.removeEventListener('barbaflow:unauthorized', onUnauthorized)
    }
  }, [applyMe])

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api<AuthResponse>('/auth/login', {
        method: 'POST',
        body: { email, password },
        auth: false,
      })
      setAccessToken(data.access_token)
      localStorage.removeItem(TENANT_KEY)
      applyMe({ user: data.user, tenants: data.tenants })
      return data
    },
    [applyMe],
  )

  const loginClient = useCallback(
    async (email: string, password: string) => {
      const data = await api<AuthResponse>('/client/login', {
        method: 'POST',
        body: { email, password },
        auth: false,
      })
      setAccessToken(data.access_token)
      localStorage.removeItem(TENANT_KEY)
      applyMe({ user: data.user, tenants: [] })
      return data
    },
    [applyMe],
  )

  const registerClient = useCallback(
    async (input: ClientRegisterInput) => {
      const data = await api<AuthResponse>('/client/register', {
        method: 'POST',
        body: input,
        auth: false,
      })
      setAccessToken(data.access_token)
      localStorage.removeItem(TENANT_KEY)
      applyMe({ user: data.user, tenants: [] })
      return data
    },
    [applyMe],
  )

  const logout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST', auth: false })
    } catch {
      // mesmo que a rede falhe, limpamos o estado local
    }
    setAccessToken(null)
    setUser(null)
    setTenants([])
    setActiveTenantIdState(null)
    localStorage.removeItem(TENANT_KEY)
  }, [])

  const refreshMe = useCallback(async () => {
    const me = await api<MeResponse>('/auth/me')
    applyMe(me)
  }, [applyMe])

  const setActiveTenantId = useCallback(
    (id: number) => {
      if (!tenants.some((t) => t.tenant_id === id)) return
      setActiveTenantIdState(id)
      localStorage.setItem(TENANT_KEY, String(id))
    },
    [tenants],
  )

  const activeTenant = useMemo(
    () => tenants.find((t) => t.tenant_id === activeTenantId) || null,
    [tenants, activeTenantId],
  )

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      tenants,
      activeTenantId,
      activeTenant,
      booting,
      login,
      loginClient,
      registerClient,
      logout,
      refreshMe,
      setActiveTenantId,
    }),
    [user, tenants, activeTenantId, activeTenant, booting, login, loginClient, registerClient, logout, refreshMe, setActiveTenantId],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth precisa estar dentro de AuthProvider')
  return context
}
