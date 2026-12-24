import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  History,
  Plus,
  Search,
  StickyNote,
} from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type {
  Appointment,
  AppointmentHistory,
  AppointmentListOut,
  Barbershop,
  Customer,
  Paged,
  Professional,
  Service,
} from '../../lib/types'
import {
  addDaysKey,
  centsToInput,
  formatCents,
  formatDate,
  formatDateTime,
  formatLongDateKey,
  formatTime,
  parseMoneyToCents,
  STATUS_ACTIONS,
  STATUS_LABELS,
  todayKey,
  toLocalDateKey,
  weekdayOfKey,
  zonedToUtcIso,
} from '../../lib/format'
import { useTenant } from '../../lib/tenant'
import {
  Badge,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Pagination,
  Spinner,
} from '../../components/ui'
import { StatusBadge } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

type ViewMode = 'day' | 'week' | 'month' | 'list'

const VIEWS: { key: ViewMode; label: string }[] = [
  { key: 'day', label: 'Dia' },
  { key: 'week', label: 'Semana' },
  { key: 'month', label: 'Mês' },
  { key: 'list', label: 'Lista' },
]

const STATUS_FILTERS = ['', 'pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']

function computeRange(view: ViewMode, anchor: string): { from: string; to: string } {
  if (view === 'week') {
    const weekday = weekdayOfKey(anchor)
    const offset = (weekday + 6) % 7
    const from = addDaysKey(anchor, -offset)
    return { from, to: addDaysKey(from, 6) }
  }
  if (view === 'month') {
    const [year, month] = anchor.split('-').map(Number)
    const first = `${year}-${String(month).padStart(2, '0')}-01`
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    return { from: first, to: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` }
  }
  return { from: anchor, to: anchor }
}

function shiftAnchor(view: ViewMode, anchor: string, direction: number): string {
  if (view === 'day') return addDaysKey(anchor, direction)
  if (view === 'week') return addDaysKey(anchor, 7 * direction)
  if (view === 'month') {
    const [year, month] = anchor.split('-').map(Number)
    const date = new Date(Date.UTC(year, month - 1 + direction, 1))
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`
  }
  return anchor
}

function dayLabel(key: string): string {
  return new Date(`${key}T12:00:00Z`).toLocaleDateString('pt-BR', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  })
}

function ApptChip({
  item,
  timezone,
  onClick,
}: {
  item: Appointment
  timezone: string
  onClick: (item: Appointment) => void
}) {
  return (
    <button type="button" className={`appt-chip status-${item.status}`} onClick={() => onClick(item)}>
      <div className="row between">
        <span className="appt-chip-time">{formatTime(item.start_at, timezone)}</span>
        <span className="small" style={{ color: 'var(--text-soft)' }}>
          {formatTime(item.end_at, timezone)}
        </span>
      </div>
      <span className="appt-chip-name">{item.customer.name}</span>
      <span className="appt-chip-meta">
        {item.service.name} · {item.professional.name}
      </span>
      <span className="row between" style={{ marginTop: 3 }}>
        <span className="appt-chip-meta">{STATUS_LABELS[item.status] || item.status}</span>
        <span className="small gold-text" style={{ fontWeight: 600 }}>
          {formatCents(item.price_cents)}
        </span>
      </span>
    </button>
  )
}

export function BarberAgenda() {
  const { tenantId, role } = useTenant()
  const toast = useToast()
  const canManageFinance = role !== 'barber'

  const [shop, setShop] = useState<Barbershop | null>(null)
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [ownProfessionalId, setOwnProfessionalId] = useState<number | null>(null)
  const [services, setServices] = useState<Service[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const timezone = shop?.timezone || 'America/Sao_Paulo'

  const [view, setView] = useState<ViewMode>('day')
  const [anchor, setAnchor] = useState(() => todayKey())
  const [professionalId, setProfessionalId] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const [data, setData] = useState<AppointmentListOut | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [selected, setSelected] = useState<Appointment | null>(null)
  const [history, setHistory] = useState<AppointmentHistory[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState('pix')
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleTime, setRescheduleTime] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [customerMode, setCustomerMode] = useState<'new' | 'existing'>('new')
  const [customerId, setCustomerId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerEmail, setCustomerEmail] = useState('')
  const [serviceId, setServiceId] = useState('')
  const [newProfessionalId, setNewProfessionalId] = useState('')
  const [newDate, setNewDate] = useState(() => todayKey())
  const [newTime, setNewTime] = useState('09:00')
  const [newNotes, setNewNotes] = useState('')
  const [newStatus, setNewStatus] = useState<'confirmed' | 'pending'>('confirmed')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  useEffect(() => {
    let cancelled = false
    Promise.all([
      api<Barbershop>('/barber/barbershop', { tenantId }),
      api<Professional[]>('/barber/professionals', { tenantId }),
      api<Service[]>('/barber/services', { tenantId }),
      api<Paged<Customer>>('/barber/customers?page_size=100', { tenantId }),
    ])
      .then(([shopData, profs, svcs, custs]) => {
        if (cancelled) return
        setShop(shopData)
        setProfessionals(profs)
        setServices(svcs)
        setCustomers(custs.items)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [tenantId])

  useEffect(() => {
    if (role !== 'barber') {
      setOwnProfessionalId(null)
      return
    }
    let cancelled = false
    api<Professional | null>('/barber/me/professional', { tenantId })
      .then((professional) => {
        if (!cancelled) setOwnProfessionalId(professional?.id ?? null)
      })
      .catch(() => {
        if (!cancelled) setOwnProfessionalId(null)
      })
    return () => {
      cancelled = true
    }
  }, [role, tenantId])

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 350)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    setPage(1)
  }, [view, anchor, professionalId, statusFilter, search])

  const range = useMemo(() => (view === 'list' ? null : computeRange(view, anchor)), [view, anchor])

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams()
      if (view === 'list') {
        params.set('page', String(page))
        params.set('page_size', '20')
        params.set('order', 'desc')
      } else {
        params.set('date_from', range!.from)
        params.set('date_to', range!.to)
        params.set('order', 'asc')
        params.set('page_size', '200')
      }
      if (professionalId) params.set('professional_id', professionalId)
      if (statusFilter) params.set('status', statusFilter)
      if (search) params.set('search', search)
      setData(await api<AppointmentListOut>(`/barber/appointments?${params.toString()}`, { tenantId }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, view, range, page, professionalId, statusFilter, search])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const byDay = useMemo(() => {
    const map: Record<string, Appointment[]> = {}
    for (const item of data?.items || []) {
      const key = toLocalDateKey(item.start_at, timezone)
      map[key] = map[key] || []
      map[key].push(item)
    }
    return map
  }, [data, timezone])

  const loadHistory = useCallback(
    async (appointmentId: number) => {
      setHistoryLoading(true)
      try {
        setHistory(await api<AppointmentHistory[]>(`/barber/appointments/${appointmentId}/history`, { tenantId }))
      } catch {
        setHistory([])
      } finally {
        setHistoryLoading(false)
      }
    },
    [tenantId],
  )

  const openDetail = (item: Appointment) => {
    setSelected(item)
    setReason('')
    setPayAmount('')
    setPayMethod('pix')
    setRescheduleDate(toLocalDateKey(item.start_at, timezone))
    setRescheduleTime(formatTime(item.start_at, timezone))
    setHistory([])
    void loadHistory(item.id)
  }

  const closeDetail = () => {
    setSelected(null)
    setHistory([])
  }

  const changeStatus = async (status: string) => {
    if (!selected) return
    setBusy(true)
    try {
      const updated = await api<Appointment>(`/barber/appointments/${selected.id}/status`, {
        method: 'PATCH',
        tenantId,
        body: {
          status,
          reason: status === 'cancelled' && reason.trim() ? reason.trim() : undefined,
          note: reason.trim() || undefined,
        },
      })
      toast.success(`Status atualizado para ${STATUS_LABELS[status] || status}`)
      setSelected(updated)
      setReason('')
      await Promise.all([loadList(), loadHistory(updated.id)])
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const submitPayment = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected) return
    const cents = parseMoneyToCents(payAmount)
    if (cents <= 0) {
      toast.error('Informe um valor válido para o pagamento')
      return
    }
    setBusy(true)
    try {
      await api('/barber/finance/payments', {
        method: 'POST',
        tenantId,
        body: { appointment_id: selected.id, amount_cents: cents, method: payMethod, status: 'paid' },
      })
      toast.success('Pagamento registrado com sucesso')
      const refreshed = await api<Appointment>(`/barber/appointments/${selected.id}`, { tenantId })
      setSelected(refreshed)
      setPayAmount('')
      await loadList()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const submitReschedule = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected) return
    if (!rescheduleDate || !rescheduleTime) {
      toast.error('Informe data e hora para reagendar')
      return
    }
    setBusy(true)
    try {
      const updated = await api<Appointment>(`/barber/appointments/${selected.id}`, {
        method: 'PATCH',
        tenantId,
        body: { start_at: zonedToUtcIso(rescheduleDate, rescheduleTime, timezone) },
      })
      toast.success('Agendamento reagendado')
      setSelected(updated)
      await Promise.all([loadList(), loadHistory(updated.id)])
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const openCreate = () => {
    setCustomerMode(customers.length > 0 ? 'existing' : 'new')
    setCustomerId('')
    setCustomerName('')
    setCustomerPhone('')
    setCustomerEmail('')
    setServiceId(services.find((s) => s.is_active)?.id ? String(services.find((s) => s.is_active)!.id) : '')
    setNewProfessionalId(role === 'barber' && ownProfessionalId ? String(ownProfessionalId) : '')
    setNewDate(view === 'list' ? todayKey(timezone) : anchor)
    setNewTime('09:00')
    setNewNotes('')
    setNewStatus('confirmed')
    setCreateError('')
    setCreateOpen(true)
  }

  const selectedService = services.find((s) => String(s.id) === serviceId)
  const visibleProfessionals = useMemo(
    () =>
      role === 'barber'
        ? professionals.filter((p) => (ownProfessionalId ? p.id === ownProfessionalId : false))
        : professionals,
    [professionals, role, ownProfessionalId],
  )
  const eligibleProfessionals = selectedService
    ? visibleProfessionals.filter((p) => p.is_active && selectedService.professional_ids.includes(p.id))
    : visibleProfessionals.filter((p) => p.is_active)

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault()
    setCreateError('')
    if (!serviceId || !newProfessionalId) {
      setCreateError('Selecione o serviço e o profissional')
      return
    }
    if (customerMode === 'existing' && !customerId) {
      setCreateError('Selecione o cliente')
      return
    }
    if (customerMode === 'new' && (!customerName.trim() || !customerPhone.trim())) {
      setCreateError('Informe nome e telefone do cliente')
      return
    }
    setCreating(true)
    try {
      const body: Record<string, unknown> = {
        service_id: Number(serviceId),
        professional_id: Number(newProfessionalId),
        start_at: zonedToUtcIso(newDate, newTime, timezone),
        notes: newNotes.trim() || undefined,
        status: newStatus,
      }
      if (customerMode === 'existing') {
        body.customer_id = Number(customerId)
      } else {
        body.customer_name = customerName.trim()
        body.customer_phone = customerPhone.trim()
        if (customerEmail.trim()) body.customer_email = customerEmail.trim()
      }
      await api('/barber/appointments', { method: 'POST', tenantId, body })
      toast.success('Agendamento criado com sucesso')
      setCreateOpen(false)
      await loadList()
      try {
        const custs = await api<Paged<Customer>>('/barber/customers?page_size=100', { tenantId })
        setCustomers(custs.items)
      } catch {
        // lista de clientes apenas auxilia o formulário
      }
    } catch (err) {
      setCreateError(errorMessage(err))
    } finally {
      setCreating(false)
    }
  }

  const headerTitle =
    view === 'day'
      ? formatLongDateKey(anchor)
      : view === 'week' && range
        ? `${dayLabel(range.from)} – ${dayLabel(range.to)}`
        : view === 'month'
          ? new Date(`${anchor.slice(0, 7)}-01T12:00:00Z`).toLocaleDateString('pt-BR', {
              timeZone: 'UTC',
              month: 'long',
              year: 'numeric',
            })
          : 'Todos os agendamentos'

  const monthCells = useMemo(() => {
    if (view !== 'month' || !range) return { blanks: 0, days: [] as string[] }
    const [year, month] = range.from.split('-').map(Number)
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const blanks = weekdayOfKey(range.from)
    const days = Array.from({ length: lastDay }, (_, i) => `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)
    return { blanks, days }
  }, [view, range])

  const items = data?.items || []

  return (
    <div>
      <PageHeader
        title="Agenda"
        subtitle="Gerencie atendimentos por dia, semana, mês ou em lista."
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} /> Novo agendamento
          </button>
        }
      />

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div className="row row-wrap between" style={{ gap: 12 }}>
          <div className="row row-wrap">
            <div className="segmented" role="tablist" aria-label="Visualização da agenda">
              {VIEWS.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  className={view === option.key ? 'active' : ''}
                  onClick={() => setView(option.key)}
                >
                  {option.label}
                </button>
              ))}
            </div>
            {view !== 'list' ? (
              <div className="row">
                <button type="button" className="btn btn-outline btn-icon" onClick={() => setAnchor(shiftAnchor(view, anchor, -1))} aria-label="Período anterior">
                  <ChevronLeft size={17} />
                </button>
                <button type="button" className="btn btn-outline" onClick={() => setAnchor(todayKey(timezone))}>
                  Hoje
                </button>
                <button type="button" className="btn btn-outline btn-icon" onClick={() => setAnchor(shiftAnchor(view, anchor, 1))} aria-label="Próximo período">
                  <ChevronRight size={17} />
                </button>
              </div>
            ) : null}
          </div>
          <div className="row row-wrap">
            <div className="input-group" style={{ minWidth: 190 }}>
              <Search size={16} style={{ color: 'var(--text-soft)' }} />
              <input
                className="input"
                placeholder="Buscar cliente ou referência"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                aria-label="Buscar agendamentos"
                style={{ minHeight: 38 }}
              />
            </div>
            <select
              className="select"
              style={{ minHeight: 38, width: 'auto' }}
              value={professionalId}
              onChange={(e) => setProfessionalId(e.target.value)}
              aria-label="Filtrar por profissional"
            >
              <option value="">Todos profissionais</option>
              {visibleProfessionals.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              className="select"
              style={{ minHeight: 38, width: 'auto' }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filtrar por status"
            >
              {STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>
                  {status ? STATUS_LABELS[status] : 'Todos status'}
                </option>
              ))}
            </select>
          </div>
        </div>
        {view !== 'list' ? (
          <div className="row between" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid #f0ece4' }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: 16, textTransform: 'capitalize' }}>{headerTitle}</strong>
            <span className="small muted">{data?.total ?? 0} agendamento(s)</span>
          </div>
        ) : null}
      </div>

      {error ? <ErrorBanner message={error} onRetry={loadList} /> : null}

      {loading && !data ? (
        <LoadingBlock />
      ) : (
        <>
          {view === 'day' ? (
            <div className="stack">
              {items.length === 0 ? (
                <div className="card">
                  <EmptyState
                    icon={<CalendarDays size={22} />}
                    title="Nenhum agendamento neste dia"
                    text="Escolha outra data, ajuste os filtros ou crie um agendamento manualmente."
                    action={
                      <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                        <Plus size={14} /> Novo agendamento
                      </button>
                    }
                  />
                </div>
              ) : (
                <div className="agenda-grid">
                  {items.map((item) => (
                    <ApptChip key={item.id} item={item} timezone={timezone} onClick={openDetail} />
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {view === 'week' && range ? (
            <div className="week-grid">
              {Array.from({ length: 7 }, (_, i) => addDaysKey(range.from, i)).map((key) => {
                const dayItems = byDay[key] || []
                return (
                  <div className="day-col" key={key}>
                    <div className="day-col-head">
                      <strong style={{ textTransform: 'capitalize' }}>{dayLabel(key)}</strong>
                      <span>{dayItems.length} atend.</span>
                    </div>
                    <div className="day-col-body">
                      {dayItems.length === 0 ? <span className="small muted" style={{ padding: '6px 4px' }}>Livre</span> : null}
                      {dayItems.map((item) => (
                        <ApptChip key={item.id} item={item} timezone={timezone} onClick={openDetail} />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : null}

          {view === 'month' ? (
            <div className="month-wrap">
              <div className="month-weekdays">
                {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </div>
              <div className="month-grid">
                {Array.from({ length: monthCells.blanks }, (_, i) => (
                  <div key={`blank-${i}`} className="month-cell blank" />
                ))}
                {monthCells.days.map((key) => {
                  const dayItems = byDay[key] || []
                  const isToday = key === todayKey(timezone)
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`month-cell ${isToday ? 'today' : ''}`}
                      onClick={() => {
                        setAnchor(key)
                        setView('day')
                      }}
                      aria-label={`Abrir dia ${key}`}
                    >
                      <div className="row between">
                        <span className="month-day">{Number(key.slice(8))}</span>
                        {dayItems.length > 0 ? <Badge tone="gold">{dayItems.length}</Badge> : null}
                      </div>
                      <div className="month-items">
                        {dayItems.slice(0, 2).map((item) => (
                          <div key={item.id} className={`month-chip status-${item.status}`}>
                            <span className="mono">{formatTime(item.start_at, timezone)}</span> {item.customer.name}
                          </div>
                        ))}
                        {dayItems.length > 2 ? <span className="small muted">+{dayItems.length - 2} mais</span> : null}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : null}

          {view === 'list' ? (
            <div className="card card-pad">
              {items.length === 0 ? (
                <EmptyState icon={<Search size={22} />} title="Nenhum agendamento encontrado" text="Ajuste a busca ou os filtros para encontrar atendimentos." />
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Data / hora</th>
                          <th>Cliente</th>
                          <th>Serviço</th>
                          <th>Profissional</th>
                          <th>Origem</th>
                          <th>Valor</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => (
                          <tr key={item.id} style={{ cursor: 'pointer' }} onClick={() => openDetail(item)}>
                            <td className="nowrap">
                              <div>{formatDate(item.start_at, timezone)}</div>
                              <div className="mono muted">{formatTime(item.start_at, timezone)}</div>
                            </td>
                            <td>
                              <div style={{ fontWeight: 600 }}>{item.customer.name}</div>
                              <div className="small muted">{item.customer.phone}</div>
                              <div className="small muted mono">{item.reference}</div>
                            </td>
                            <td>{item.service.name}</td>
                            <td>{item.professional.name}</td>
                            <td>
                              <Badge tone={item.source === 'public' ? 'info' : 'neutral'}>{item.source === 'public' ? 'Público' : 'Painel'}</Badge>
                            </td>
                            <td className="nowrap">{formatCents(item.price_cents)}</td>
                            <td>
                              <StatusBadge status={item.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pagination
                    page={data?.page || 1}
                    pageSize={data?.page_size || 20}
                    total={data?.total || 0}
                    onChange={setPage}
                  />
                </>
              )}
            </div>
          ) : null}
        </>
      )}

      {/* Detalhe do agendamento */}
      <Modal open={Boolean(selected)} title={`Agendamento ${selected?.reference || ''}`} onClose={closeDetail} large>
        {selected ? (
          <div className="stack" style={{ gap: 18 }}>
            <div className="row between row-wrap">
              <div className="row">
                <StatusBadge status={selected.status} />
                <Badge tone={selected.source === 'public' ? 'info' : 'neutral'}>
                  {selected.source === 'public' ? 'Agendado pelo cliente' : 'Criado no painel'}
                </Badge>
              </div>
              <span className="small muted">Criado em {formatDateTime(selected.created_at, timezone)}</span>
            </div>

            <dl className="kv">
              <dt>Cliente</dt>
              <dd>
                {selected.customer.name} · {selected.customer.phone}
                {selected.customer.email ? ` · ${selected.customer.email}` : ''}
              </dd>
              <dt>Serviço</dt>
              <dd>
                {selected.service.name} ({selected.service.duration_minutes} min) · {formatCents(selected.price_cents)}
              </dd>
              <dt>Profissional</dt>
              <dd>{selected.professional.name}</dd>
              <dt>Data e hora</dt>
              <dd>
                {formatDate(selected.start_at, timezone)} · {formatTime(selected.start_at, timezone)} às {formatTime(selected.end_at, timezone)}
              </dd>
              <dt>Pago</dt>
              <dd>
                {formatCents(selected.paid_cents)} de {formatCents(selected.price_cents)}
              </dd>
              {selected.notes ? (
                <>
                  <dt>Observações</dt>
                  <dd>{selected.notes}</dd>
                </>
              ) : null}
              {selected.cancellation_reason ? (
                <>
                  <dt>Motivo do cancelamento</dt>
                  <dd>{selected.cancellation_reason}</dd>
                </>
              ) : null}
            </dl>

            {STATUS_ACTIONS[selected.status]?.length ? (
              <div className="card card-pad" style={{ background: '#fbfaf7' }}>
                <div className="card-title" style={{ marginBottom: 10 }}>
                  Atualizar status
                </div>
                <div className="field" style={{ marginBottom: 10 }}>
                  <label htmlFor="status-note">Observação / motivo (opcional)</label>
                  <input
                    id="status-note"
                    className="input"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ex.: cliente pediu para cancelar por imprevisto"
                  />
                </div>
                <div className="row row-wrap">
                  {STATUS_ACTIONS[selected.status].map((action) => (
                    <button
                      key={action.next}
                      type="button"
                      className={`btn btn-sm ${action.next === 'cancelled' || action.next === 'no_show' ? 'btn-danger' : 'btn-primary'}`}
                      disabled={busy}
                      onClick={() => changeStatus(action.next)}
                    >
                      {busy ? <Spinner /> : null}
                      {action.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {canManageFinance && selected.status === 'completed' && selected.paid_cents < selected.price_cents ? (
              <form className="card card-pad" style={{ background: '#fbfaf7' }} onSubmit={submitPayment}>
                <div className="card-title" style={{ marginBottom: 4 }}>
                  <CreditCard size={16} style={{ display: 'inline', marginRight: 6 }} />
                  Registrar pagamento
                </div>
                <p className="small muted" style={{ marginBottom: 12 }}>
                  Valor restante: {formatCents(selected.price_cents - selected.paid_cents)}
                </p>
                <div className="row row-wrap" style={{ alignItems: 'flex-end' }}>
                  <Field label="Valor (R$)">
                    <input
                      className="input"
                      inputMode="decimal"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      placeholder={centsToInput(selected.price_cents - selected.paid_cents)}
                      style={{ width: 140 }}
                    />
                  </Field>
                  <Field label="Forma">
                    <select className="select" value={payMethod} onChange={(e) => setPayMethod(e.target.value)} style={{ width: 140 }}>
                      <option value="pix">Pix</option>
                      <option value="cash">Dinheiro</option>
                      <option value="credit">Crédito</option>
                      <option value="debit">Débito</option>
                      <option value="other">Outro</option>
                    </select>
                  </Field>
                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? <Spinner /> : null} Registrar
                  </button>
                </div>
              </form>
            ) : null}

            {!['completed', 'cancelled', 'no_show'].includes(selected.status) ? (
              <form className="card card-pad" style={{ background: '#fbfaf7' }} onSubmit={submitReschedule}>
                <div className="card-title" style={{ marginBottom: 12 }}>
                  <Clock size={16} style={{ display: 'inline', marginRight: 6 }} />
                  Reagendar
                </div>
                <div className="row row-wrap" style={{ alignItems: 'flex-end' }}>
                  <Field label="Nova data">
                    <input type="date" className="input" value={rescheduleDate} onChange={(e) => setRescheduleDate(e.target.value)} required />
                  </Field>
                  <Field label="Novo horário">
                    <input type="time" className="input" value={rescheduleTime} onChange={(e) => setRescheduleTime(e.target.value)} required />
                  </Field>
                  <button type="submit" className="btn btn-outline" disabled={busy}>
                    {busy ? <Spinner /> : null} Reagendar
                  </button>
                </div>
                <span className="hint" style={{ display: 'block', marginTop: 8 }}>
                  A disponibilidade do profissional e o horário de funcionamento são validados pelo servidor.
                </span>
              </form>
            ) : null}

            <div>
              <div className="card-title" style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}>
                <History size={16} /> Histórico do agendamento
              </div>
              {historyLoading ? (
                <div className="row">
                  <Spinner /> <span className="small muted">Carregando histórico...</span>
                </div>
              ) : history.length === 0 ? (
                <p className="small muted">Nenhuma alteração de status registrada.</p>
              ) : (
                <div className="timeline">
                  {history.map((entry) => (
                    <div className="timeline-item" key={entry.id}>
                      <span className="timeline-dot" />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>
                          {entry.from_status ? `${STATUS_LABELS[entry.from_status] || entry.from_status} → ` : ''}
                          {STATUS_LABELS[entry.to_status] || entry.to_status}
                        </div>
                        <div className="small muted">
                          {formatDateTime(entry.created_at, timezone)}
                          {entry.changed_by_name ? ` · ${entry.changed_by_name}` : ' · Cliente'}
                        </div>
                        {entry.note ? (
                          <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 3 }}>
                            <StickyNote size={13} /> {entry.note}
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Novo agendamento */}
      <Modal open={createOpen} title="Novo agendamento" onClose={() => setCreateOpen(false)} large>
        <form onSubmit={submitCreate} className="stack" style={{ gap: 16 }}>
          {createError ? <div className="alert alert-error" role="alert">{createError}</div> : null}
          <div className="row row-wrap">
            <div className="segmented">
              <button type="button" className={customerMode === 'existing' ? 'active' : ''} onClick={() => setCustomerMode('existing')}>
                Cliente existente
              </button>
              <button type="button" className={customerMode === 'new' ? 'active' : ''} onClick={() => setCustomerMode('new')}>
                Novo cliente
              </button>
            </div>
          </div>

          {customerMode === 'existing' ? (
            <Field label="Cliente">
              <select className="select" value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                <option value="">Selecione um cliente</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.phone}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <div className="form-grid">
              <Field label="Nome do cliente">
                <input className="input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required placeholder="Nome completo" />
              </Field>
              <Field label="Telefone">
                <input className="input" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} required placeholder="(11) 99999-9999" />
              </Field>
              <Field label="E-mail (opcional)" className="span-2">
                <input type="email" className="input" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder="cliente@email.com" />
              </Field>
            </div>
          )}

          <div className="form-grid">
            <Field label="Serviço">
              <select
                className="select"
                value={serviceId}
                onChange={(e) => {
                  setServiceId(e.target.value)
                  setNewProfessionalId(role === 'barber' && ownProfessionalId ? String(ownProfessionalId) : '')
                }}
                required
              >
                <option value="">Selecione o serviço</option>
                {services
                  .filter((s) => s.is_active)
                  .map((service) => (
                    <option key={service.id} value={service.id}>
                      {service.name} · {formatCents(service.price_cents)} · {service.duration_minutes} min
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Profissional">
              <select className="select" value={newProfessionalId} onChange={(e) => setNewProfessionalId(e.target.value)} required>
                <option value="">Selecione o profissional</option>
                {eligibleProfessionals.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Data">
              <input type="date" className="input" value={newDate} onChange={(e) => setNewDate(e.target.value)} required />
            </Field>
            <Field label="Horário de início">
              <input type="time" className="input" value={newTime} onChange={(e) => setNewTime(e.target.value)} required />
            </Field>
            <Field label="Status inicial">
              <select className="select" value={newStatus} onChange={(e) => setNewStatus(e.target.value as 'confirmed' | 'pending')}>
                <option value="confirmed">Confirmado</option>
                <option value="pending">Aguardando confirmação</option>
              </select>
            </Field>
            <Field label="Observações (opcional)">
              <input className="input" value={newNotes} onChange={(e) => setNewNotes(e.target.value)} placeholder="Preferências do cliente" />
            </Field>
          </div>
          {selectedService && eligibleProfessionals.length === 0 ? (
            <div className="alert alert-warning">Nenhum profissional ativo realiza este serviço. Vincule o serviço a um profissional em Serviços.</div>
          ) : null}
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? <Spinner /> : <CalendarDays size={15} />} Agendar
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
