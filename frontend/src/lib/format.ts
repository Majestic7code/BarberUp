export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
export const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']

export function formatCents(cents: number | null | undefined): string {
  const value = (cents ?? 0) / 100
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

export function formatCentsCompact(cents: number | null | undefined): string {
  const value = (cents ?? 0) / 100
  if (Math.abs(value) >= 1000) {
    return `R$ ${(value / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
  }
  return formatCents(cents)
}

export function parseMoneyToCents(input: string): number {
  const cleaned = input.replace(/[^\d,.-]/g, '').trim()
  if (!cleaned) return 0
  let normalized = cleaned
  if (cleaned.includes(',')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.')
  }
  const value = Number(normalized)
  if (!Number.isFinite(value)) return 0
  return Math.round(value * 100)
}

export function centsToInput(cents: number | null | undefined): string {
  return ((cents ?? 0) / 100).toFixed(2).replace('.', ',')
}

export function toLocalDateKey(value: string | Date, timeZone?: string): string {
  const date = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(date.getTime())) return ''
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = formatter.formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value || ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export function todayKey(timeZone?: string): string {
  return toLocalDateKey(new Date(), timeZone)
}

export function addDaysKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

export function formatDate(value: string | null | undefined, timeZone?: string, opts?: Intl.DateTimeFormatOptions): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('pt-BR', { timeZone: timeZone || 'America/Sao_Paulo', ...opts })
}

export function formatDateTime(value: string | null | undefined, timeZone?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('pt-BR', {
    timeZone: timeZone || 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatTime(value: string | null | undefined, timeZone?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString('pt-BR', {
    timeZone: timeZone || 'America/Sao_Paulo',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatShortDay(value: string, timeZone?: string): string {
  return formatDate(value, timeZone, { weekday: 'short', day: '2-digit', month: '2-digit' })
}

export function formatLongDateKey(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d, 12))
  return date.toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: 'long' })
}

export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function relativeTime(value: string): string {
  const date = new Date(value)
  const diff = Date.now() - date.getTime()
  const minutes = Math.round(diff / 60000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `${minutes} min atrás`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h atrás`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d atrás`
  return formatDate(value)
}

export function zonedToUtcIso(dateKey: string, time: string, timeZone: string): string {
  const [y, m, d] = dateKey.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const target = Date.UTC(y, m - 1, d, hh, mm)
  let utc = target
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  for (let i = 0; i < 2; i += 1) {
    const parts = formatter.formatToParts(new Date(utc))
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
    const asIfUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'))
    utc += target - asIfUtc
  }
  return new Date(utc).toISOString()
}

export function monthRange(): { from: string; to: string } {
  const today = todayKey()
  const [y, m] = today.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${y}-${String(m).padStart(2, '0')}-01`, to: `${y}-${String(m).padStart(2, '0')}-${last}` }
}

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('')
}

export const STATUS_LABELS: Record<string, string> = {
  pending: 'Aguardando',
  confirmed: 'Confirmado',
  in_progress: 'Em andamento',
  completed: 'Concluído',
  cancelled: 'Cancelado',
  no_show: 'Não compareceu',
}

export const STATUS_TONES: Record<string, string> = {
  pending: 'warning',
  confirmed: 'info',
  in_progress: 'gold',
  completed: 'success',
  cancelled: 'danger',
  no_show: 'danger',
}

export const STATUS_ACTIONS: Record<string, { next: string; label: string }[]> = {
  pending: [
    { next: 'confirmed', label: 'Confirmar' },
    { next: 'cancelled', label: 'Cancelar' },
    { next: 'no_show', label: 'Não compareceu' },
  ],
  confirmed: [
    { next: 'in_progress', label: 'Iniciar atendimento' },
    { next: 'completed', label: 'Concluir' },
    { next: 'cancelled', label: 'Cancelar' },
    { next: 'no_show', label: 'Não compareceu' },
  ],
  in_progress: [
    { next: 'completed', label: 'Concluir' },
    { next: 'cancelled', label: 'Cancelar' },
    { next: 'no_show', label: 'Não compareceu' },
  ],
  completed: [],
  cancelled: [],
  no_show: [],
}

export const METHOD_LABELS: Record<string, string> = {
  pix: 'Pix',
  cash: 'Dinheiro',
  credit: 'Crédito',
  debit: 'Débito',
  other: 'Outro',
}

export const SOURCE_LABELS: Record<string, string> = {
  public: 'Página pública',
  panel: 'Painel',
}

export const SUBSCRIPTION_LABELS: Record<string, string> = {
  trialing: 'Em teste',
  active: 'Ativa',
  past_due: 'Inadimplente',
  cancelled: 'Cancelada',
  suspended: 'Suspensa',
}

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendente',
  paid: 'Pago',
  refunded: 'Estornado',
  cancelled: 'Cancelado',
  failed: 'Falhou',
}

export const PAYMENT_STATUS_TONES: Record<string, string> = {
  pending: 'warning',
  paid: 'success',
  refunded: 'info',
  cancelled: 'danger',
  failed: 'danger',
}

export const SUBSCRIPTION_TONES: Record<string, string> = {
  trialing: 'info',
  active: 'success',
  past_due: 'warning',
  cancelled: 'danger',
  suspended: 'danger',
}

export const NOTIFICATION_LABELS: Record<string, string> = {
  pending: 'Na fila',
  not_configured: 'Não configurado',
  sent: 'Enviado',
  failed: 'Falhou',
}

export const NOTIFICATION_TONES: Record<string, string> = {
  pending: 'warning',
  not_configured: 'neutral',
  sent: 'success',
  failed: 'danger',
}

export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  booking_created: 'Agendamento recebido',
  booking_confirmed: 'Agendamento confirmado',
  new_appointment: 'Novo agendamento (equipe)',
  appointment_cancelled: 'Cancelamento',
  appointment_rescheduled: 'Reagendamento',
  appointment_completed: 'Atendimento concluído',
  appointment_reminder: 'Lembrete',
  payment_received: 'Pagamento recebido',
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  'auth.login': 'Login realizado',
  'auth.logout': 'Logout',
  'auth.password_changed': 'Senha alterada',
  'auth.password_reset': 'Senha redefinida',
  'auth.password_reset_requested': 'Redefinição de senha solicitada',
  'auth.password_reset_by_cli': 'Senha redefinida via CLI',
  'tenant.created': 'Barbearia criada',
  'tenant.updated': 'Barbearia atualizada',
  'tenant.suspended': 'Barbearia suspensa',
  'tenant.reactivated': 'Barbearia reativada',
  'subscription.updated': 'Assinatura atualizada',
  'subscription.payment_recorded': 'Pagamento de assinatura registrado',
  'subscription_payment.recorded': 'Pagamento de assinatura registrado',
  'plan.created': 'Plano criado',
  'plan.updated': 'Plano atualizado',
  'plans.default_seeded': 'Planos padrão criados',
  'platform.superadmin_provisioned': 'Superadministrador provisionado',
  'platform_settings.updated': 'Configurações da plataforma atualizadas',
  'user.status_changed': 'Status de usuário alterado',
  'service.created': 'Serviço criado',
  'service.updated': 'Serviço atualizado',
  'service.deleted': 'Serviço removido',
  'professional.created': 'Profissional criado',
  'professional.updated': 'Profissional atualizado',
  'professional.deleted': 'Profissional removido',
  'professional_schedule.updated': 'Expediente do profissional atualizado',
  'business_hours.updated': 'Horários de funcionamento atualizados',
  'schedule_block.created': 'Bloqueio de agenda criado',
  'schedule_block.deleted': 'Bloqueio de agenda removido',
  'customer.created': 'Cliente criado',
  'customer.updated': 'Cliente atualizado',
  'customer.anonymized': 'Cliente anonimizado (LGPD)',
  'customer.data_exported': 'Dados do cliente exportados (LGPD)',
  'customer.exported': 'Dados do cliente exportados',
  'appointment.created': 'Agendamento criado no painel',
  'appointment.public_created': 'Agendamento criado pelo cliente',
  'appointment.updated': 'Agendamento reagendado',
  'appointment.status_changed': 'Status do agendamento alterado',
  'appointment.public_cancelled': 'Agendamento cancelado pelo cliente',
  'appointment.public_customer_updated': 'Dados do cliente atualizados pelo próprio cliente',
  'appointment.public_lookup': 'Consulta de agendamentos pelo cliente',
  'demo.seeded': 'Dados de demonstração criados',
  'payment.created': 'Pagamento registrado',
  'payment.updated': 'Pagamento atualizado',
  'payment.deleted': 'Pagamento removido',
  'expense.created': 'Despesa registrada',
  'expense.updated': 'Despesa atualizada',
  'expense.deleted': 'Despesa removida',
  'finance.exported': 'Relatório financeiro exportado',
  'barbershop.updated': 'Dados da barbearia atualizados',
  'notifications.processed': 'Fila de notificações processada',
  'notifications.reminders_generated': 'Lembretes gerados',
  'profile.updated': 'Perfil atualizado',
}

