import type { TenantMembership, User } from './types'

export function isClientAccount(user: User | null, tenants: TenantMembership[]): boolean {
  return Boolean(user && user.platform_role === 'user' && tenants.length === 0)
}

export function homePathFor(user: User | null, tenants: TenantMembership[]): string {
  if (!user) return '/'
  if (user.platform_role === 'superadmin') return '/plataforma'
  if (isClientAccount(user, tenants)) return '/cliente'
  return '/app'
}
