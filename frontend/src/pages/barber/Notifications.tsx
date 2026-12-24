import { useCallback, useEffect, useState } from 'react'
import { BellRing, Mail, MessageCircle, RefreshCw, Send, Smartphone, Zap } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { NotificationItem, Paged, ProviderStatus } from '../../lib/types'
import { formatDateTime, NOTIFICATION_LABELS, NOTIFICATION_TYPE_LABELS } from '../../lib/format'
import { useTenant } from '../../lib/tenant'
import {
  Badge,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  Pagination,
  Spinner,
} from '../../components/ui'
import { NotificationBadge } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

export function BarberNotifications() {
  const { tenantId } = useTenant()
  const toast = useToast()
  const [status, setStatus] = useState<ProviderStatus | null>(null)
  const [data, setData] = useState<Paged<NotificationItem> | null>(null)
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'process' | 'reminders' | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '20' })
      if (filter) params.set('status', filter)
      const [provider, list] = await Promise.all([
        api<ProviderStatus>('/barber/notifications/status', { tenantId }),
        api<Paged<NotificationItem>>(`/barber/notifications?${params.toString()}`, { tenantId }),
      ])
      setStatus(provider)
      setData(list)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, page, filter])

  useEffect(() => {
    void load()
  }, [load])

  const processQueue = async () => {
    setBusy('process')
    try {
      const result = await api<{ processed: number; sent: number; failed: number; pending: number }>('/barber/notifications/process', {
        method: 'POST',
        tenantId,
      })
      toast.success(`Fila processada: ${result.processed} item(ns), ${result.sent} enviado(s), ${result.failed} falha(s).`)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const generateReminders = async () => {
    setBusy('reminders')
    try {
      const result = await api<{ enqueued: number }>('/barber/notifications/reminders', { method: 'POST', tenantId })
      toast.success(`${result.enqueued} lembrete(s) enfileirado(s) para atendimentos das próximas 24h.`)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const pendingCount = (status?.pending_count || 0) + (status?.not_configured_count || 0)

  return (
    <div>
      <PageHeader
        title="Notificações"
        subtitle="Fila de avisos para clientes e equipe por WhatsApp e e-mail."
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={generateReminders} disabled={busy !== null}>
              {busy === 'reminders' ? <Spinner /> : <BellRing size={16} />} Gerar lembretes
            </button>
            <button type="button" className="btn btn-primary" onClick={processQueue} disabled={busy !== null}>
              {busy === 'process' ? <Spinner /> : <Zap size={16} />} Processar fila
            </button>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !status ? (
        <LoadingBlock />
      ) : status ? (
        <div className="stack" style={{ gap: 18 }}>
          <div className="grid grid-4">
            <div className="stat-card">
              <div className="stat-top">
                <span className="stat-label">WhatsApp</span>
                <span className="stat-icon">
                  <Smartphone size={18} />
                </span>
              </div>
              <span className="stat-value" style={{ fontSize: 20 }}>
                {status.whatsapp_configured ? 'Configurado' : 'Não configurado'}
              </span>
              <span className="stat-sub">{status.whatsapp_configured ? 'WhatsApp Cloud API ativa' : 'Defina WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID'}</span>
            </div>
            <div className="stat-card">
              <div className="stat-top">
                <span className="stat-label">E-mail</span>
                <span className="stat-icon">
                  <Mail size={18} />
                </span>
              </div>
              <span className="stat-value" style={{ fontSize: 20 }}>
                {status.email_configured ? 'Configurado' : 'Não configurado'}
              </span>
              <span className="stat-sub">{status.email_configured ? 'SMTP ativo' : 'Defina SMTP_HOST, SMTP_USER e SMTP_PASSWORD'}</span>
            </div>
            <div className="stat-card dark">
              <div className="stat-top">
                <span className="stat-label">Fila</span>
                <span className="stat-icon">
                  <Send size={18} />
                </span>
              </div>
              <span className="stat-value">{pendingCount}</span>
              <span className="stat-sub">
                {status.pending_count} pendente(s) · {status.not_configured_count} sem provedor
              </span>
            </div>
            <div className="stat-card gold">
              <div className="stat-top">
                <span className="stat-label">Entregues</span>
                <span className="stat-icon">
                  <MessageCircle size={18} />
                </span>
              </div>
              <span className="stat-value">{status.sent_count}</span>
              <span className="stat-sub">
                {status.failed_count} falha(s) · modo {status.mode === 'configured' ? 'provedores ativos' : 'somente registro'}
              </span>
            </div>
          </div>

          {status.mode !== 'configured' ? (
            <div className="alert alert-warning" role="status">
              <strong>Nenhum provedor de envio está configurado.</strong> As notificações são registradas com o status{' '}
              <em>Não configurado</em> e nada é disparado externamente. Para ativar, configure as credenciais reais de WhatsApp Cloud API e/ou SMTP
              no ambiente do backend e reinicie o serviço. O sistema nunca simula envios.
            </div>
          ) : null}

          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">Fila de notificações</div>
                <div className="small muted">Registro real de cada evento gerado pelo sistema</div>
              </div>
              <select className="select" style={{ width: 'auto', minHeight: 36 }} value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1) }} aria-label="Filtrar notificações por status">
                <option value="">Todos os status</option>
                {Object.entries(NOTIFICATION_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            {!data || data.items.length === 0 ? (
              <EmptyState icon={<BellRing size={22} />} title="Nenhuma notificação registrada" text="Crie agendamentos ou gere lembretes para popular a fila." />
            ) : (
              <>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Criada em</th>
                        <th>Evento</th>
                        <th>Canal</th>
                        <th>Destinatário</th>
                        <th>Status</th>
                        <th>Tentativas</th>
                        <th>Detalhes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((item) => (
                        <tr key={item.id}>
                          <td className="nowrap">{formatDateTime(item.created_at)}</td>
                          <td>
                            <div style={{ fontWeight: 600 }}>{NOTIFICATION_TYPE_LABELS[item.type] || item.type}</div>
                            {item.subject ? <div className="small muted">{item.subject}</div> : null}
                          </td>
                          <td>
                            <Badge tone={item.channel === 'whatsapp' ? 'success' : 'info'}>{item.channel === 'whatsapp' ? 'WhatsApp' : 'E-mail'}</Badge>
                          </td>
                          <td className="nowrap">{item.recipient}</td>
                          <td>
                            <NotificationBadge status={item.status} />
                          </td>
                          <td>{item.attempts}</td>
                          <td style={{ maxWidth: 300 }}>
                            {item.last_error ? (
                              <span className="small" style={{ color: 'var(--danger)' }}>
                                {item.last_error}
                              </span>
                            ) : item.status === 'not_configured' ? (
                              <span className="small muted">Provedor não configurado no ambiente</span>
                            ) : item.sent_at ? (
                              <span className="small muted">Enviado em {formatDateTime(item.sent_at)}</span>
                            ) : (
                              <span className="small muted">Aguardando processamento</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
              </>
            )}
          </div>

          <button type="button" className="btn btn-outline" onClick={load} disabled={loading} style={{ alignSelf: 'flex-start' }}>
            {loading ? <Spinner /> : <RefreshCw size={15} />} Atualizar fila
          </button>
        </div>
      ) : null}
    </div>
  )
}
