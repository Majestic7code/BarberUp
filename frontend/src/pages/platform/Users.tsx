import { useCallback, useEffect, useState } from 'react'
import { Search, ShieldCheck, UserCheck, UserX, Users } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Paged, PlatformUser } from '../../lib/types'
import { formatDateTime } from '../../lib/format'
import { useAuth } from '../../context/AuthContext'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  LoadingBlock,
  PageHeader,
  Pagination,
} from '../../components/ui'
import { useToast } from '../../context/ToastContext'

export function PlatformUsers() {
  const { user: currentUser } = useAuth()
  const toast = useToast()
  const [data, setData] = useState<Paged<PlatformUser> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [target, setTarget] = useState<PlatformUser | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '25' })
      if (search) params.set('search', search)
      setData(await api<Paged<PlatformUser>>(`/platform/users?${params.toString()}`))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [page, search])

  useEffect(() => {
    void load()
  }, [load])

  const confirmToggle = async () => {
    if (!target) return
    const nextActive = !target.is_active
    setBusy(true)
    try {
      await api(`/platform/users/${target.id}/status`, {
        method: 'PATCH',
        body: { is_active: nextActive },
      })
      toast.success(nextActive ? `Usuário ${target.name} reativado` : `Usuário ${target.name} desativado`)
      setTarget(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
      setTarget(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Usuários"
        subtitle="Contas de acesso de toda a plataforma: superadministradores, proprietários, gerentes e barbeiros."
      />

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div className="input-group" style={{ maxWidth: 420 }}>
          <Search size={16} style={{ color: 'var(--text-soft)' }} />
          <input
            className="input"
            placeholder="Buscar por nome ou e-mail"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Buscar usuários"
          />
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !data ? (
        <LoadingBlock />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Users size={22} />}
            title={search ? 'Nenhum usuário encontrado' : 'Nenhum usuário cadastrado'}
            text={search ? 'Tente outro termo de busca.' : 'Os usuários aparecem aqui conforme as barbearias são criadas.'}
          />
        </div>
      ) : (
        <div className="card card-pad">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th>Contato</th>
                  <th>Perfil de plataforma</th>
                  <th>Barbearias</th>
                  <th>Status</th>
                  <th>Último login</th>
                  <th>Criado em</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => {
                  const isSelf = item.id === currentUser?.id
                  const isSuperadmin = item.platform_role === 'superadmin'
                  const canToggle = !isSelf && !(isSuperadmin && item.is_active)
                  return (
                    <tr key={item.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {item.name} {isSelf ? <span className="small muted">(você)</span> : null}
                        </div>
                        <div className="small muted mono">#{item.id}</div>
                      </td>
                      <td>
                        <div>{item.email}</div>
                        <div className="small muted">{item.phone || '—'}</div>
                      </td>
                      <td>
                        {isSuperadmin ? (
                          <Badge tone="gold">
                            <ShieldCheck size={12} style={{ display: 'inline', marginRight: 4 }} />
                            Superadmin
                          </Badge>
                        ) : (
                          <Badge tone="info">Equipe da barbearia</Badge>
                        )}
                      </td>
                      <td>{item.tenant_count}</td>
                      <td>
                        <Badge tone={item.is_active ? 'success' : 'danger'}>{item.is_active ? 'Ativo' : 'Inativo'}</Badge>
                      </td>
                      <td className="nowrap">{item.last_login_at ? formatDateTime(item.last_login_at) : '—'}</td>
                      <td className="nowrap">{formatDateTime(item.created_at)}</td>
                      <td>
                        <div className="row" style={{ justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className={`btn btn-sm ${item.is_active ? 'btn-danger' : 'btn-outline'}`}
                            disabled={!canToggle}
                            title={
                              isSelf
                                ? 'Você não pode alterar sua própria conta'
                                : isSuperadmin && item.is_active
                                  ? 'Superadministradores não podem ser desativados por este painel'
                                  : undefined
                            }
                            onClick={() => setTarget(item)}
                          >
                            {item.is_active ? <UserX size={14} /> : <UserCheck size={14} />}
                            {item.is_active ? 'Desativar' : 'Reativar'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(target)}
        title={target?.is_active ? 'Desativar usuário' : 'Reativar usuário'}
        tone={target?.is_active ? 'danger' : 'primary'}
        confirmLabel={target?.is_active ? 'Desativar' : 'Reativar'}
        busy={busy}
        message={
          target?.is_active ? (
            <>
              <strong>{target?.name}</strong> ({target?.email}) perderá o acesso ao painel imediatamente. As sessões ativas são
              invalidadas no próximo acesso. Deseja continuar?
            </>
          ) : (
            <>
              Reativar o acesso de <strong>{target?.name}</strong> ({target?.email})?
            </>
          )
        }
        onConfirm={confirmToggle}
        onClose={() => setTarget(null)}
      />
    </div>
  )
}
