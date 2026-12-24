import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Building2, ExternalLink, Pencil, Plus, Power, Search } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Paged, Plan, Tenant } from '../../lib/types'
import { formatCents, formatDate } from '../../lib/format'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Pagination,
  Spinner,
} from '../../components/ui'
import { SubscriptionBadge } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

interface CreateForm {
  name: string
  slug: string
  owner_name: string
  owner_email: string
  owner_password: string
  owner_phone: string
  plan_id: string
  timezone: string
  phone: string
  city: string
  state: string
}

interface EditForm {
  name: string
  slug: string
  description: string
  phone: string
  email: string
  city: string
  state: string
  timezone: string
  status: string
}

const EMPTY_CREATE: CreateForm = {
  name: '',
  slug: '',
  owner_name: '',
  owner_email: '',
  owner_password: '',
  owner_phone: '',
  plan_id: '',
  timezone: 'America/Sao_Paulo',
  phone: '',
  city: '',
  state: '',
}

function tenantTone(status: string) {
  if (status === 'active') return 'success'
  if (status === 'suspended') return 'warning'
  return 'danger'
}

export function PlatformTenants() {
  const toast = useToast()
  const [data, setData] = useState<Paged<Tenant> | null>(null)
  const [plans, setPlans] = useState<Plan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<CreateForm>(EMPTY_CREATE)
  const [createError, setCreateError] = useState('')
  const [creating, setCreating] = useState(false)

  const [editing, setEditing] = useState<Tenant | null>(null)
  const [editForm, setEditForm] = useState<EditForm | null>(null)
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  const [statusTarget, setStatusTarget] = useState<Tenant | null>(null)
  const [statusBusy, setStatusBusy] = useState(false)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearch(searchInput.trim())
      setPage(1)
    }, 350)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    setPage(1)
  }, [statusFilter])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ page: String(page), page_size: '10' })
      if (search) params.set('search', search)
      if (statusFilter) params.set('status', statusFilter)
      const [tenants, planList] = await Promise.all([
        api<Paged<Tenant>>(`/platform/tenants?${params.toString()}`),
        api<Plan[]>('/platform/plans'),
      ])
      setData(tenants)
      setPlans(planList)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [page, search, statusFilter])

  useEffect(() => {
    void load()
  }, [load])

  const openCreate = () => {
    const activePlans = plans.filter((p) => p.is_active)
    setCreateForm({ ...EMPTY_CREATE, plan_id: activePlans[0] ? String(activePlans[0].id) : '' })
    setCreateError('')
    setCreateOpen(true)
  }

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault()
    setCreateError('')
    setCreating(true)
    try {
      await api('/platform/tenants', {
        method: 'POST',
        body: {
          name: createForm.name.trim(),
          slug: createForm.slug.trim() || undefined,
          description: null,
          phone: createForm.phone.trim() || null,
          email: null,
          city: createForm.city.trim() || null,
          state: createForm.state.trim().toUpperCase() || null,
          timezone: createForm.timezone.trim(),
          plan_id: createForm.plan_id ? Number(createForm.plan_id) : undefined,
          owner_name: createForm.owner_name.trim(),
          owner_email: createForm.owner_email.trim(),
          owner_password: createForm.owner_password,
          owner_phone: createForm.owner_phone.trim() || null,
        },
      })
      toast.success('Barbearia criada com proprietário e assinatura')
      setCreateOpen(false)
      await load()
    } catch (err) {
      setCreateError(errorMessage(err))
    } finally {
      setCreating(false)
    }
  }

  const openEdit = (tenant: Tenant) => {
    setEditing(tenant)
    setEditForm({
      name: tenant.name,
      slug: tenant.slug,
      description: tenant.description || '',
      phone: tenant.phone || '',
      email: tenant.email || '',
      city: tenant.city || '',
      state: tenant.state || '',
      timezone: tenant.timezone,
      status: tenant.status,
    })
    setEditError('')
  }

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!editing || !editForm) return
    setEditError('')
    setSavingEdit(true)
    try {
      await api(`/platform/tenants/${editing.id}`, {
        method: 'PATCH',
        body: {
          name: editForm.name.trim(),
          slug: editForm.slug.trim(),
          description: editForm.description.trim() || null,
          phone: editForm.phone.trim() || null,
          email: editForm.email.trim() || null,
          city: editForm.city.trim() || null,
          state: editForm.state.trim().toUpperCase() || null,
          timezone: editForm.timezone.trim(),
        },
      })
      toast.success('Barbearia atualizada')
      setEditing(null)
      await load()
    } catch (err) {
      setEditError(errorMessage(err))
    } finally {
      setSavingEdit(false)
    }
  }

  const toggleStatus = async () => {
    if (!statusTarget) return
    const nextStatus = statusTarget.status === 'active' ? 'suspended' : 'active'
    setStatusBusy(true)
    try {
      await api(`/platform/tenants/${statusTarget.id}`, { method: 'PATCH', body: { status: nextStatus } })
      toast.success(nextStatus === 'suspended' ? 'Barbearia suspensa' : 'Barbearia reativada')
      setStatusTarget(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setStatusBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Barbearias"
        subtitle="Cadastro, planos, assinaturas e status de acesso de cada tenant."
        actions={
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            <Plus size={16} /> Nova barbearia
          </button>
        }
      />

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div className="row row-wrap between">
          <div className="input-group" style={{ maxWidth: 360, flex: 1 }}>
            <Search size={16} style={{ color: 'var(--text-soft)' }} />
            <input
              className="input"
              placeholder="Buscar por nome ou slug"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Buscar barbearias"
            />
          </div>
          <select
            className="select"
            style={{ width: 'auto' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filtrar por status"
          >
            <option value="">Todos os status</option>
            <option value="active">Ativas</option>
            <option value="suspended">Suspensas</option>
            <option value="cancelled">Canceladas</option>
          </select>
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !data ? (
        <LoadingBlock />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Building2 size={22} />}
            title="Nenhuma barbearia encontrada"
            text="Cadastre a primeira barbearia ou ajuste os filtros de busca."
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                <Plus size={14} /> Nova barbearia
              </button>
            }
          />
        </div>
      ) : (
        <div className="card card-pad">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Barbearia</th>
                  <th>Plano / Assinatura</th>
                  <th>Status</th>
                  <th>Equipe</th>
                  <th>Clientes</th>
                  <th>Agendamentos</th>
                  <th>Criada em</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((tenant) => (
                  <tr key={tenant.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{tenant.name}</div>
                      <div className="small muted">
                        /b/{tenant.slug} · {tenant.timezone}
                      </div>
                    </td>
                    <td>
                      <div>{tenant.plan_name || 'Sem plano'}</div>
                      <div className="row" style={{ gap: 6, marginTop: 3 }}>
                        {tenant.subscription_status ? <SubscriptionBadge status={tenant.subscription_status} /> : null}
                      </div>
                    </td>
                    <td>
                      <Badge tone={tenantTone(tenant.status)}>
                        {tenant.status === 'active' ? 'Ativa' : tenant.status === 'suspended' ? 'Suspensa' : 'Cancelada'}
                      </Badge>
                    </td>
                    <td>{tenant.professionals_count ?? 0}</td>
                    <td>{tenant.customers_count ?? 0}</td>
                    <td>{tenant.appointments_count ?? 0}</td>
                    <td className="nowrap">{formatDate(tenant.created_at)}</td>
                    <td>
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                        <a
                          href={`/b/${tenant.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm btn-ghost btn-icon"
                          aria-label={`Abrir página pública de ${tenant.name}`}
                          title="Página pública"
                        >
                          <ExternalLink size={15} />
                        </a>
                        <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => openEdit(tenant)} aria-label={`Editar ${tenant.name}`} title="Editar">
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm btn-icon ${tenant.status === 'active' ? 'btn-danger' : 'btn-outline'}`}
                          onClick={() => setStatusTarget(tenant)}
                          aria-label={tenant.status === 'active' ? `Suspender ${tenant.name}` : `Reativar ${tenant.name}`}
                          title={tenant.status === 'active' ? 'Suspender acesso' : 'Reativar acesso'}
                        >
                          <Power size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination page={data.page} pageSize={data.page_size} total={data.total} onChange={setPage} />
        </div>
      )}

      <Modal open={createOpen} title="Nova barbearia" onClose={() => setCreateOpen(false)} large>
        <form className="stack" style={{ gap: 16 }} onSubmit={submitCreate}>
          {createError ? <div className="alert alert-error" role="alert">{createError}</div> : null}
          <div className="form-grid">
            <Field label="Nome da barbearia" className="span-2">
              <input className="input" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} required placeholder="Ex.: Barbearia Alfa" />
            </Field>
            <Field label="Slug (opcional)" hint="Gerado automaticamente se vazio. Apenas letras minúsculas, números e hífen.">
              <input className="input" value={createForm.slug} onChange={(e) => setCreateForm({ ...createForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="barbearia-alfa" />
            </Field>
            <Field label="Plano">
              <select className="select" value={createForm.plan_id} onChange={(e) => setCreateForm({ ...createForm, plan_id: e.target.value })} required>
                <option value="">Selecione um plano</option>
                {plans
                  .filter((p) => p.is_active)
                  .map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} · {formatCents(plan.price_cents)}/{plan.billing_interval === 'yearly' ? 'ano' : 'mês'}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label="Fuso horário">
              <input className="input" value={createForm.timezone} onChange={(e) => setCreateForm({ ...createForm, timezone: e.target.value })} required />
            </Field>
            <Field label="Telefone da barbearia">
              <input className="input" value={createForm.phone} onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })} placeholder="(11) 3333-4444" />
            </Field>
            <Field label="Cidade">
              <input className="input" value={createForm.city} onChange={(e) => setCreateForm({ ...createForm, city: e.target.value })} />
            </Field>
            <Field label="UF">
              <input className="input" maxLength={2} value={createForm.state} onChange={(e) => setCreateForm({ ...createForm, state: e.target.value.toUpperCase() })} placeholder="SP" />
            </Field>
          </div>
          <div className="divider" />
          <div className="card-title">Proprietário (acesso ao painel)</div>
          <div className="form-grid">
            <Field label="Nome do proprietário">
              <input className="input" value={createForm.owner_name} onChange={(e) => setCreateForm({ ...createForm, owner_name: e.target.value })} required />
            </Field>
            <Field label="E-mail de acesso">
              <input type="email" className="input" value={createForm.owner_email} onChange={(e) => setCreateForm({ ...createForm, owner_email: e.target.value })} required placeholder="dono@barbearia.com" />
            </Field>
            <Field label="Telefone do proprietário">
              <input className="input" value={createForm.owner_phone} onChange={(e) => setCreateForm({ ...createForm, owner_phone: e.target.value })} placeholder="(11) 99999-9999" />
            </Field>
            <Field label="Senha inicial" hint="Mín. 8 caracteres com maiúscula, minúscula, número e caractere especial. Nunca é exibida novamente.">
              <input type="password" className="input" autoComplete="new-password" value={createForm.owner_password} onChange={(e) => setCreateForm({ ...createForm, owner_password: e.target.value })} required />
            </Field>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={creating}>
              {creating ? <Spinner /> : null} Criar barbearia
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editing)} title={`Editar · ${editing?.name || ''}`} onClose={() => setEditing(null)} large>
        {editForm ? (
          <form className="stack" style={{ gap: 16 }} onSubmit={submitEdit}>
            {editError ? <div className="alert alert-error" role="alert">{editError}</div> : null}
            <div className="form-grid">
              <Field label="Nome">
                <input className="input" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} required />
              </Field>
              <Field label="Slug">
                <input className="input" value={editForm.slug} onChange={(e) => setEditForm({ ...editForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} required />
              </Field>
              <Field label="Telefone">
                <input className="input" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} />
              </Field>
              <Field label="E-mail">
                <input type="email" className="input" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} />
              </Field>
              <Field label="Cidade">
                <input className="input" value={editForm.city} onChange={(e) => setEditForm({ ...editForm, city: e.target.value })} />
              </Field>
              <Field label="UF">
                <input className="input" maxLength={2} value={editForm.state} onChange={(e) => setEditForm({ ...editForm, state: e.target.value.toUpperCase() })} />
              </Field>
              <Field label="Fuso horário">
                <input className="input" value={editForm.timezone} onChange={(e) => setEditForm({ ...editForm, timezone: e.target.value })} required />
              </Field>
              <Field label="Descrição" className="span-2">
                <textarea className="textarea" value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
              </Field>
            </div>
            <div className="row between row-wrap">
              <span className="small muted">
                Plano atual: <strong>{editing?.plan_name || '—'}</strong> · Status de acesso:{' '}
                <strong>{editing?.status === 'active' ? 'Ativo' : editing?.status === 'suspended' ? 'Suspenso' : 'Cancelado'}</strong>
              </span>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() => {
                  const target = editing
                  setEditing(null)
                  if (target) setStatusTarget(target)
                }}
              >
                <Power size={14} /> {editing?.status === 'active' ? 'Suspender acesso' : 'Reativar acesso'}
              </button>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-outline" onClick={() => setEditing(null)} disabled={savingEdit}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                {savingEdit ? <Spinner /> : null} Salvar alterações
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={statusTarget?.status === 'active' ? 'Suspender barbearia' : 'Reativar barbearia'}
        message={
          statusTarget?.status === 'active' ? (
            <>
              Ao suspender <strong>{statusTarget?.name}</strong>, o painel e a página pública ficam bloqueados imediatamente para todos os
              usuários da barbearia. Os dados são preservados e o acesso pode ser reativado depois. Deseja continuar?
            </>
          ) : (
            <>
              Reativar <strong>{statusTarget?.name}</strong>? O painel e a página pública voltam a ficar disponíveis conforme o status da
              assinatura.
            </>
          )
        }
        confirmLabel={statusTarget?.status === 'active' ? 'Suspender' : 'Reativar'}
        tone={statusTarget?.status === 'active' ? 'danger' : 'primary'}
        busy={statusBusy}
        onConfirm={toggleStatus}
        onClose={() => setStatusTarget(null)}
      />
    </div>
  )
}
