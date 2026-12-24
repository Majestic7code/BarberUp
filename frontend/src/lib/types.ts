export type PlatformRole = 'superadmin' | 'user'
export type TenantRole = 'owner' | 'manager' | 'barber'

export interface User {
  id: number
  name: string
  email: string
  phone: string | null
  platform_role: PlatformRole
  is_active: boolean
}

export interface TenantMembership {
  tenant_id: number
  name: string
  slug: string
  role: TenantRole
  status: string
  logo_url: string | null
}

export interface AuthResponse {
  access_token: string
  token_type: string
  user: User
  tenants: TenantMembership[]
}

export interface MeResponse {
  user: User
  tenants: TenantMembership[]
}

export interface Tenant {
  id: number
  name: string
  slug: string
  description: string | null
  logo_url: string | null
  phone: string | null
  email: string | null
  address: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  timezone: string
  status: 'active' | 'suspended' | 'cancelled'
  professionals_count?: number
  customers_count?: number
  appointments_count?: number
  created_at: string
}

export interface PlatformStats {
  tenants_total: number
  tenants_active: number
  tenants_suspended: number
  users_total: number
  customers_total: number
  appointments_total: number
}

export interface PlatformUser {
  id: number
  name: string
  email: string
  phone: string | null
  platform_role: string
  is_active: boolean
  tenant_count: number
  last_login_at: string | null
  created_at: string
}

export interface AuditLog {
  id: number
  tenant_id: number | null
  actor_email: string | null
  action: string
  entity_type: string | null
  entity_id: string | null
  meta: Record<string, unknown>
  ip_address: string | null
  created_at: string
}

export interface Paged<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export type AppointmentListOut = Paged<Appointment>

export interface BookingRules {
  booking_min_advance_minutes: number
  booking_max_advance_days: number
  cancellation_min_hours: number
  allow_customer_cancel: boolean
  slot_step_minutes: number
  auto_confirm_booking: boolean
}

export interface Barbershop {
  id: number
  name: string
  slug: string
  description: string | null
  logo_url: string | null
  phone: string | null
  email: string | null
  address: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  timezone: string
  status: string
  booking_rules: BookingRules
}

export interface Service {
  id: number
  name: string
  description: string | null
  category: string | null
  price_cents: number
  duration_minutes: number
  is_active: boolean
  sort_order: number
  professional_ids: number[]
}

export interface Professional {
  id: number
  name: string
  bio: string | null
  avatar_url: string | null
  phone: string | null
  email: string | null
  is_active: boolean
  sort_order: number
  service_ids: number[]
}

export interface Customer {
  id: number
  user_id: number | null
  name: string
  email: string | null
  phone: string
  notes: string | null
  consent_marketing: boolean
  consent_email: boolean
  anonymized_at: string | null
  created_at: string
  updated_at: string
  appointments_count: number
  completed_count: number
  last_visit_at: string | null
  total_spent_cents: number
}

export type AppointmentStatus = 'pending' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show'

export interface Appointment {
  id: number
  reference: string
  customer: { id: number; name: string; phone: string; email: string | null }
  professional: { id: number; name: string }
  service: { id: number; name: string; duration_minutes: number; price_cents: number; category: string | null }
  start_at: string
  end_at: string
  price_cents: number
  status: AppointmentStatus
  source: string
  notes: string | null
  cancellation_reason: string | null
  cancelled_at: string | null
  completed_at: string | null
  created_at: string
  updated_at: string
  paid_cents: number
}

export interface AppointmentHistory {
  id: number
  from_status: string | null
  to_status: string
  changed_by_name: string | null
  note: string | null
  created_at: string
}

export interface Dashboard {
  today: {
    date: string
    total: number
    pending: number
    confirmed: number
    in_progress: number
    completed: number
    cancelled: number
    no_show: number
    expected_revenue_cents: number
    received_cents: number
  }
  today_appointments: Appointment[]
  next_appointment: Appointment | null
  upcoming: Appointment[]
  period: {
    date_from: string
    date_to: string
    total_appointments: number
    completed: number
    cancelled: number
    no_show: number
    pending: number
    confirmed: number
    cancellation_rate: number
    expected_revenue_cents: number
    received_cents: number
    unique_customers_served: number
  }
  month_revenue_cents: number
}

export interface Payment {
  id: number
  appointment_id: number | null
  appointment_reference: string | null
  customer_id: number | null
  customer_name: string | null
  amount_cents: number
  method: string
  status: 'pending' | 'paid' | 'refunded' | 'cancelled'
  paid_at: string | null
  notes: string | null
  created_at: string
}

export interface Expense {
  id: number
  description: string
  category: string
  amount_cents: number
  incurred_on: string
  notes: string | null
  created_at: string
}

export interface FinanceSummary {
  date_from: string
  date_to: string
  received_cents: number
  pending_cents: number
  expenses_cents: number
  estimated_profit_cents: number
  completed_services_count: number
  completed_services_value_cents: number
  average_ticket_cents: number
  cancellation_rate: number
  by_method: Record<string, number>
  by_day: { date: string; received_cents: number; expenses_cents: number; profit_cents: number }[]
}

export interface NotificationItem {
  id: number
  tenant_id: number | null
  tenant_name: string | null
  user_id: number | null
  appointment_id: number | null
  type: string
  channel: string
  recipient: string
  subject: string | null
  body: string
  status: string
  provider: string | null
  attempts: number
  last_error: string | null
  created_at: string
  sent_at: string | null
  read_at: string | null
}

export interface NotificationPage extends Paged<NotificationItem> {
  unread: number
}

export interface ProviderStatus {
  email_configured: boolean
  mode: string
  pending_count: number
  not_configured_count: number
  sent_count: number
  failed_count: number
  in_app_count: number
}

export interface BusinessHour {
  weekday: number
  is_open: boolean
  open_time: string
  close_time: string
  break_start: string | null
  break_end: string | null
}

export interface ProfessionalScheduleDay {
  professional_id: number
  weekday: number
  is_available: boolean
  start_time: string
  end_time: string
  break_start: string | null
  break_end: string | null
}

export interface ScheduleBlock {
  id: number
  professional_id: number | null
  professional_name: string | null
  start_at: string
  end_at: string
  reason: string | null
}

export interface PublicTenantSummary {
  name: string
  slug: string
  description: string | null
  logo_url: string | null
  city: string | null
  state: string | null
}

export interface PublicTenant {
  name: string
  slug: string
  description: string | null
  logo_url: string | null
  phone: string | null
  email: string | null
  address: string | null
  city: string | null
  state: string | null
  timezone: string
  booking_rules: BookingRules
  business_hours: { weekday: number; is_open: boolean; open_time: string | null; close_time: string | null }[]
  services: { id: number; name: string; description: string | null; category: string | null; price_cents: number; duration_minutes: number }[]
  professionals: { id: number; name: string; bio: string | null; avatar_url: string | null; service_ids: number[] }[]
}

export interface PublicAppointment {
  id: number
  reference: string
  status: AppointmentStatus
  start_at: string
  end_at: string
  price_cents: number
  service_name: string
  service_duration_minutes: number
  professional_name: string
  customer_name: string
  customer_phone: string
  tenant_name: string
  tenant_slug: string
  logo_url: string | null
  timezone: string
  can_cancel: boolean
  cancellation_min_hours: number
  notes: string | null
  manage_token?: string | null
}

export interface PublicAppointmentCreated {
  id: number
  reference: string
  status: AppointmentStatus
  start_at: string
  end_at: string
  price_cents: number
  service_name: string
  professional_name: string
  customer_name: string
  customer_phone: string
  tenant_name: string
  tenant_slug: string
  timezone: string
  manage_token: string
  manage_url: string
}

/* ----------------------------- Área do cliente ----------------------------- */

export interface ClientShop {
  tenant_id: number
  name: string
  slug: string
  customer_id: number
  logo_url: string | null
  city: string | null
  state: string | null
}

export interface ClientMe {
  user: User
  shops: ClientShop[]
}

export interface ClientAppointment {
  id: number
  reference: string
  status: AppointmentStatus
  start_at: string
  end_at: string
  price_cents: number
  service_id: number
  service_name: string
  service_duration_minutes: number
  professional_id: number
  professional_name: string
  tenant_id: number
  tenant_name: string
  tenant_slug: string
  logo_url: string | null
  timezone: string
  customer_name: string
  customer_phone: string
  notes: string | null
  cancellation_reason: string | null
  can_cancel: boolean
  can_reschedule: boolean
  cancellation_min_hours: number
  created_at: string
}

export interface AvailabilitySlot {
  start_at: string
  end_at: string
  label: string
}

export interface AvailabilityResponse {
  date: string
  timezone: string
  service_id: number
  professional_id: number
  slots: AvailabilitySlot[]
}
