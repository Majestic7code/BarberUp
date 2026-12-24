import { Badge } from './ui'
import {
  METHOD_LABELS,
  NOTIFICATION_LABELS,
  NOTIFICATION_TONES,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUS_TONES,
  STATUS_LABELS,
  STATUS_TONES,
  SUBSCRIPTION_LABELS,
  SUBSCRIPTION_TONES,
} from '../lib/format'

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONES[status] || 'neutral'}>{STATUS_LABELS[status] || status}</Badge>
}

export function SubscriptionBadge({ status }: { status: string }) {
  return <Badge tone={SUBSCRIPTION_TONES[status] || 'neutral'}>{SUBSCRIPTION_LABELS[status] || status}</Badge>
}

export function PaymentStatusBadge({ status }: { status: string }) {
  return <Badge tone={PAYMENT_STATUS_TONES[status] || 'neutral'}>{PAYMENT_STATUS_LABELS[status] || status}</Badge>
}

export function NotificationBadge({ status }: { status: string }) {
  return <Badge tone={NOTIFICATION_TONES[status] || 'neutral'}>{NOTIFICATION_LABELS[status] || status}</Badge>
}

export function MethodLabel({ method }: { method: string }) {
  return <>{METHOD_LABELS[method] || method}</>
}
