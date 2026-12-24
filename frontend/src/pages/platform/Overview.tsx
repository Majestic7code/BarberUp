import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Building2, CalendarCheck2, Power, UserRound, Users } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { AuditLog, Paged, PlatformStats } from '../../lib/types'
import { AUDIT_ACTION_LABELS, formatDateTime, relativeTime } from '../../lib/format'
import { ErrorBanner, LoadingBlock, PageHeader, StatCard } from '../../components/ui'

export function PlatformOverview() {
  const [stats, setStats] = useState<PlatformStats | null>(null)
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [statsData, audit] = await Promise.all([
        api<PlatformStats>('/platform/stats'),
        api<Paged<AuditLog>>('/platform/audit-logs?page_size=8'),
      ])
      setStats(statsData)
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

  const inactive = stats ? Math.max(0, stats.tenants_total - stats.tenants_active) : 0

  return (
    <div>
      <PageHeader
        title="Visão geral da plataforma"
        subtitle="Indicadores consolidados das barbearias cadastradas na plataforma."
        actions={
          <>
            <Link to="/plataforma/usuarios" className="btn btn-outline">
              <Users size={16} /> Usuários
            </Link>
            <Link to="/plataforma/barbearias" className="btn btn-primary">
              <Building2 size={16} /> Barbearias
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
              label="Barbearias"
              value={stats.tenants_total}
              sub={`${stats.tenants_active} ativa(s) · ${stats.tenants_suspended} suspensa(s)`}
              icon={<Building2 size={18} />}
            />
            <StatCard
              label="Usuários"
              value={stats.users_total}
              sub="Contas de equipe, clientes e administração"
              icon={<Users size={18} />}
            />
            <StatCard
              label="Clientes nas barbearias"
              value={stats.customers_total}
              sub="Registros de clientes por barbearia"
              icon={<UserRound size={18} />}
            />
            <StatCard
              label="Agendamentos"
              value={stats.appointments_total}
              sub="Total de agendamentos registrados"
              tone="gold"
              icon={<CalendarCheck2 size={18} />}
            />
          </div>

          <div className="grid grid-split">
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

            <div className="card card-pad">
              <div className="card-head">
                <div>
                  <div className="card-title">Situação das barbearias</div>
                  <span className="small muted">{stats.tenants_total} cadastrada(s)</span>
                </div>
                <span className="stat-icon">
                  <Power size={18} />
                </span>
              </div>
              <div className="grid grid-2">
                <div>
                  <div className="row between small" style={{ marginBottom: 5 }}>
                    <span>Ativas</span>
                    <strong>{stats.tenants_active}</strong>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${stats.tenants_total ? Math.max(3, Math.round((stats.tenants_active / stats.tenants_total) * 100)) : 0}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="row between small" style={{ marginBottom: 5 }}>
                    <span>Suspensas ou inativas</span>
                    <strong>{inactive}</strong>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{ width: `${stats.tenants_total ? Math.max(3, Math.round((inactive / stats.tenants_total) * 100)) : 0}%` }}
                    />
                  </div>
                </div>
              </div>
              <div className="small muted" style={{ marginTop: 14 }}>
                Último acesso administrativo registrado: {logs[0] ? formatDateTime(logs[0].created_at) : '—'}
              </div>
              <div className="alert alert-info" style={{ marginTop: 14 }}>
                A plataforma não processa cobranças nem pagamentos online. O controle financeiro de cada barbearia é feito dentro do próprio
                painel.
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
