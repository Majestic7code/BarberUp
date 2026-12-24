import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  DollarSign,
  ExternalLink,
  Plus,
  Users,
  Wallet,
} from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Appointment, Dashboard } from '../../lib/types'
import { formatCents, formatTime } from '../../lib/format'
import { useTenant } from '../../lib/tenant'
import { ErrorBanner, LoadingBlock, PageHeader, StatCard } from '../../components/ui'
import { StatusBadge } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

const PERIODS: { key: 'today' | 'week' | 'month'; label: string }[] = [
  { key: 'today', label: 'Hoje' },
  { key: 'week', label: 'Semana' },
  { key: 'month', label: 'Mês' },
]

function AppointmentRow({ item, onQuickConfirm }: { item: Appointment; onQuickConfirm?: (item: Appointment) => void }) {
  return (
    <div className="row" style={{ padding: '11px 0', borderBottom: '1px solid #f0ece4', flexWrap: 'wrap' }}>
      <span className="mono" style={{ fontWeight: 700, minWidth: 54 }}>
        {formatTime(item.start_at)}
      </span>
      <div className="grow" style={{ minWidth: 160 }}>
        <div style={{ fontWeight: 600 }}>{item.customer.name}</div>
        <div className="small muted">
          {item.service.name} · {item.professional.name}
        </div>
      </div>
      <span className="small gold-text nowrap">{formatCents(item.price_cents)}</span>
      <StatusBadge status={item.status} />
      {item.status === 'pending' && onQuickConfirm ? (
        <button type="button" className="btn btn-sm btn-primary" onClick={() => onQuickConfirm(item)}>
          <CheckCircle2 size={14} /> Confirmar
        </button>
      ) : (
        <Link to="/app/agenda" className="btn btn-sm btn-ghost btn-icon" aria-label={`Abrir agendamento de ${item.customer.name}`}>
          <ArrowRight size={16} />
        </Link>
      )}
    </div>
  )
}

export function BarberDashboard() {
  const { tenantId, tenant } = useTenant()
  const toast = useToast()
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('month')
  const [data, setData] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await api<Dashboard>(`/barber/dashboard?period=${period}`, { tenantId }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [period, tenantId])

  useEffect(() => {
    void load()
  }, [load])

  const confirm = async (item: Appointment) => {
    try {
      await api(`/barber/appointments/${item.id}/status`, {
        method: 'PATCH',
        tenantId,
        body: { status: 'confirmed' },
      })
      toast.success(`Agendamento de ${item.customer.name} confirmado`)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const periodData = data?.period
  const today = data?.today

  return (
    <div>
      <PageHeader
        title={`Olá, ${tenant.name}`}
        subtitle="Visão geral do seu dia e do seu negócio em tempo real."
        actions={
          <>
            <Link to="/app/agenda" className="btn btn-outline">
              <CalendarDays size={16} /> Ver agenda
            </Link>
            <Link to={`/b/${tenant.slug}`} target="_blank" rel="noreferrer" className="btn btn-primary">
              <ExternalLink size={16} /> Página pública
            </Link>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {loading && !data ? (
        <LoadingBlock />
      ) : data ? (
        <div className="stack" style={{ gap: 20 }}>
          <div className="grid grid-4">
            <StatCard
              label="Hoje · atendimentos"
              value={today?.total ?? 0}
              sub={`${today?.pending ?? 0} aguardando · ${today?.confirmed ?? 0} confirmados`}
              icon={<CalendarDays size={18} />}
            />
            <StatCard
              label="Previsto hoje"
              value={formatCents(today?.expected_revenue_cents ?? 0)}
              sub={`Recebido: ${formatCents(today?.received_cents ?? 0)}`}
              icon={<DollarSign size={18} />}
              tone="dark"
            />
            <StatCard
              label="Faturamento do mês"
              value={formatCents(data.month_revenue_cents)}
              sub="Pagamentos efetivamente recebidos"
              icon={<Wallet size={18} />}
              tone="gold"
            />
            <StatCard
              label="Concluídos hoje"
              value={today?.completed ?? 0}
              sub={`${today?.cancelled ?? 0} cancelados · ${today?.no_show ?? 0} faltas`}
              icon={<CheckCircle2 size={18} />}
            />
          </div>

          <div className="grid grid-split">
            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">Agenda de hoje</div>
                  <div className="small muted">Atendimentos do dia na sua barbearia</div>
                </div>
                <Link to="/app/agenda" className="btn btn-sm btn-outline">
                  Abrir agenda <ArrowRight size={14} />
                </Link>
              </div>
              {data.today_appointments.length === 0 ? (
                <div className="empty">
                  <div className="empty-icon">
                    <CalendarClock size={22} />
                  </div>
                  <strong>Nenhum atendimento hoje</strong>
                  <p className="muted small">Aproveite para divulgar sua página pública de agendamento.</p>
                  <Link to="/app/agenda" className="btn btn-sm btn-primary" style={{ marginTop: 8 }}>
                    <Plus size={14} /> Agendar cliente
                  </Link>
                </div>
              ) : (
                <div>
                  {data.today_appointments.map((item) => (
                    <AppointmentRow key={item.id} item={item} onQuickConfirm={confirm} />
                  ))}
                </div>
              )}
            </div>

            <div className="stack" style={{ gap: 16 }}>
              {data.next_appointment ? (
                <div className="card card-pad" style={{ background: 'linear-gradient(150deg, #191919, #101010)', color: 'var(--cream)', borderColor: '#262626' }}>
                  <div className="row between" style={{ marginBottom: 12 }}>
                    <span className="stat-label" style={{ color: 'var(--muted)' }}>
                      Próximo atendimento
                    </span>
                    <Clock size={18} style={{ color: 'var(--gold-light)' }} />
                  </div>
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 800, color: 'var(--gold-light)' }}>
                    {formatTime(data.next_appointment.start_at)}
                  </div>
                  <div style={{ fontWeight: 600, marginTop: 4 }}>{data.next_appointment.customer.name}</div>
                  <div className="small" style={{ color: 'var(--muted)' }}>
                    {data.next_appointment.service.name} · {data.next_appointment.professional.name}
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <StatusBadge status={data.next_appointment.status} />
                  </div>
                </div>
              ) : (
                <div className="card card-pad">
                  <div className="card-title" style={{ marginBottom: 8 }}>
                    Próximo atendimento
                  </div>
                  <p className="muted small">Nenhum atendimento futuro pendente ou confirmado no momento.</p>
                </div>
              )}

              <div className="card card-pad">
                <div className="card-head">
                  <div className="card-title">Desempenho do período</div>
                  <div className="segmented">
                    {PERIODS.map((option) => (
                      <button
                        key={option.key}
                        type="button"
                        className={period === option.key ? 'active' : ''}
                        onClick={() => setPeriod(option.key)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                {periodData ? (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="row between small">
                      <span className="muted">Período</span>
                      <span className="nowrap">
                        {periodData.date_from.split('-').reverse().join('/')} – {periodData.date_to.split('-').reverse().join('/')}
                      </span>
                    </div>
                    <div className="row between small">
                      <span className="muted">Atendimentos</span>
                      <strong>{periodData.total_appointments}</strong>
                    </div>
                    <div className="row between small">
                      <span className="muted">Concluídos</span>
                      <strong>{periodData.completed}</strong>
                    </div>
                    <div className="row between small">
                      <span className="muted">Cancelamentos</span>
                      <strong>
                        {periodData.cancelled} ({Math.round((periodData.cancellation_rate || 0) * 100)}%)
                      </strong>
                    </div>
                    <div className="row between small">
                      <span className="muted">No-show</span>
                      <strong>{periodData.no_show}</strong>
                    </div>
                    <div className="divider" />
                    <div className="row between small">
                      <span className="muted">Receita prevista</span>
                      <strong>{formatCents(periodData.expected_revenue_cents)}</strong>
                    </div>
                    <div className="row between small">
                      <span className="muted">Recebido</span>
                      <strong style={{ color: 'var(--success)' }}>{formatCents(periodData.received_cents)}</strong>
                    </div>
                    <div className="row between small">
                      <span className="muted">Clientes atendidos</span>
                      <strong>{periodData.unique_customers_served}</strong>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">Próximos agendamentos</div>
                <div className="small muted">Os 6 próximos atendimentos da barbearia</div>
              </div>
              <Link to="/app/agenda" className="btn btn-sm btn-ghost">
                Ver todos <ArrowRight size={14} />
              </Link>
            </div>
            {data.upcoming.length === 0 ? (
              <div className="empty">
                <div className="empty-icon">
                  <Users size={22} />
                </div>
                <strong>Sem agendamentos futuros</strong>
                <p className="muted small">Compartilhe o link da página pública para receber novos agendamentos.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Horário</th>
                      <th>Cliente</th>
                      <th>Serviço</th>
                      <th>Profissional</th>
                      <th>Valor</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.upcoming.slice(0, 6).map((item) => (
                      <tr key={item.id}>
                        <td className="nowrap">{new Date(item.start_at).toLocaleDateString('pt-BR')}</td>
                        <td className="mono nowrap">{formatTime(item.start_at)}</td>
                        <td>{item.customer.name}</td>
                        <td>{item.service.name}</td>
                        <td>{item.professional.name}</td>
                        <td className="nowrap">{formatCents(item.price_cents)}</td>
                        <td>
                          <StatusBadge status={item.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
