import { useCallback, useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { AuditLog, Paged, Tenant } from '../../lib/types'
import { AUDIT_ACTION_LABELS, formatDateTime } from '../../lib/format'
import { EmptyState, ErrorBanner, LoadingBlock, PageHeader, Pagination } from '../../components/ui'

const GROUP_LABELS: Record<string, string> = {
  auth: 'Autenticação',
  tenant: 'Barbearias',
  platform_settings: 'Configurações da plataforma',
  user: 'Usuários',
  client: 'Área do cliente',
  notifications: 'Notificações',
  service: 'Serviços',
  professional: 'Profissionais',
  customer: 'Clientes',
  appointment: 'Agendamentos',
  payment: 'Pagamentos',
  expense: 'Despesas',
  business_hours: 'Horários',
  schedule_block: 'Bloqueios',
  barbershop: 'Barbearia',
}

const ACTION_GROUPS = Array.from(new Set(Object.keys(AUDIT_ACTION_LABELS).map((key) => key.split('.')[0])))

export function PlatformAudit() {
  const [data, setData] = useState<Paged<AuditLog> | null>(null)
  const [tenants, setTenants] = useState<Tenant[]>([])
  const [tenantFilter, setTenantFilter] = useState('')
  const [actionInput, setActionInput] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setActionFilter(actionInput.trim())
      setPage(1)
    }, 400)
    return () => window.clearTimeout(timer)
  }, [actionInput])

  useEffect(() => {
    setPage(1)
  }, [tenantFilter])

  useEffect(() => {
    api<Paged<Tenant>>('/platform/tenants?page_size=100')
      .then((res) => setTenants(res.items))
      .catch(() => setTenants([]))
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '30' })
      if (tenantFilter) params.set('tenant_id', tenantFilter)
      if (actionFilter) params.set('action', actionFilter)
      setData(await api<Paged<AuditLog>>(`/platform/audit-logs?${params.toString()}`))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [page, tenantFilter, actionFilter])

  useEffect(() => {
    void load()
  }, [load])

  const tenantName = (id: number | null) => {
    if (!id) return 'Plataforma'
    return tenants.find((t) => t.id === id)?.name || `#${id}`
  }

  return (
    <div>
      <PageHeader
        title="Auditoria da plataforma"
        subtitle="Trilha completa de ações administrativas, autenticações e operações sensíveis."
      />

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div className="row row-wrap">
          <select
            className="select"
            style={{ width: 'auto' }}
            value={tenantFilter}
            onChange={(e) => setTenantFilter(e.target.value)}
            aria-label="Filtrar por barbearia"
          >
            <option value="">Todas as barbearias / plataforma</option>
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>
                {tenant.name}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={ACTION_GROUPS.includes(actionInput) ? actionInput : ''}
            onChange={(e) => setActionInput(e.target.value)}
            aria-label="Filtrar por grupo de ação"
          >
            <option value="">Todos os grupos de ação</option>
            {ACTION_GROUPS.map((group) => (
              <option key={group} value={group}>
                {GROUP_LABELS[group] || group}
              </option>
            ))}
          </select>
          <div className="input-group" style={{ maxWidth: 280 }}>
            <History size={16} style={{ color: 'var(--text-soft)' }} />
            <input
              className="input"
              placeholder="Prefixo da ação (ex.: appointment)"
              value={actionInput}
              onChange={(e) => setActionInput(e.target.value)}
              aria-label="Prefixo da ação"
            />
          </div>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !data ? (
        <LoadingBlock />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<History size={22} />}
            title="Nenhum registro encontrado"
            text="Ajuste os filtros ou aguarde novas ações administrativas."
          />
        </div>
      ) : (
        <div className="card card-pad">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Data / hora</th>
                  <th>Ator</th>
                  <th>Ação</th>
                  <th>Barbearia</th>
                  <th>Entidade</th>
                  <th>Detalhes</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((log) => (
                  <tr key={log.id}>
                    <td className="nowrap">{formatDateTime(log.created_at)}</td>
                    <td>{log.actor_email || 'Sistema'}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{AUDIT_ACTION_LABELS[log.action] || log.action}</div>
                      <div className="small muted mono">{log.action}</div>
                    </td>
                    <td>{tenantName(log.tenant_id)}</td>
                    <td className="nowrap">
                      {log.entity_type || '—'}
                      {log.entity_id ? ` #${log.entity_id}` : ''}
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      {Object.keys(log.meta || {}).length > 0 ? (
                        <code className="mono" style={{ fontSize: 11.5, overflowWrap: 'anywhere' }}>
                          {JSON.stringify(log.meta)}
                        </code>
                      ) : (
                        <span className="small muted">—</span>
                      )}
                    </td>
                    <td className="mono small">{log.ip_address || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
        </div>
      )}
    </div>
  )
}
