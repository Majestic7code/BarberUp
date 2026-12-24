import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowRight,
  Building2,
  CalendarCheck2,
  CircleDollarSign,
  CreditCard,
  Users,
} from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { AuditLog, Paged, PlatformStats, Subscription } from '../../lib/types'
import { AUDIT_ACTION_LABELS, formatCents, formatDateTime, relativeTime } from '../../lib/format'
import { ErrorBanner, LoadingBlock, PageHeader, StatCard } from '../../components/ui'
import { SubscriptionBadge } from '../../components/StatusBadge'

export function PlatformOverview() {
  const [stats, setStats] = useState<PlatformStats | null>(null)
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([])
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [statsData, subs, audit] = await Promise.all([
        api<PlatformStats>('/platform/stats'),
        api<Subscription[]>('/platform/subscriptions'),
        api<Paged<AuditLog>>('/platform/audit-logs?page_size=8'),
      ])
      setStats(statsData)
      setSubscriptions(subs)
      setLogs(audit.items)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const atRisk = subscriptions.filter((s) => s.status === 'past_due' || s.status === 'suspended')

  return (
    <div>
      <PageHeader
        title="Visão geral da plataforma"
        subtitle="Indicadores consolidados de todas as barbearias, assinaturas e receita recorrente."
        actions={
          <>
            <Link to="/plataforma/barbearias" className="btn btn-outline">
              <Building2 size={16} /> Barbearias
            </Link>
            <Link to="/plataforma/assinaturas" className="btn btn-primary">
              <CreditCard size={16} /> Assinaturas
            </Link>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {loading && !stats ? (
        <LoadingBlock />
      ) : stats ? (
        <div className="stack" style={{ gap: 20 }}>
          <div className="grid grid-4">
            <StatCard
              label="MRR"
              value={formatCents(stats.mrr_cents)}
              sub="Receita recorrente mensal das assinaturas ativas"
              tone="gold"
              icon={<CircleDollarSign size={18} />}
            />
            <StatCard
              label="Receita recebida"
              value={formatCents(stats.revenue_received_cents)}
              sub="Pagamentos de assinatura confirmados"
              tone="dark"
              icon={<CreditCard size={18} />}
            />
            <StatCard
              label="Barbearias"
              value={stats.tenants_total}
              sub={`${stats.tenants_active} ativa(s) · ${stats.tenants_suspended} suspensa(s)`}
              icon={<Building2 size={18} />}
            />
            <StatCard
              label="Usuários"
              value={stats.users_total}
              sub={`${stats.customers_total} clientes finais nas barbearias`}
              icon={<Users size={18} />}
            />
          </div>

          <div className="grid grid-4">
            <StatCard label="Assinaturas ativas" value={stats.subscriptions_active} icon={<Activity size={18} />} />
            <StatCard label="Em período de teste" value={stats.subscriptions_trialing} icon={<Users size={18} />} />
            <StatCard label="Inadimplentes" value={stats.subscriptions_past_due} icon={<Activity size={18} />} />
            <StatCard label="Agendamentos totais" value={stats.appointments_total} icon={<CalendarCheck2 size={18} />} />
          </div>

          <div className="grid grid-split">
            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">Assinaturas que pedem atenção</div>
                  <div className="small muted">Inadimplentes ou suspensas</div>
                </div>
                <Link to="/plataforma/assinaturas" className="btn btn-sm btn-ghost">
                  Ver todas <ArrowRight size={14} />
                </Link>
              </div>
              {atRisk.length === 0 ? (
                <p className="small muted">Nenhuma assinatura inadimplente ou suspensa. Tudo em ordem.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Barbearia</th>
                        <th>Plano</th>
                        <th>Status</th>
                        <th>Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {atRisk.map((sub) => (
                        <tr key={sub.id}>
                          <td>{sub.tenant_name}</td>
                          <td>{sub.plan_name}</td>
                          <td>
                            <SubscriptionBadge status={sub.status} />
                          </td>
                          <td className="nowrap">{formatCents(sub.price_cents)}/{sub.billing_interval === 'yearly' ? 'ano' : 'mês'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">Atividade recente</div>
                  <div className="small muted">Últimas ações administrativas auditadas</div>
                </div>
                <Link to="/plataforma/auditoria" className="btn btn-sm btn-ghost">
                  Auditoria <ArrowRight size={14} />
                </Link>
              </div>
              {logs.length === 0 ? (
                <p className="small muted">Nenhuma ação registrada ainda.</p>
              ) : (
                <div className="timeline">
                  {logs.map((log) => (
                    <div className="timeline-item" key={log.id}>
                      <span className="timeline-dot" />
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{AUDIT_ACTION_LABELS[log.action] || log.action}</div>
                        <div className="small muted">
                          {log.actor_email || 'Sistema'} · {relativeTime(log.created_at)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="card card-pad">
            <div className="card-head">
              <div className="card-title">Distribuição de assinaturas</div>
              <span className="small muted">{subscriptions.length} barbearia(s)</span>
            </div>
            <div className="grid grid-4">
              {(['trialing', 'active', 'past_due', 'cancelled'] as const).map((status) => {
                const count = subscriptions.filter((s) => s.status === status).length
                const percent = subscriptions.length ? Math.round((count / subscriptions.length) * 100) : 0
                return (
                  <div key={status}>
                    <div className="row between small" style={{ marginBottom: 5 }}>
                      <SubscriptionBadge status={status} />
                      <strong>{count}</strong>
                    </div>
                    <div className="bar-track">
                      <div className="bar-fill" style={{ width: `${Math.max(3, percent)}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
            <div className="small muted" style={{ marginTop: 14 }}>
              Último acesso administrativo registrado: {logs[0] ? formatDateTime(logs[0].created_at) : '—'}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
