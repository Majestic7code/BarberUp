import { useCallback, useEffect, useState } from 'react'
import { Bell, BellRing, Check, CheckCheck, RefreshCw } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { NotificationItem, NotificationPage } from '../../lib/types'
import { formatDateTime, NOTIFICATION_TYPE_LABELS } from '../../lib/format'
import { EmptyState, ErrorBanner, LoadingBlock, PageHeader, Pagination, Spinner } from '../../components/ui'
import { useToast } from '../../context/ToastContext'

function notifyChanged() {
  window.dispatchEvent(new CustomEvent('barbaflow:notifications-changed'))
}

export function ClientNotifications() {
  const toast = useToast()
  const [data, setData] = useState<NotificationPage | null>(null)
  const [page, setPage] = useState(1)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [markingAll, setMarkingAll] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '20' })
      if (unreadOnly) params.set('unread_only', 'true')
      const result = await api<NotificationPage>(`/client/notifications?${params.toString()}`)
      setData(result)
      notifyChanged()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [page, unreadOnly])

  useEffect(() => {
    void load()
  }, [load])

  const markRead = async (item: NotificationItem) => {
    if (item.read_at) return
    setBusyId(item.id)
    try {
      await api(`/client/notifications/${item.id}/read`, { method: 'POST' })
      setData((current) =>
        current
          ? {
              ...current,
              unread: Math.max(0, current.unread - 1),
              items: unreadOnly
                ? current.items.filter((row) => row.id !== item.id)
                : current.items.map((row) => (row.id === item.id ? { ...row, read_at: new Date().toISOString() } : row)),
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
      const result = await api<{ updated: number; unread: number }>('/client/notifications/read-all', { method: 'POST' })
      toast.success(result.updated > 0 ? `${result.updated} notificação(ões) marcada(s) como lida(s)` : 'Nenhuma notificação pendente')
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setMarkingAll(false)
    }
  }

  const unread = data?.unread ?? 0

  return (
    <div>
      <PageHeader
        title="Notificações"
        subtitle="Avisos de confirmação, cancelamento, alteração de horário e lembretes dos seus agendamentos."
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={load} disabled={loading}>
              {loading ? <Spinner /> : <RefreshCw size={16} />} Atualizar
            </button>
            <button type="button" className="btn btn-primary" onClick={markAll} disabled={markingAll || unread === 0}>
              {markingAll ? <Spinner /> : <CheckCheck size={16} />} Marcar todas como lidas
            </button>
          </>
        }
      />

      <div className="row between row-wrap" style={{ marginBottom: 16 }}>
        <div className="row row-wrap">
          <button
            type="button"
            className={`slot-btn ${unreadOnly ? '' : 'selected'}`}
            style={{ minWidth: 'auto', padding: '8px 14px' }}
            onClick={() => {
              setUnreadOnly(false)
              setPage(1)
            }}
          >
            Todas
          </button>
          <button
            type="button"
            className={`slot-btn ${unreadOnly ? 'selected' : ''}`}
            style={{ minWidth: 'auto', padding: '8px 14px' }}
            onClick={() => {
              setUnreadOnly(true)
              setPage(1)
            }}
          >
            Não lidas {unread > 0 ? `(${unread})` : ''}
          </button>
        </div>
        <span className="row small muted" style={{ gap: 6 }}>
          <Bell size={14} /> {unread} não lida(s) · {data?.total ?? 0} no total
        </span>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !data ? (
        <LoadingBlock label="Carregando notificações..." />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<BellRing size={22} />}
            title={unreadOnly ? 'Nenhuma notificação não lida' : 'Nenhuma notificação ainda'}
            text="Você receberá avisos aqui quando agendar, confirmar, cancelar ou alterar um atendimento, além de lembretes dos próximos horários."
          />
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {data.items.map((item) => {
            const unreadItem = !item.read_at
            return (
              <article
                key={item.id}
                className={`card card-pad notification-item ${unreadItem ? 'unread' : ''}`}
                data-testid={`client-notification-${item.id}`}
              >
                <div className="row between row-wrap" style={{ alignItems: 'flex-start', gap: 12 }}>
                  <div className="grow" style={{ minWidth: 240 }}>
                    <div className="row row-wrap" style={{ gap: 8, marginBottom: 6 }}>
                      {unreadItem ? <span className="badge badge-gold">Nova</span> : null}
                      <span className="badge badge-info">{NOTIFICATION_TYPE_LABELS[item.type] || item.type}</span>
                      {item.tenant_name ? <span className="small muted">{item.tenant_name}</span> : null}
                    </div>
                    <h2 style={{ fontSize: 17, marginBottom: 4 }}>{item.subject || NOTIFICATION_TYPE_LABELS[item.type] || 'Notificação'}</h2>
                    <p className="small" style={{ whiteSpace: 'pre-line', lineHeight: 1.6 }}>
                      {item.body}
                    </p>
                    <div className="small muted" style={{ marginTop: 8 }}>
                      Recebida em {formatDateTime(item.created_at)}
                      {item.read_at ? ` · Lida em ${formatDateTime(item.read_at)}` : ''}
                    </div>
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
                      <CheckCheck size={14} /> Lida
                    </span>
                  )}
                </div>
              </article>
            )
          })}
          <div className="card card-pad">
            <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
          </div>
        </div>
      )}
    </div>
  )
}
