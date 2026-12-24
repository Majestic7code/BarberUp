import { useAuth } from '../context/AuthContext'

export function useTenant() {
  const { activeTenant, activeTenantId, user } = useAuth()
  if (!activeTenant || !activeTenantId || !user) {
    throw new Error('Nenhuma barbearia selecionada')
  }
  return { tenantId: activeTenantId, tenant: activeTenant, role: activeTenant.role, user }
}
