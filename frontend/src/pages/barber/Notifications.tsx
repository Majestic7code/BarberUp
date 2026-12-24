import { useCallback, useEffect, useState } from 'react'
import { Bell, BellRing, Check, CheckCheck, Inbox, Mail, RefreshCw, Send, Zap } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { NotificationItem, NotificationPage, ProviderStatus } from '../../lib/types'
import { formatDateTime, NOTIFICATION_TYPE_LABELS } from '../../lib/format'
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

function notifyChanged() {
  window.dispatchEvent(new CustomEvent('barbaflow:notifications-changed'))
}

function ChannelBadge({ channel }: { channel: string }) {
  if (channel === 'in_app') {
    return (
      <Badge tone="gold">
        <Bell size={11} style={{ display: 'inline', marginRight: 4 }} /> Central in-app
      </Badge>
    )
  }
  return (
    <Badge tone="info">
      <Mail size={11} style={{ display: 'inline', marginRight: 4 }} /> E-mail
    </Badge>
  )
}

function InboxPanel({ tenantId }: { tenantId: number }) {
  const toast = useToast()
  const [data, setData] = useState<NotificationPage | null>(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [markingAll, setMarkingAll] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ inbox: 'true', page: String(page), page_size: '15' })
      setData(await api<NotificationPage>(`/barber/notifications?${params.toString()}`, { tenantId }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, page])

  useEffect(() => {
    void load()
  }, [load])

  const markRead = async (item: NotificationItem) => {
    if (item.read_at) return
    setBusyId(item.id)
    try {
      await api(`/barber/notifications/${item.id}/read`, { method: 'POST', tenantId })
      setData((current) =>
        current
          ? {
              ...current,
              unread: Math.max(0, current.unread - 1),
              items: current.items.map((row) =>
                row.id === item.id ? { ...row, read_at: new Date().toISOString() } : row,
              ),
            }
          : current,
      )
      notifyChanged()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusyId(null)
    }
  }

  const markAll = async () => {
    setMarkingAll(true)
    try {
      const result = await api<{ updated: number; unread: number }>('/barber/notifications/read-all', { method: 'POST', tenantId })
      toast.success(result.updated > 0 ? `${result.updated} notificação(ões) marcada(s) como lida(s)` : 'Nenhuma notificação pendente')
      await load()
      notifyChanged()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setMarkingAll(false)
    }
  }

  const unread = data?.unread ?? 0

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="row between row-wrap">
        <div>
          <div className="card-title row" style={{ gap: 7 }}>
            <Inbox size={17} /> Sua central de avisos
          </div>
          <div className="small muted">
            {unread > 0 ? `${unread} notificação(ões) não lida(s)` : 'Tudo em dia — nenhuma notificação não lida.'}
          </div>
        </div>
        <div className="row row-wrap">
          <button type="button" className="btn btn-outline btn-sm" onClick={load} disabled={loading}>
            {loading ? <Spinner /> : <RefreshCw size={14} />} Atualizar
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={markAll} disabled={markingAll || unread === 0}>
            {markingAll ? <Spinner /> : <CheckCheck size={14} />} Marcar todas como lidas
          </button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !data ? (
        <LoadingBlock label="Carregando notificações..." />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BellRing size={22} />}
            title="Nenhuma notificação ainda"
            text="Novos agendamentos, cancelamentos e alterações de horário aparecem aqui automaticamente, mesmo sem SMTP configurado."
          />
        </div>
      ) : (
        <>
          <div className="stack" style={{ gap: 12 }}>
            {data.items.map((item) => {
              const unreadItem = !item.read_at
              return (
                <article
                  key={item.id}
                  className={`card card-pad notification-item ${unreadItem ? 'unread' : ''}`}
                  data-testid={`barber-notification-${item.id}`}
                >
                  <div className="row between row-wrap" style={{ alignItems: 'flex-start', gap: 12 }}>
                    <div className="grow" style={{ minWidth: 240 }}>
                      <div className="row row-wrap" style={{ gap: 8, marginBottom: 6 }}>
                        {unreadItem ? <span className="badge badge-gold">Nova</span> : null}
                        <span className="badge badge-info">{NOTIFICATION_TYPE_LABELS[item.type] || item.type}</span>
                        <span className="small muted">{formatDateTime(item.created_at)}</span>
                      </div>
                      <h3 style={{ fontSize: 16, marginBottom: 4 }}>{item.subject || NOTIFICATION_TYPE_LABELS[item.type] || 'Notificação'}</h3>
                      <p className="small" style={{ whiteSpace: 'pre-line', lineHeight: 1.6 }}>
                        {item.body}
                      </p>
                    </div>
                    {unreadItem ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-outline"
                        onClick={() => markRead(item)}
                        disabled={busyId === item.id}
                      >
                        {busyId === item.id ? <Spinner /> : <Check size={14} />} Marcar como lida
                      </button>
                    ) : (
                      <span className="small muted row" style={{ gap: 5 }}>
                        <CheckCheck size={14} /> Lida em {formatDateTime(item.read_at)}
                      </span>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
          <div className="card card-pad">
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
          </div>
        </>
      )}
    </div>
  )
}

function OutboxPanel({ tenantId }: { tenantId: number }) {
  const [status, setStatus] = useState<ProviderStatus | null>(null)
  const [data, setData] = useState<NotificationPage | null>(null)
  const [filter, setFilter] = useState('')
  const [channelFilter, setChannelFilter] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '20' })
      if (filter) params.set('status', filter)
      if (channelFilter) params.set('channel', channelFilter)
      const [provider, list] = await Promise.all([
        api<ProviderStatus>('/barber/notifications/status', { tenantId }),
        api<NotificationPage>(`/barber/notifications?${params.toString()}`, { tenantId }),
      ])
      setStatus(provider)
      setData(list)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, page, filter, channelFilter])

  useEffect(() => {
    void load()
  }, [load])

  const pendingCount = (status?.pending_count || 0) + (status?.not_configured_count || 0)

  if (loading && !status) {
    return <LoadingBlock label="Carregando notificações..." />
  }

  return (
    <div className="stack" style={{ gap: 18 }}>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {status ? (
        <>
          <div className="grid grid-4">
            <div className="stat-card">
              <div className="stat-top">
                <span className="stat-label">E-mail (SMTP)</span>
                <span className="stat-icon">
                  <Mail size={18} />
                </span>
              </div>
              <span className="stat-value" style={{ fontSize: 20 }}>
                {status.email_configured ? 'Configurado' : 'Não configurado'}
              </span>
              <span className="stat-sub">
                {status.email_configured ? 'Envios reais via SMTP' : 'Defina SMTP_HOST, SMTP_FROM e SMTP_USER/SMTP_PASSWORD'}
              </span>
            </div>
            <div className="stat-card gold">
              <div className="stat-top">
                <span className="stat-label">Entregues</span>
                <span className="stat-icon">
                  <Bell size={18} />
                </span>
              </div>
              <span className="stat-value">{status.sent_count + status.in_app_count}</span>
              <span className="stat-sub">
                {status.sent_count} e-mail(s) enviado(s) · {status.in_app_count} in-app entregue(s)
              </span>
            </div>
            <div className="stat-card dark">
              <div className="stat-top">
                <span className="stat-label">Fila de e-mails</span>
                <span className="stat-icon">
                  <Send size={18} />
                </span>
              </div>
              <span className="stat-value">{pendingCount}</span>
              <span className="stat-sub">
                {status.pending_count} pendente(s) · {status.not_configured_count} sem SMTP
              </span>
            </div>
            <div className="stat-card">
              <div className="stat-top">
                <span className="stat-label">Falhas de envio</span>
                <span className="stat-icon">
                  <RefreshCw size={18} />
                </span>
              </div>
              <span className="stat-value">{status.failed_count}</span>
              <span className="stat-sub">Itens que permanecem pendentes com erro registrado</span>
            </div>
          </div>

          {!status.email_configured ? (
            <div className="alert alert-warning" role="status">
              <strong>SMTP não configurado neste ambiente.</strong> As notificações internas (central in-app) continuam funcionando
              normalmente. E-mails ficam registrados como <em>Não configurado</em> e nada é enviado ou simulado. Para ativar os e-mails
              transacionais, configure SMTP_HOST, SMTP_PORT, SMTP_FROM e SMTP_USER/SMTP_PASSWORD no ambiente do backend e reinicie o serviço.
            </div>
          ) : null}
        </>
      ) : null}

      <div className="card card-pad">
        <div className="card-head">
          <div>
            <div className="card-title">Histórico de notificações</div>
            <div className="small muted">Registro real de cada aviso in-app e e-mail gerado pela barbearia</div>
          </div>
          <div className="row row-wrap">
            <select
              className="select"
              style={{ width: 'auto', minHeight: 36 }}
              value={channelFilter}
              onChange={(e) => {
                setChannelFilter(e.target.value)
                setPage(1)
              }}
              aria-label="Filtrar notificações por canal"
            >
              <option value="">Todos os canais</option>
              <option value="in_app">Central in-app</option>
              <option value="email">E-mail</option>
            </select>
            <select
              className="select"
              style={{ width: 'auto', minHeight: 36 }}
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value)
                setPage(1)
              }}
              aria-label="Filtrar notificações por status"
            >
              <option value="">Todos os status</option>
              <option value="pending">Na fila</option>
              <option value="not_configured">Não configurado</option>
              <option value="delivered">Entregue (in-app)</option>
              <option value="sent">Enviado (e-mail)</option>
              <option value="failed">Falhou</option>
            </select>
          </div>
        </div>
        {!data || data.items.length === 0 ? (
          <EmptyState
            icon={<BellRing size={22} />}
            title="Nenhuma notificação registrada"
            text="Crie agendamentos ou gere lembretes para acompanhar aqui os avisos in-app e os e-mails."
          />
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
                        <ChannelBadge channel={item.channel} />
                      </td>
                      <td className="nowrap">{item.channel === 'in_app' ? item.recipient || 'Central interna' : item.recipient}</td>
                      <td>
                        <NotificationBadge status={item.status} />
                      </td>
                      <td style={{ maxWidth: 320 }}>
                        {item.last_error ? (
                          <span className="small" style={{ color: 'var(--danger)' }}>
                            {item.last_error}
                          </span>
                        ) : item.channel === 'in_app' ? (
                          <span className="small muted">
                            {item.read_at ? `Lida em ${formatDateTime(item.read_at)}` : 'Aguardando leitura'}
                          </span>
                        ) : item.status === 'not_configured' ? (
                          <span className="small muted">SMTP não configurado no ambiente</span>
                        ) : item.status === 'sent' && item.sent_at ? (
                          <span className="small muted">Enviado em {formatDateTime(item.sent_at)}</span>
                        ) : item.status === 'pending' ? (
                          <span className="small muted">
                            {item.attempts > 0 ? `${item.attempts} tentativa(s) — aguardando novo processamento` : 'Aguardando processamento'}
                          </span>
                        ) : (
                          <span className="small muted">—</span>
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
    </div>
  )
}

export function BarberNotifications() {
  const { tenantId, role } = useTenant()
  const toast = useToast()
  const canManage = role === 'owner' || role === 'manager'
  const [tab, setTab] = useState<'inbox' | 'outbox'>('inbox')
  const [busy, setBusy] = useState<'process' | 'reminders' | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const processQueue = async () => {
    setBusy('process')
    try {
      const result = await api<{ processed: number; sent: number; failed: number; pending: number }>('/barber/notifications/process', {
        method: 'POST',
        tenantId,
      })
      toast.success(`Fila processada: ${result.processed} item(ns), ${result.sent} enviado(s), ${result.failed} falha(s).`)
      setReloadKey((value) => value + 1)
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
      setReloadKey((value) => value + 1)
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div>
      <PageHeader
        title="Notificações"
        subtitle={
          canManage
            ? 'Central in-app da equipe e acompanhamento dos e-mails transacionais enviados por SMTP.'
            : 'Sua central de notificações in-app com alertas de novos agendamentos e alterações.'
        }
        actions={
          canManage && tab === 'outbox' ? (
            <>
              <button type="button" className="btn btn-outline" onClick={generateReminders} disabled={busy !== null}>
                {busy === 'reminders' ? <Spinner /> : <BellRing size={16} />} Gerar lembretes
              </button>
              <button type="button" className="btn btn-primary" onClick={processQueue} disabled={busy !== null}>
                {busy === 'process' ? <Spinner /> : <Zap size={16} />} Processar fila
              </button>
            </>
          ) : null
        }
      />

      {canManage ? (
        <div className="segmented" style={{ marginBottom: 18, width: 'fit-content' }} role="tablist" aria-label="Seções de notificações">
          <button type="button" role="tab" aria-selected={tab === 'inbox'} className={tab === 'inbox' ? 'active' : ''} onClick={() => setTab('inbox')}>
            <Bell size={15} /> Minha central
          </button>
          <button type="button" role="tab" aria-selected={tab === 'outbox'} className={tab === 'outbox' ? 'active' : ''} onClick={() => setTab('outbox')}>
            <Send size={15} /> Envios e fila
          </button>
        </div>
      ) : null}

      {tab === 'inbox' || !canManage ? <InboxPanel key={`inbox-${tenantId}`} tenantId={tenantId} /> : <OutboxPanel key={`outbox-${tenantId}-${reloadKey}`} tenantId={tenantId} />}
    </div>
  )
}
