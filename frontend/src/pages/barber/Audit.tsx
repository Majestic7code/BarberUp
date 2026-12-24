import { useCallback, useEffect, useState } from 'react'
import { History } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { AuditLog, Paged } from '../../lib/types'
import { AUDIT_ACTION_LABELS, formatDateTime } from '../../lib/format'
import { useTenant } from '../../lib/tenant'
import { EmptyState, ErrorBanner, LoadingBlock, PageHeader, Pagination } from '../../components/ui'

export function BarberAudit() {
  const { tenantId } = useTenant()
  const [data, setData] = useState<Paged<AuditLog> | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await api<Paged<AuditLog>>(`/barber/audit-logs?page=${page}&page_size=30`, { tenantId }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, page])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div>
      <PageHeader title="Auditoria" subtitle="Registro das ações administrativas realizadas na sua barbearia." />
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {loading && !data ? (
        <LoadingBlock />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState icon={<History size={22} />} title="Nenhum registro de auditoria" text="As ações realizadas na barbearia aparecerão aqui." />
        </div>
      ) : (
        <div className="card card-pad">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Data / hora</th>
                  <th>Usuário</th>
                  <th>Ação</th>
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
