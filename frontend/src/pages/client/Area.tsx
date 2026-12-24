import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bell,
  CalendarClock,
  CalendarDays,
  CalendarX2,
  Clock,
  MapPin,
  RefreshCw,
  Scissors,
  Store,
  UserRound,
} from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { AvailabilityResponse, AvailabilitySlot, ClientAppointment, ClientMe, PublicTenant } from '../../lib/types'
import { formatCents, formatDate, formatLongDateKey, formatTime, initials, todayKey, toLocalDateKey } from '../../lib/format'
import { useAuth } from '../../context/AuthContext'
import { useToast } from '../../context/ToastContext'
import { ErrorBanner, Field, LoadingBlock, Modal, Spinner } from '../../components/ui'
import { StatusBadge } from '../../components/StatusBadge'

function AppointmentMeta({ item }: { item: ClientAppointment }) {
  return (
    <div>
      <div className="row row-wrap" style={{ gap: 8, marginBottom: 10 }}>
        <StatusBadge status={item.status} />
        <span className="mono small muted" style={{ fontWeight: 700, letterSpacing: '0.06em' }}>
          {item.reference}
        </span>
        <span className="small muted">· {item.tenant_name}</span>
      </div>
      <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
        <div className="avatar" style={{ width: 44, height: 44 }}>
          <CalendarClock size={19} />
        </div>
        <div>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{item.service_name}</div>
          <div className="small muted">
            {item.professional_name} · {item.service_duration_minutes} min · {formatCents(item.price_cents)}
          </div>
        </div>
      </div>
      <dl className="kv" style={{ marginTop: 14 }}>
        <dt>Data</dt>
        <dd style={{ textTransform: 'capitalize' }}>{formatLongDateKey(toLocalDateKey(item.start_at, item.timezone))}</dd>
        <dt>Horário</dt>
        <dd>
          {formatTime(item.start_at, item.timezone)} – {formatTime(item.end_at, item.timezone)} ({item.timezone})
        </dd>
        <dt>Cliente</dt>
        <dd>{item.customer_name} · {item.customer_phone}</dd>
        {item.notes ? (
          <>
            <dt>Observações</dt>
            <dd>{item.notes}</dd>
          </>
        ) : null}
        {item.cancellation_reason ? (
          <>
            <dt>Cancelamento</dt>
            <dd>{item.cancellation_reason}</dd>
          </>
        ) : null}
      </dl>
    </div>
  )
}

function RescheduleModal({
  appointment,
  onClose,
  onDone,
}: {
  appointment: ClientAppointment | null
  onClose: () => void
  onDone: (updated: ClientAppointment) => void
}) {
  const [tenant, setTenant] = useState<PublicTenant | null>(null)
  const [date, setDate] = useState('')
  const [slots, setSlots] = useState<AvailabilitySlot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState('')
  const [selected, setSelected] = useState<AvailabilitySlot | null>(null)
  const [reload, setReload] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setTenant(null)
    setSlots([])
    setSelected(null)
    setError('')
    setSlotsError('')
    if (!appointment) return
    setDate(toLocalDateKey(appointment.start_at, appointment.timezone))
    let cancelled = false
    api<PublicTenant>(`/public/tenants/${encodeURIComponent(appointment.tenant_slug)}`, { auth: false })
      .then((data) => {
        if (!cancelled) setTenant(data)
      })
      .catch(() => {
        if (!cancelled) setTenant(null)
      })
    return () => {
      cancelled = true
    }
  }, [appointment])

  useEffect(() => {
    if (!appointment || !date) return
    let cancelled = false
    setSlotsLoading(true)
    setSlotsError('')
    setSlots([])
    setSelected(null)
    const params = new URLSearchParams({
      service_id: String(appointment.service_id),
      professional_id: String(appointment.professional_id),
      date,
    })
    api<AvailabilityResponse>(`/public/tenants/${encodeURIComponent(appointment.tenant_slug)}/availability?${params.toString()}`, { auth: false })
      .then((res) => {
        if (!cancelled) setSlots(res.slots)
      })
      .catch((err) => {
        if (!cancelled) setSlotsError(errorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [appointment, date, reload])

  const submit = async () => {
    if (!appointment || !selected) return
    setSubmitting(true)
    setError('')
    try {
      const updated = await api<ClientAppointment>(`/client/appointments/${appointment.id}/reschedule`, {
        method: 'POST',
        body: { start_at: selected.start_at },
      })
      onDone(updated)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  if (!appointment) return null
  const timezone = tenant?.timezone || appointment.timezone
  const minDate = todayKey(timezone)
  const maxAdvance = tenant?.booking_rules.booking_max_advance_days ?? 60
  const [year, month, day] = minDate.split('-').map(Number)
  const maxDate = new Date(Date.UTC(year, month - 1, day + maxAdvance)).toISOString().slice(0, 10)

  return (
    <Modal open title="Reagendar agendamento" onClose={() => !submitting && onClose()}>
      <div className="stack" style={{ gap: 14 }}>
        <div className="card card-pad" style={{ background: '#fbfaf7' }}>
          <div style={{ fontWeight: 600 }}>{appointment.service_name}</div>
          <div className="small muted">
            {appointment.professional_name} · {appointment.tenant_name}
          </div>
          <div className="small" style={{ marginTop: 6 }}>
            Horário atual: {formatDate(appointment.start_at, timezone)} às {formatTime(appointment.start_at, timezone)} · {appointment.reference}
          </div>
        </div>
        {error ? <div className="alert alert-error" role="alert">{error}</div> : null}
        <Field label="Nova data" hint={`Entre ${formatDate(`${minDate}T12:00:00Z`, 'UTC')} e ${formatDate(`${maxDate}T12:00:00Z`, 'UTC')} · fuso ${timezone}`}>
          <input
            type="date"
            className="input"
            aria-label="Nova data"
            min={minDate}
            max={maxDate}
            value={date}
            onChange={(e) => setDate(e.target.value)}
            style={{ maxWidth: 220 }}
          />
        </Field>
        {slotsLoading ? (
          <div className="row small muted"><Spinner /> Buscando horários livres...</div>
        ) : slotsError ? (
          <ErrorBanner message={slotsError} onRetry={() => setReload((v) => v + 1)} />
        ) : slots.length === 0 ? (
          <div className="alert alert-warning">Nenhum horário livre nesta data para este profissional. Escolha outro dia.</div>
        ) : (
          <div className="slot-grid" role="radiogroup" aria-label="Novos horários disponíveis">
            {slots.map((slot) => (
              <button
                key={slot.start_at}
                type="button"
                role="radio"
                aria-checked={selected?.start_at === slot.start_at}
                className={`slot-btn ${selected?.start_at === slot.start_at ? 'selected' : ''}`}
                onClick={() => setSelected(slot)}
              >
                {slot.label || formatTime(slot.start_at, timezone)}
              </button>
            ))}
          </div>
        )}
        <p className="hint">
          O reagendamento está sujeito às regras da barbearia (antecedência mínima de {appointment.cancellation_min_hours}h para alterações).
          Ao confirmar, você receberá um aviso com o novo horário.
        </p>
        <div className="modal-foot">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={submitting}>
            Manter horário
          </button>
          <button type="button" className="btn btn-primary" onClick={submit} disabled={submitting || !selected}>
            {submitting ? <Spinner /> : <RefreshCw size={15} />} Confirmar novo horário
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function ClientArea() {
  const { user, refreshMe } = useAuth()
  const toast = useToast()
  const [me, setMe] = useState<ClientMe | null>(null)
  const [appointments, setAppointments] = useState<ClientAppointment[]>([])
  const [unread, setUnread] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [meData, list, counter] = await Promise.all([
        api<ClientMe>('/client/me'),
        api<ClientAppointment[]>('/client/appointments'),
        api<{ unread: number }>('/client/notifications/unread-count'),
      ])
      setMe(meData)
      setAppointments(list)
      setUnread(counter.unread || 0)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    void refreshMe().catch(() => undefined)
  }, [load, refreshMe])

  const [cancelTarget, setCancelTarget] = useState<ClientAppointment | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelError, setCancelError] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [rescheduleTarget, setRescheduleTarget] = useState<ClientAppointment | null>(null)

  const applyUpdated = (updated: ClientAppointment) => {
    setAppointments((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    window.dispatchEvent(new CustomEvent('barbaflow:notifications-changed'))
  }

  const confirmCancel = async () => {
    if (!cancelTarget) return
    setCancelling(true)
    setCancelError('')
    try {
      const updated = await api<ClientAppointment>(`/client/appointments/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason.trim() || undefined },
      })
      applyUpdated(updated)
      setCancelTarget(null)
      toast.success('Agendamento cancelado com sucesso')
    } catch (err) {
      setCancelError(errorMessage(err))
    } finally {
      setCancelling(false)
    }
  }

  const now = Date.now()
  const upcoming = appointments
    .filter((a) => new Date(a.end_at).getTime() >= now && (a.status === 'pending' || a.status === 'confirmed'))
    .sort((a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime())
  const history = appointments
    .filter((a) => !upcoming.some((u) => u.id === a.id))
    .sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime())

  const renderCard = (item: ClientAppointment) => {
    const active = item.status === 'pending' || item.status === 'confirmed'
    return (
      <div className="card card-pad" key={item.id} data-testid={`client-appointment-${item.reference}`}>
        <AppointmentMeta item={item} />
        {active && !item.can_cancel && !item.can_reschedule ? (
          <div className="alert alert-info" style={{ marginTop: 14 }}>
            Alterações e cancelamentos online não estão disponíveis para este agendamento (prazo mínimo de {item.cancellation_min_hours}h de
            antecedência ou opção desabilitada pela barbearia). Entre em contato diretamente com a barbearia.
          </div>
        ) : null}
        {item.status === 'cancelled' ? (
          <div className="alert alert-warning" style={{ marginTop: 14 }}>
            Este agendamento foi cancelado. Você pode fazer um novo agendamento quando quiser.
          </div>
        ) : null}
        <div className="row row-wrap" style={{ marginTop: 16 }}>
          {item.can_reschedule ? (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setRescheduleTarget(item)}>
              <RefreshCw size={14} /> Reagendar
            </button>
          ) : null}
          {item.can_cancel ? (
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => {
                setCancelTarget(item)
                setCancelReason('')
                setCancelError('')
              }}
            >
              <CalendarX2 size={14} /> Cancelar agendamento
            </button>
          ) : null}
          <Link to={`/cliente/agendar?barbearia=${encodeURIComponent(item.tenant_slug)}`} className="btn btn-ghost btn-sm">
            <Scissors size={14} /> Agendar outro horário
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="row between row-wrap" style={{ marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 28 }}>Olá, {user?.name?.split(' ')[0] || 'cliente'}</h1>
          <p className="muted small" style={{ marginTop: 4 }}>
            Acompanhe seus agendamentos, encontre barbearias e veja seus avisos.
          </p>
        </div>
        <div className="row row-wrap">
          <Link to="/cliente/notificacoes" className="btn btn-outline">
            <Bell size={16} /> Notificações {unread > 0 ? <span className="badge badge-gold">{unread}</span> : null}
          </Link>
          <Link to="/cliente/agendar" className="btn btn-primary">
            <Scissors size={16} /> Novo agendamento
          </Link>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {loading && !me ? (
        <LoadingBlock label="Carregando sua conta..." />
      ) : (
        <div className="stack" style={{ gap: 24 }}>
          <section>
            <div className="row between row-wrap" style={{ marginBottom: 12 }}>
              <h2 style={{ fontSize: 19 }}>Próximos agendamentos</h2>
              <span className="small muted">{upcoming.length} agendamento(s) futuro(s)</span>
            </div>
            {upcoming.length === 0 ? (
              <div className="card card-pad">
                <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                  <div className="empty-icon"><CalendarDays size={20} /></div>
                  <div className="grow">
                    <strong>Você ainda não tem horários futuros</strong>
                    <p className="small muted" style={{ marginTop: 4 }}>
                      Encontre uma barbearia e agende seu próximo atendimento. Se você já tinha agendado por código, consulte em{' '}
                      <Link to="/meus-agendamentos" className="link">Meus agendamentos</Link>.
                    </p>
                  </div>
                  <Link to="/cliente/agendar" className="btn btn-primary btn-sm">
                    Agendar atendimento
                  </Link>
                </div>
              </div>
            ) : (
              <div className="stack" style={{ gap: 14 }}>{upcoming.map(renderCard)}</div>
            )}
          </section>

          <section>
            <div className="row between row-wrap" style={{ marginBottom: 12 }}>
              <h2 style={{ fontSize: 19 }}>Histórico</h2>
              <span className="small muted">{history.length} registro(s)</span>
            </div>
            {history.length === 0 ? (
              <p className="small muted">Seus atendimentos concluídos, cancelados ou passados aparecerão aqui.</p>
            ) : (
              <div className="stack" style={{ gap: 14 }}>{history.map(renderCard)}</div>
            )}
          </section>

          <section>
            <div className="row between row-wrap" style={{ marginBottom: 12 }}>
              <h2 style={{ fontSize: 19 }}>Barbearias vinculadas à sua conta</h2>
              <span className="small muted">O vínculo é criado ao agendar</span>
            </div>
            {!me || me.shops.length === 0 ? (
              <div className="card card-pad">
                <p className="small muted">
                  Nenhuma barbearia vinculada ainda. Ao fazer seu primeiro agendamento, a barbearia aparece aqui para agilizar os próximos.
                </p>
              </div>
            ) : (
              <div className="grid grid-3">
                {me.shops.map((shop) => (
                  <div className="card card-pad" key={shop.tenant_id}>
                    <div className="row" style={{ gap: 10, marginBottom: 10 }}>
                      {shop.logo_url ? (
                        <img src={shop.logo_url} alt="" className="avatar" style={{ objectFit: 'cover' }} />
                      ) : (
                        <div className="avatar">{initials(shop.name)}</div>
                      )}
                      <div className="grow">
                        <strong>{shop.name}</strong>
                        <div className="small muted row" style={{ gap: 4 }}>
                          <MapPin size={12} /> {[shop.city, shop.state].filter(Boolean).join(' · ') || shop.slug}
                        </div>
                      </div>
                    </div>
                    <Link to={`/cliente/agendar?barbearia=${encodeURIComponent(shop.slug)}`} className="btn btn-outline btn-sm">
                      <Scissors size={14} /> Agendar nesta barbearia
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card card-pad">
            <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
              <div className="empty-icon"><Store size={20} /></div>
              <div className="grow">
                <strong>Procurando uma barbearia nova?</strong>
                <p className="small muted" style={{ marginTop: 4 }}>
                  Busque pelo nome e veja serviços, profissionais e horários disponíveis.
                </p>
              </div>
              <Link to="/cliente/agendar" className="btn btn-primary btn-sm">
                Buscar barbearias
              </Link>
            </div>
          </section>
        </div>
      )}

      <Modal open={Boolean(cancelTarget)} title="Cancelar agendamento" onClose={() => !cancelling && setCancelTarget(null)}>
        {cancelTarget ? (
          <div className="stack" style={{ gap: 14 }}>
            <div className="card card-pad" style={{ background: '#fbfaf7' }}>
              <div style={{ fontWeight: 600 }}>{cancelTarget.service_name}</div>
              <div className="small muted">{cancelTarget.professional_name} · {cancelTarget.tenant_name}</div>
              <div className="small" style={{ marginTop: 6 }}>
                {formatDate(cancelTarget.start_at, cancelTarget.timezone)} às {formatTime(cancelTarget.start_at, cancelTarget.timezone)} ·{' '}
                {cancelTarget.reference}
              </div>
            </div>
            {cancelError ? <div className="alert alert-error" role="alert">{cancelError}</div> : null}
            <div className="alert alert-warning">
              O horário será liberado para outros clientes e esta ação não pode ser desfeita. Você poderá fazer um novo agendamento depois.
            </div>
            <Field label="Motivo do cancelamento (opcional)">
              <textarea
                className="textarea"
                aria-label="Motivo do cancelamento"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Ex.: imprevisto, mudança de horário"
                maxLength={200}
              />
            </Field>
            <div className="modal-foot">
              <button type="button" className="btn btn-outline" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                Manter agendamento
              </button>
              <button type="button" className="btn btn-danger" onClick={confirmCancel} disabled={cancelling}>
                {cancelling ? <Spinner /> : <CalendarX2 size={15} />} Confirmar cancelamento
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <RescheduleModal
        appointment={rescheduleTarget}
        onClose={() => setRescheduleTarget(null)}
        onDone={(updated) => {
          applyUpdated(updated)
          setRescheduleTarget(null)
          toast.success('Agendamento reagendado com sucesso')
        }}
      />
      <div className="row small muted" style={{ marginTop: 18, gap: 6 }}>
        <UserRound size={14} /> Conta: {user?.email} · <Clock size={13} /> Horários no fuso da barbearia
      </div>
    </div>
  )
}
