import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  Wallet,
} from 'lucide-react'
import { api, downloadFile, errorMessage } from '../../lib/api'
import type {
  Appointment,
  Expense,
  FinanceSummary,
  Paged,
  Payment,
} from '../../lib/types'
import {
  centsToInput,
  formatCents,
  formatDate,
  formatDateTime,
  METHOD_LABELS,
  monthRange,
  parseMoneyToCents,
  PAYMENT_STATUS_LABELS,
  todayKey,
} from '../../lib/format'
import { useTenant } from '../../lib/tenant'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Pagination,
  Spinner,
  StatCard,
} from '../../components/ui'
import { PaymentStatusBadge, MethodLabel } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

interface PaymentForm {
  appointment_id: string
  amount: string
  method: string
  status: string
  notes: string
}

interface ExpenseForm {
  description: string
  category: string
  amount: string
  incurred_on: string
  notes: string
}

const EMPTY_PAYMENT: PaymentForm = {
  appointment_id: '',
  amount: '',
  method: 'pix',
  status: 'paid',
  notes: '',
}

export function BarberFinance() {
  const { tenantId, role } = useTenant()
  const isOwner = role === 'owner'
  const toast = useToast()

  const initialRange = monthRange()
  const [dateFrom, setDateFrom] = useState(initialRange.from)
  const [dateTo, setDateTo] = useState(initialRange.to)

  const [summary, setSummary] = useState<FinanceSummary | null>(null)
  const [payments, setPayments] = useState<Paged<Payment> | null>(null)
  const [expenses, setExpenses] = useState<Paged<Expense> | null>(null)
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [payStatusFilter, setPayStatusFilter] = useState('')
  const [payPage, setPayPage] = useState(1)
  const [expPage, setExpPage] = useState(1)
  const [actionBusy, setActionBusy] = useState(false)

  const [paymentModal, setPaymentModal] = useState(false)
  const [paymentForm, setPaymentForm] = useState<PaymentForm>(EMPTY_PAYMENT)
  const [paymentError, setPaymentError] = useState('')
  const [savingPayment, setSavingPayment] = useState(false)

  const [expenseModal, setExpenseModal] = useState(false)
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null)
  const [expenseForm, setExpenseForm] = useState<ExpenseForm>({ description: '', category: 'geral', amount: '', incurred_on: todayKey(), notes: '' })
  const [expenseError, setExpenseError] = useState('')
  const [savingExpense, setSavingExpense] = useState(false)
  const [deleteExpense, setDeleteExpense] = useState<Expense | null>(null)
  const [deletePayment, setDeletePayment] = useState<Payment | null>(null)

  useEffect(() => {
    setPayPage(1)
    setExpPage(1)
  }, [dateFrom, dateTo, payStatusFilter])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const range = `date_from=${dateFrom}&date_to=${dateTo}`
      const statusParam = payStatusFilter ? `&status=${payStatusFilter}` : ''
      const [sum, pays, exps, appts] = await Promise.all([
        api<FinanceSummary>(`/barber/finance/summary?${range}`, { tenantId }),
        api<Paged<Payment>>(`/barber/finance/payments?${range}${statusParam}&page=${payPage}&page_size=10`, { tenantId }),
        api<Paged<Expense>>(`/barber/finance/expenses?${range}&page=${expPage}&page_size=10`, { tenantId }),
        api<Paged<Appointment>>(`/barber/appointments?date_from=${dateFrom}&date_to=${dateTo}&status=completed&page_size=100`, { tenantId }),
      ])
      setSummary(sum)
      setPayments(pays)
      setExpenses(exps)
      setAppointments(appts.items)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, dateFrom, dateTo, payStatusFilter, payPage, expPage])

  useEffect(() => {
    void load()
  }, [load])

  const openPaymentModal = () => {
    setPaymentForm(EMPTY_PAYMENT)
    setPaymentError('')
    setPaymentModal(true)
  }

  const selectedAppointment = appointments.find((a) => String(a.id) === paymentForm.appointment_id)
  const remainingCents = selectedAppointment ? Math.max(0, selectedAppointment.price_cents - selectedAppointment.paid_cents) : 0

  const submitPayment = async (event: FormEvent) => {
    event.preventDefault()
    setPaymentError('')
    const cents = parseMoneyToCents(paymentForm.amount)
    if (cents <= 0) {
      setPaymentError('Informe um valor maior que zero')
      return
    }
    setSavingPayment(true)
    try {
      await api('/barber/finance/payments', {
        method: 'POST',
        tenantId,
        body: {
          appointment_id: paymentForm.appointment_id ? Number(paymentForm.appointment_id) : null,
          amount_cents: cents,
          method: paymentForm.method,
          status: paymentForm.status,
          notes: paymentForm.notes.trim() || null,
        },
      })
      toast.success('Pagamento registrado')
      setPaymentModal(false)
      await load()
    } catch (err) {
      setPaymentError(errorMessage(err))
    } finally {
      setSavingPayment(false)
    }
  }

  const markPaid = async (payment: Payment) => {
    setActionBusy(true)
    try {
      await api(`/barber/finance/payments/${payment.id}`, { method: 'PATCH', tenantId, body: { status: 'paid' } })
      toast.success('Pagamento marcado como pago')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setActionBusy(false)
    }
  }

  const confirmDeletePayment = async () => {
    if (!deletePayment) return
    setActionBusy(true)
    try {
      await api(`/barber/finance/payments/${deletePayment.id}`, { method: 'DELETE', tenantId })
      toast.success('Pagamento removido')
      setDeletePayment(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setActionBusy(false)
    }
  }

  const openCreateExpense = () => {
    setEditingExpense(null)
    setExpenseForm({ description: '', category: 'geral', amount: '', incurred_on: todayKey(), notes: '' })
    setExpenseError('')
    setExpenseModal(true)
  }

  const openEditExpense = (expense: Expense) => {
    setEditingExpense(expense)
    setExpenseForm({
      description: expense.description,
      category: expense.category,
      amount: centsToInput(expense.amount_cents),
      incurred_on: expense.incurred_on,
      notes: expense.notes || '',
    })
    setExpenseError('')
    setExpenseModal(true)
  }

  const submitExpense = async (event: FormEvent) => {
    event.preventDefault()
    setExpenseError('')
    const cents = parseMoneyToCents(expenseForm.amount)
    if (expenseForm.description.trim().length < 2) {
      setExpenseError('Informe uma descrição para a despesa')
      return
    }
    if (cents <= 0) {
      setExpenseError('Informe um valor maior que zero')
      return
    }
    setSavingExpense(true)
    try {
      const body = {
        description: expenseForm.description.trim(),
        category: expenseForm.category.trim() || 'geral',
        amount_cents: cents,
        incurred_on: expenseForm.incurred_on,
        notes: expenseForm.notes.trim() || null,
      }
      if (editingExpense) {
        await api(`/barber/finance/expenses/${editingExpense.id}`, { method: 'PATCH', tenantId, body })
        toast.success('Despesa atualizada')
      } else {
        await api('/barber/finance/expenses', { method: 'POST', tenantId, body })
        toast.success('Despesa registrada')
      }
      setExpenseModal(false)
      await load()
    } catch (err) {
      setExpenseError(errorMessage(err))
    } finally {
      setSavingExpense(false)
    }
  }

  const confirmDeleteExpense = async () => {
    if (!deleteExpense) return
    setActionBusy(true)
    try {
      await api(`/barber/finance/expenses/${deleteExpense.id}`, { method: 'DELETE', tenantId })
      toast.success('Despesa removida')
      setDeleteExpense(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setActionBusy(false)
    }
  }

  const exportCsv = async (kind: 'payments' | 'expenses') => {
    try {
      await downloadFile(
        `/barber/finance/export.csv?kind=${kind}&date_from=${dateFrom}&date_to=${dateTo}`,
        tenantId,
        `barbaflow-${kind === 'payments' ? 'pagamentos' : 'despesas'}-${dateFrom}-a-${dateTo}.csv`,
      )
      toast.success('Relatório CSV exportado')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const quickRange = (kind: 'today' | 'month') => {
    if (kind === 'today') {
      const today = todayKey()
      setDateFrom(today)
      setDateTo(today)
    } else {
      const range = monthRange()
      setDateFrom(range.from)
      setDateTo(range.to)
    }
  }

  const maxMethod = summary ? Math.max(1, ...Object.values(summary.by_method)) : 1

  return (
    <div>
      <PageHeader
        title="Financeiro"
        subtitle="Recebimentos, despesas, lucro estimado e relatórios da barbearia."
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={() => exportCsv('payments')}>
              <Download size={16} /> CSV pagamentos
            </button>
            <button type="button" className="btn btn-outline" onClick={() => exportCsv('expenses')}>
              <Download size={16} /> CSV despesas
            </button>
            <button type="button" className="btn btn-primary" onClick={openPaymentModal}>
              <Plus size={16} /> Registrar pagamento
            </button>
          </>
        }
      />

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div className="row row-wrap between">
          <div className="row row-wrap" style={{ alignItems: 'flex-end' }}>
            <Field label="De">
              <input type="date" className="input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </Field>
            <Field label="Até">
              <input type="date" className="input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </Field>
            <div className="segmented" style={{ marginBottom: 4 }}>
              <button type="button" onClick={() => quickRange('today')}>
                Hoje
              </button>
              <button type="button" onClick={() => quickRange('month')}>
                Este mês
              </button>
            </div>
          </div>
          <span className="small muted">Período selecionado: {formatDate(`${dateFrom}T12:00:00Z`, 'UTC')} a {formatDate(`${dateTo}T12:00:00Z`, 'UTC')}</span>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !summary ? (
        <LoadingBlock />
      ) : summary ? (
        <div className="stack" style={{ gap: 20 }}>
          <div className="grid grid-4">
            <StatCard label="Recebido" value={formatCents(summary.received_cents)} sub={`${summary.completed_services_count} atendimento(s) concluído(s)`} icon={<ArrowUpRight size={18} />} tone="gold" />
            <StatCard label="A receber (pendente)" value={formatCents(summary.pending_cents)} sub="Pagamentos pendentes no período" icon={<Wallet size={18} />} />
            <StatCard label="Despesas" value={formatCents(summary.expenses_cents)} sub="Custos lançados no período" icon={<ArrowDownRight size={18} />} />
            <StatCard label="Lucro estimado" value={formatCents(summary.estimated_profit_cents)} sub="Recebido menos despesas" icon={<Receipt size={18} />} tone="dark" />
          </div>

          <div className="grid grid-split">
            <div className="card card-pad">
              <div className="card-head">
                <div className="card-title">Recebimentos por forma de pagamento</div>
                <span className="small muted">Ticket médio: {formatCents(summary.average_ticket_cents)}</span>
              </div>
              {Object.keys(summary.by_method).length === 0 ? (
                <p className="small muted">Nenhum pagamento recebido no período.</p>
              ) : (
                <div className="stack" style={{ gap: 12 }}>
                  {Object.entries(summary.by_method).map(([method, value]) => (
                    <div key={method}>
                      <div className="row between small" style={{ marginBottom: 4 }}>
                        <span>{METHOD_LABELS[method] || method}</span>
                        <strong>{formatCents(value)}</strong>
                      </div>
                      <div className="bar-track">
                        <div className="bar-fill" style={{ width: `${Math.max(4, Math.round((value / maxMethod) * 100))}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="divider" style={{ margin: '16px 0' }} />
              <div className="row row-wrap" style={{ gap: 24 }}>
                <div>
                  <div className="small muted">Valor dos serviços concluídos</div>
                  <strong>{formatCents(summary.completed_services_value_cents)}</strong>
                </div>
                <div>
                  <div className="small muted">Taxa de cancelamento</div>
                  <strong>{Math.round((summary.cancellation_rate || 0) * 100)}%</strong>
                </div>
              </div>
            </div>

            <div className="card card-pad">
              <div className="card-title" style={{ marginBottom: 12 }}>
                Resultado por dia
              </div>
              {summary.by_day.length === 0 ? (
                <p className="small muted">Sem movimentação diária para exibir.</p>
              ) : (
                <div className="stack" style={{ gap: 9 }}>
                  {summary.by_day.slice(-10).map((day) => {
                    const row = day as { date: string; received_cents: number; expenses_cents: number; profit_cents: number }
                    return (
                      <div className="row between small" key={row.date}>
                        <span>{formatDate(`${row.date}T12:00:00Z`, 'UTC')}</span>
                        <span className="muted">Receb. {formatCents(row.received_cents)}</span>
                        <strong style={{ color: row.profit_cents >= 0 ? 'var(--success)' : 'var(--danger)' }}>{formatCents(row.profit_cents)}</strong>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">Pagamentos</div>
                <div className="small muted">Lançamentos do período</div>
              </div>
              <select className="select" style={{ width: 'auto', minHeight: 36 }} value={payStatusFilter} onChange={(e) => setPayStatusFilter(e.target.value)} aria-label="Filtrar pagamentos por status">
                <option value="">Todos os status</option>
                {Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {!payments || payments.items.length === 0 ? (
              <EmptyState icon={<Wallet size={22} />} title="Nenhum pagamento no período" text="Registre recebimentos ou conclua atendimentos para vê-los aqui." />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Data</th>
                        <th>Cliente</th>
                        <th>Agendamento</th>
                        <th>Método</th>
                        <th>Valor</th>
                        <th>Status</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {payments.items.map((payment) => (
                        <tr key={payment.id}>
                          <td className="nowrap">{formatDateTime(payment.paid_at || payment.created_at)}</td>
                          <td>{payment.customer_name || '—'}</td>
                          <td className="mono">{payment.appointment_reference || 'Avulso'}</td>
                          <td>
                            <MethodLabel method={payment.method} />
                          </td>
                          <td className="nowrap" style={{ fontWeight: 600 }}>
                            {formatCents(payment.amount_cents)}
                          </td>
                          <td>
                            <PaymentStatusBadge status={payment.status} />
                          </td>
                          <td>
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                              {payment.status === 'pending' ? (
                                <button type="button" className="btn btn-sm btn-primary" disabled={actionBusy} onClick={() => markPaid(payment)}>
                                  <CheckCircle2 size={14} /> Receber
                                </button>
                              ) : null}
                              {isOwner ? (
                                <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => setDeletePayment(payment)} aria-label="Remover pagamento">
                                  <Trash2 size={15} />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={payments.page} pageSize={payments.page_size} total={payments.total} onChange={setPayPage} />
              </>
            )}
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">Despesas</div>
                <div className="small muted">Custos operacionais lançados no período</div>
              </div>
              <button type="button" className="btn btn-sm btn-outline" onClick={openCreateExpense}>
                <Plus size={14} /> Nova despesa
              </button>
            </div>
            {!expenses || expenses.items.length === 0 ? (
              <EmptyState icon={<Receipt size={22} />} title="Nenhuma despesa no período" text="Lance produtos, aluguel, comissões e outros custos para calcular o lucro." action={<button type="button" className="btn btn-primary btn-sm" onClick={openCreateExpense}><Plus size={14} /> Lançar despesa</button>} />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Data</th>
                        <th>Descrição</th>
                        <th>Categoria</th>
                        <th>Valor</th>
                        <th>Observação</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {expenses.items.map((expense) => (
                        <tr key={expense.id}>
                          <td className="nowrap">{formatDate(`${expense.incurred_on}T12:00:00Z`, 'UTC')}</td>
                          <td>{expense.description}</td>
                          <td>
                            <Badge tone="neutral">{expense.category}</Badge>
                          </td>
                          <td className="nowrap" style={{ fontWeight: 600 }}>
                            {formatCents(expense.amount_cents)}
                          </td>
                          <td className="small muted">{expense.notes || '—'}</td>
                          <td>
                            <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                              <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => openEditExpense(expense)} aria-label="Editar despesa">
                                <Pencil size={15} />
                              </button>
                              <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => setDeleteExpense(expense)} aria-label="Remover despesa">
                                <Trash2 size={15} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={expenses.page} pageSize={expenses.page_size} total={expenses.total} onChange={setExpPage} />
              </>
            )}
          </div>
        </div>
      ) : null}

      <Modal open={paymentModal} title="Registrar pagamento" onClose={() => setPaymentModal(false)}>
        <form className="stack" style={{ gap: 15 }} onSubmit={submitPayment}>
          {paymentError ? <div className="alert alert-error" role="alert">{paymentError}</div> : null}
          <Field label="Agendamento concluído (opcional)" hint="Vincule para controlar o saldo do atendimento. Deixe em branco para receitas avulsas.">
            <select
              className="select"
              value={paymentForm.appointment_id}
              onChange={(e) => {
                const id = e.target.value
                const appt = appointments.find((a) => String(a.id) === id)
                setPaymentForm((f) => ({
                  ...f,
                  appointment_id: id,
                  amount: appt ? centsToInput(Math.max(0, appt.price_cents - appt.paid_cents)) : f.amount,
                }))
              }}
            >
              <option value="">Pagamento avulso</option>
              {appointments
                .filter((a) => a.paid_cents < a.price_cents)
                .map((appt) => (
                  <option key={appt.id} value={appt.id}>
                    {appt.reference} · {appt.customer.name} · {appt.service.name} · resta {formatCents(appt.price_cents - appt.paid_cents)}
                  </option>
                ))}
            </select>
          </Field>
          {selectedAppointment ? (
            <div className="alert alert-info">
              Valor do atendimento: {formatCents(selectedAppointment.price_cents)} · Pago: {formatCents(selectedAppointment.paid_cents)} · Restante:{' '}
              <strong>{formatCents(remainingCents)}</strong>
            </div>
          ) : null}
          <div className="form-grid">
            <Field label="Valor (R$)">
              <input className="input" inputMode="decimal" value={paymentForm.amount} onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} required />
            </Field>
            <Field label="Forma de pagamento">
              <select className="select" value={paymentForm.method} onChange={(e) => setPaymentForm({ ...paymentForm, method: e.target.value })}>
                {Object.entries(METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <select className="select" value={paymentForm.status} onChange={(e) => setPaymentForm({ ...paymentForm, status: e.target.value })}>
                <option value="paid">Pago</option>
                <option value="pending">Pendente</option>
              </select>
            </Field>
            <Field label="Observação">
              <input className="input" value={paymentForm.notes} onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })} placeholder="Opcional" />
            </Field>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setPaymentModal(false)} disabled={savingPayment}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingPayment}>
              {savingPayment ? <Spinner /> : null} Registrar pagamento
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={expenseModal} title={editingExpense ? 'Editar despesa' : 'Nova despesa'} onClose={() => setExpenseModal(false)}>
        <form className="stack" style={{ gap: 15 }} onSubmit={submitExpense}>
          {expenseError ? <div className="alert alert-error" role="alert">{expenseError}</div> : null}
          <div className="form-grid">
            <Field label="Descrição" className="span-2">
              <input className="input" value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} required placeholder="Ex.: Compra de pomadas e lâminas" />
            </Field>
            <Field label="Categoria">
              <input className="input" value={expenseForm.category} onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })} placeholder="produtos, aluguel, marketing..." />
            </Field>
            <Field label="Valor (R$)">
              <input className="input" inputMode="decimal" value={expenseForm.amount} onChange={(e) => setExpenseForm({ ...expenseForm, amount: e.target.value })} required />
            </Field>
            <Field label="Data">
              <input type="date" className="input" value={expenseForm.incurred_on} onChange={(e) => setExpenseForm({ ...expenseForm, incurred_on: e.target.value })} required />
            </Field>
            <Field label="Observação">
              <input className="input" value={expenseForm.notes} onChange={(e) => setExpenseForm({ ...expenseForm, notes: e.target.value })} placeholder="Opcional" />
            </Field>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setExpenseModal(false)} disabled={savingExpense}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={savingExpense}>
              {savingExpense ? <Spinner /> : null} {editingExpense ? 'Salvar alterações' : 'Lançar despesa'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteExpense)}
        title="Remover despesa"
        message={<>Deseja remover a despesa <strong>{deleteExpense?.description}</strong> ({formatCents(deleteExpense?.amount_cents)})?</>}
        confirmLabel="Remover"
        busy={actionBusy}
        onConfirm={confirmDeleteExpense}
        onClose={() => setDeleteExpense(null)}
      />
      <ConfirmDialog
        open={Boolean(deletePayment)}
        title="Remover pagamento"
        message={<>Deseja remover o pagamento de <strong>{formatCents(deletePayment?.amount_cents)}</strong>? O saldo do agendamento voltará a ficar em aberto.</>}
        confirmLabel="Remover"
        busy={actionBusy}
        onConfirm={confirmDeletePayment}
        onClose={() => setDeletePayment(null)}
      />
    </div>
  )
}
