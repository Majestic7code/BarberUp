import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CreditCard, ExternalLink, Pencil, Plus, Receipt } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Paged, Plan, Subscription, SubscriptionPayment, Tenant } from '../../lib/types'
import {
  centsToInput,
  formatCents,
  formatDate,
  formatDateTime,
  parseMoneyToCents,
  SUBSCRIPTION_LABELS,
} from '../../lib/format'
import {
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Pagination,
  Spinner,
} from '../../components/ui'
import { PaymentStatusBadge, SubscriptionBadge } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

type Tab = 'subscriptions' | 'payments'

interface EditForm {
  plan_id: string
  status: string
  trial_ends_at: string
  current_period_end: string
  cancel_at_period_end: boolean
  gateway: string
}

function isoFromDateInput(value: string): string | null {
  if (!value) return null
  return new Date(`${value}T23:59:59Z`).toISOString()
}

export function PlatformSubscriptions() {
  const toast = useToast()
  const [tab, setTab] = useState<Tab>('subscriptions')
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [payments, setPayments] = useState<Paged<SubscriptionPayment> | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [payPage, setPayPage] = useState(1)

  const [editing, setEditing] = useState<Subscription | null>(null)
  const [editForm, setEditForm] = useState<EditForm | null>(null)
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [checkoutBusy, setCheckoutBusy] = useState<number | null>(null)

  const [payModal, setPayModal] = useState(false)
  const [payTenant, setPayTenant] = useState('')
  const [payAmount, setPayAmount] = useState('')
  const [payStatus, setPayStatus] = useState('paid')
  const [payRef, setPayRef] = useState('')
  const [payError, setPayError] = useState('')
  const [savingPay, setSavingPay] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const statusParam = statusFilter ? `?status=${statusFilter}` : ''
      const [subs, pays, planList, tenantList] = await Promise.all([
        api<Subscription[]>(`/platform/subscriptions${statusParam}`),
        api<Paged<SubscriptionPayment>>(`/platform/subscription-payments?page=${payPage}&page_size=10`),
        api<Plan[]>('/platform/plans'),
        api<Paged<Tenant>>('/platform/tenants?page_size=100'),
      ])
      setSubscriptions(subs)
      setPayments(pays)
      setPlans(planList)
      setTenants(tenantList.items)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [statusFilter, payPage])

  useEffect(() => {
    void load()
  }, [load])

  const openEdit = (sub: Subscription) => {
    setEditing(sub)
    setEditForm({
      plan_id: String(sub.plan_id),
      status: sub.status,
      trial_ends_at: sub.trial_ends_at ? sub.trial_ends_at.slice(0, 10) : '',
      current_period_end: sub.current_period_end ? sub.current_period_end.slice(0, 10) : '',
      cancel_at_period_end: sub.cancel_at_period_end,
      gateway: sub.gateway || 'manual',
    })
    setEditError('')
  }

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!editing || !editForm) return
    setEditError('')
    setSavingEdit(true)
    try {
      await api(`/platform/subscriptions/${editing.tenant_id}`, {
        method: 'PATCH',
        body: {
          plan_id: Number(editForm.plan_id),
          status: editForm.status,
          trial_ends_at: editForm.trial_ends_at ? isoFromDateInput(editForm.trial_ends_at) : null,
          current_period_end: editForm.current_period_end ? isoFromDateInput(editForm.current_period_end) : null,
          cancel_at_period_end: editForm.cancel_at_period_end,
          gateway: editForm.gateway.trim() || 'manual',
        },
      })
      toast.success('Assinatura atualizada')
      setEditing(null)
      await load()
    } catch (err) {
      setEditError(errorMessage(err))
    } finally {
      setSavingEdit(false)
    }
  }

  const checkout = async (sub: Subscription) => {
    setCheckoutBusy(sub.tenant_id)
    try {
      const response = await api<{ checkout_url: string }>(`/platform/subscriptions/${sub.tenant_id}/checkout`, { method: 'POST' })
      window.open(response.checkout_url, '_blank', 'noopener,noreferrer')
      toast.success('Checkout Stripe gerado. Finalize o pagamento na nova aba.')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setCheckoutBusy(null)
    }
  }

  const openPayModal = () => {
    setPayTenant('')
    setPayAmount('')
    setPayStatus('paid')
    setPayRef('')
    setPayError('')
    setPayModal(true)
  }

  const selectedTenantSub = subscriptions.find((s) => String(s.tenant_id) === payTenant)

  const submitPayment = async (event: FormEvent) => {
    event.preventDefault()
    setPayError('')
    const cents = parseMoneyToCents(payAmount)
    if (!payTenant) {
      setPayError('Selecione a barbearia')
      return
    }
    if (cents < 0) {
      setPayError('Informe um valor válido')
      return
    }
    setSavingPay(true)
    try {
      await api('/platform/subscription-payments', {
        method: 'POST',
        body: {
          tenant_id: Number(payTenant),
          subscription_id: selectedTenantSub?.id,
          amount_cents: cents,
          status: payStatus,
          gateway_ref: payRef.trim() || null,
        },
      })
      toast.success('Pagamento de assinatura registrado')
      setPayModal(false)
      await load()
    } catch (err) {
      setPayError(errorMessage(err))
    } finally {
      setSavingPay(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Assinaturas e pagamentos"
        subtitle="Ciclo de vida das assinaturas SaaS, cobrança Stripe e baixas manuais."
        actions={
          <button type="button" className="btn btn-primary" onClick={openPayModal}>
            <Plus size={16} /> Registrar pagamento
          </button>
        }
      />

      <div className="row row-wrap between" style={{ marginBottom: 16 }}>
        <div className="segmented">
          <button type="button" className={tab === 'subscriptions' ? 'active' : ''} onClick={() => setTab('subscriptions')}>
            Assinaturas ({subscriptions.length})
          </button>
          <button type="button" className={tab === 'payments' ? 'active' : ''} onClick={() => setTab('payments')}>
            Pagamentos de assinatura ({payments?.total ?? 0})
          </button>
        </div>
        {tab === 'subscriptions' ? (
          <select
            className="select"
            style={{ width: 'auto' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar assinaturas"
          >
            <option value="">Todas as assinaturas</option>
            {Object.entries(SUBSCRIPTION_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && subscriptions.length === 0 && !payments ? (
        <LoadingBlock />
      ) : tab === 'subscriptions' ? (
        <div className="card card-pad">
          {subscriptions.length === 0 ? (
            <EmptyState icon={<CreditCard size={22} />} title="Nenhuma assinatura encontrada" text="Cadastre barbearias para gerar assinaturas vinculadas a um plano." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Barbearia</th>
                    <th>Plano</th>
                    <th>Status</th>
                    <th>Valor</th>
                    <th>Início</th>
                    <th>Fim do período / teste</th>
                    <th>Gateway</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {subscriptions.map((sub) => (
                    <tr key={sub.id}>
                      <td style={{ fontWeight: 600 }}>{sub.tenant_name}</td>
                      <td>{sub.plan_name}</td>
                      <td>
                        <SubscriptionBadge status={sub.status} />
                      </td>
                      <td className="nowrap">
                        {formatCents(sub.price_cents)}/{sub.billing_interval === 'yearly' ? 'ano' : 'mês'}
                      </td>
                      <td className="nowrap">{formatDate(sub.started_at)}</td>
                      <td className="nowrap">
                        {sub.status === 'trialing' && sub.trial_ends_at
                          ? `Teste até ${formatDate(sub.trial_ends_at)}`
                          : sub.current_period_end
                            ? formatDate(sub.current_period_end)
                            : '—'}
                        {sub.cancel_at_period_end ? <div className="small muted">Cancela no fim do período</div> : null}
                      </td>
                      <td className="mono small">{sub.gateway}</td>
                      <td>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                          <button type="button" className="btn btn-sm btn-outline" onClick={() => checkout(sub)} disabled={checkoutBusy === sub.tenant_id} title="Gerar cobrança Stripe">
                            {checkoutBusy === sub.tenant_id ? <Spinner /> : <ExternalLink size={14} />} Cobrar
                          </button>
                          <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(sub)}>
                            <Pencil size={14} /> Editar
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="card card-pad">
          {!payments || payments.items.length === 0 ? (
            <EmptyState icon={<Receipt size={22} />} title="Nenhum pagamento de assinatura" text="Registre baixas manuais ou configure o Stripe para receber automaticamente." />
          ) : (
            <>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Registrado em</th>
                      <th>Barbearia</th>
                      <th>Valor</th>
                      <th>Status</th>
                      <th>Gateway</th>
                      <th>Referência</th>
                      <th>Pago em</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.items.map((payment) => (
                      <tr key={payment.id}>
                        <td className="nowrap">{formatDateTime(payment.created_at)}</td>
                        <td>{payment.tenant_name || `#${payment.tenant_id}`}</td>
                        <td className="nowrap" style={{ fontWeight: 600 }}>
                          {formatCents(payment.amount_cents)}
                        </td>
                        <td>
                          <PaymentStatusBadge status={payment.status} />
                        </td>
                        <td className="mono small">{payment.gateway}</td>
                        <td className="mono small">{payment.gateway_ref || '—'}</td>
                        <td className="nowrap">{payment.paid_at ? formatDateTime(payment.paid_at) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={payments.page} pageSize={payments.page_size} total={payments.total} onChange={setPayPage} />
            </>
          )}
        </div>
      )}

      <Modal open={Boolean(editing)} title={`Editar assinatura · ${editing?.tenant_name || ''}`} onClose={() => setEditing(null)}>
        {editForm ? (
          <form className="stack" style={{ gap: 15 }} onSubmit={submitEdit}>
            {editError ? <div className="alert alert-error" role="alert">{editError}</div> : null}
            <div className="form-grid">
              <Field label="Plano">
                <select className="select" value={editForm.plan_id} onChange={(e) => setEditForm({ ...editForm, plan_id: e.target.value })}>
                  {plans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} · {formatCents(plan.price_cents)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Status">
                <select className="select" value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}>
                  {Object.entries(SUBSCRIPTION_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Fim do teste (opcional)">
                <input type="date" className="input" value={editForm.trial_ends_at} onChange={(e) => setEditForm({ ...editForm, trial_ends_at: e.target.value })} />
              </Field>
              <Field label="Fim do período atual (opcional)">
                <input type="date" className="input" value={editForm.current_period_end} onChange={(e) => setEditForm({ ...editForm, current_period_end: e.target.value })} />
              </Field>
              <Field label="Gateway">
                <input className="input" value={editForm.gateway} onChange={(e) => setEditForm({ ...editForm, gateway: e.target.value })} placeholder="manual ou stripe" />
              </Field>
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={editForm.cancel_at_period_end} onChange={(e) => setEditForm({ ...editForm, cancel_at_period_end: e.target.checked })} />
              Cancelar automaticamente ao fim do período atual
            </label>
            <div className="modal-foot">
              <button type="button" className="btn btn-outline" onClick={() => setEditing(null)} disabled={savingEdit}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                {savingEdit ? <Spinner /> : null} Salvar assinatura
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={payModal} title="Registrar pagamento de assinatura" onClose={() => setPayModal(false)}>
        <form className="stack" style={{ gap: 15 }} onSubmit={submitPayment}>
          {payError ? <div className="alert alert-error" role="alert">{payError}</div> : null}
          <Field label="Barbearia">
            <select className="select" value={payTenant} onChange={(e) => setPayTenant(e.target.value)} required>
              <option value="">Selecione a barbearia</option>
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name} {tenant.plan_name ? `· ${tenant.plan_name}` : ''}
                </option>
              ))}
            </select>
          </Field>
          {selectedTenantSub ? (
            <div className="alert alert-info">
              Assinatura atual: <strong>{selectedTenantSub.plan_name}</strong> · {formatCents(selectedTenantSub.price_cents)} ·{' '}
              {SUBSCRIPTION_LABELS[selectedTenantSub.status] || selectedTenantSub.status}
            </div>
          ) : null}
          <div className="form-grid">
            <Field label="Valor (R$)">
              <input
                className="input"
                inputMode="decimal"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder={selectedTenantSub ? centsToInput(selectedTenantSub.price_cents) : '0,00'}
                required
              />
            </Field>
            <Field label="Status">
              <select className="select" value={payStatus} onChange={(e) => setPayStatus(e.target.value)}>
                <option value="paid">Pago</option>
                <option value="pending">Pendente</option>
                <option value="failed">Falhou</option>
                <option value="refunded">Estornado</option>
              </select>
            </Field>
            <Field label="Referência do gateway (opcional)" className="span-2">
              <input className="input" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Ex.: comprovante PIX, id da fatura" />
            </Field>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setPayModal(false)} disabled={savingPay}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingPay}>
              {savingPay ? <Spinner /> : null} Registrar pagamento
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
