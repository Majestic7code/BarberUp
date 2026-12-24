import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarDays, Download, Pencil, Plus, Search, ShieldOff, UserPlus } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Appointment, Customer, Paged } from '../../lib/types'
import { formatCents, formatDate, formatDateTime, formatTime } from '../../lib/format'
import { useTenant } from '../../lib/tenant'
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
import { StatusBadge } from '../../components/StatusBadge'
import { useToast } from '../../context/ToastContext'

interface CustomerForm {
  name: string
  phone: string
  email: string
  notes: string
  consent_marketing: boolean
  consent_email: boolean
}

const EMPTY_FORM: CustomerForm = {
  name: '',
  phone: '',
  email: '',
  notes: '',
  consent_marketing: false,
  consent_email: true,
}

export function BarberCustomers() {
  const { tenantId, role } = useTenant()
  const canWrite = role !== 'barber'
  const toast = useToast()

  const [data, setData] = useState<Paged<Customer> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Customer | null>(null)
  const [form, setForm] = useState<CustomerForm>(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const [detail, setDetail] = useState<Customer | null>(null)
  const [detailAppointments, setDetailAppointments] = useState<Appointment[] | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [anonymizeTarget, setAnonymizeTarget] = useState<Customer | null>(null)
  const [anonymizing, setAnonymizing] = useState(false)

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
      const params = new URLSearchParams({ page: String(page), page_size: '20' })
      if (search) params.set('search', search)
      setData(await api<Paged<Customer>>(`/barber/customers?${params.toString()}`, { tenantId }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId, page, search])

  useEffect(() => {
    void load()
  }, [load])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setFormError('')
    setModalOpen(true)
  }

  const openEdit = (customer: Customer) => {
    setEditing(customer)
    setForm({
      name: customer.name,
      phone: customer.phone,
      email: customer.email || '',
      notes: customer.notes || '',
      consent_marketing: customer.consent_marketing,
      consent_email: customer.consent_email,
    })
    setFormError('')
    setModalOpen(true)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (form.name.trim().length < 2) {
      setFormError('Informe o nome do cliente')
      return
    }
    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || null,
        notes: form.notes.trim() || null,
        consent_marketing: form.consent_marketing,
        consent_email: form.consent_email,
      }
      if (editing) {
        await api(`/barber/customers/${editing.id}`, { method: 'PATCH', tenantId, body })
        toast.success('Cliente atualizado')
      } else {
        await api('/barber/customers', { method: 'POST', tenantId, body })
        toast.success('Cliente cadastrado')
      }
      setModalOpen(false)
      await load()
    } catch (err) {
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const openDetail = async (customer: Customer) => {
    setDetail(customer)
    setDetailAppointments(null)
    setDetailLoading(true)
    try {
      const [fresh, appointments] = await Promise.all([
        api<Customer>(`/barber/customers/${customer.id}`, { tenantId }),
        api<Appointment[]>(`/barber/customers/${customer.id}/appointments?limit=50`, { tenantId }),
      ])
      setDetail(fresh)
      setDetailAppointments(appointments)
    } catch (err) {
      toast.error(errorMessage(err))
      setDetailAppointments([])
    } finally {
      setDetailLoading(false)
    }
  }

  const exportCustomer = async (customer: Customer) => {
    try {
      const payload = await api<Record<string, unknown>>(`/barber/customers/${customer.id}/export`, { tenantId })
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = `barbaflow-cliente-${customer.id}-dados-lgpd.json`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      toast.success('Dados do cliente exportados (LGPD)')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  const confirmAnonymize = async () => {
    if (!anonymizeTarget) return
    setAnonymizing(true)
    try {
      await api(`/barber/customers/${anonymizeTarget.id}/anonymize`, { method: 'POST', tenantId })
      toast.success('Dados pessoais anonimizados conforme a LGPD')
      setAnonymizeTarget(null)
      if (detail?.id === anonymizeTarget.id) {
        setDetail(null)
      }
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setAnonymizing(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Clientes"
        subtitle={canWrite ? 'CRM da barbearia com histórico, consentimentos e ferramentas de LGPD.' : 'Clientes com atendimentos no seu expediente (somente leitura).'}
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> Novo cliente
            </button>
          ) : null
        }
      />

      <div className="card card-pad" style={{ marginBottom: 18 }}>
        <div className="input-group" style={{ maxWidth: 420 }}>
          <Search size={16} style={{ color: 'var(--text-soft)' }} />
          <input
            className="input"
            placeholder="Buscar por nome, telefone ou e-mail"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Buscar clientes"
          />
        </div>
      </div>

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading && !data ? (
        <LoadingBlock />
      ) : !data || data.items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<UserPlus size={22} />}
            title={search ? 'Nenhum cliente encontrado' : 'Sua base de clientes está vazia'}
            text={search ? 'Tente outro termo de busca.' : 'Cadastre clientes ou receba agendamentos pela página pública.'}
            action={
              !search && canWrite ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                  <Plus size={14} /> Cadastrar cliente
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="card card-pad">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th>Contato</th>
                  <th>Atendimentos</th>
                  <th>Total gasto</th>
                  <th>Última visita</th>
                  <th>Consentimentos</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((customer) => (
                  <tr key={customer.id}>
                    <td>
                      <button type="button" className="link" style={{ background: 'none', border: 0, padding: 0, fontWeight: 600, textAlign: 'left' }} onClick={() => openDetail(customer)}>
                        {customer.name}
                      </button>
                      {customer.anonymized_at ? (
                        <div>
                          <Badge tone="neutral">Anonimizado</Badge>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div className="nowrap">{customer.phone}</div>
                      <div className="small muted">{customer.email || '—'}</div>
                    </td>
                    <td>
                      {customer.completed_count}/{customer.appointments_count}
                    </td>
                    <td className="nowrap">{formatCents(customer.total_spent_cents)}</td>
                    <td className="nowrap">{customer.last_visit_at ? formatDate(customer.last_visit_at) : '—'}</td>
                    <td>
                      <div className="row" style={{ gap: 4 }}>
                        {customer.consent_email ? <Badge tone="success">E-mail</Badge> : null}
                        {customer.consent_marketing ? <Badge tone="info">Marketing</Badge> : null}
                        {!customer.consent_email && !customer.consent_marketing ? <span className="small muted">—</span> : null}
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                        {canWrite ? (
                          <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => openEdit(customer)} aria-label={`Editar ${customer.name}`}>
                            <Pencil size={15} />
                          </button>
                        ) : null}
                        <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={() => openDetail(customer)} aria-label={`Ver histórico de ${customer.name}`}>
                          <CalendarDays size={15} />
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

      <Modal open={modalOpen} title={editing ? 'Editar cliente' : 'Novo cliente'} onClose={() => setModalOpen(false)}>
        <form className="stack" style={{ gap: 15 }} onSubmit={submit}>
          {formError ? <div className="alert alert-error" role="alert">{formError}</div> : null}
          <div className="form-grid">
            <Field label="Nome completo" className="span-2">
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Telefone">
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required placeholder="(11) 99999-9999" />
            </Field>
            <Field label="E-mail (opcional)">
              <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Observações internas" className="span-2">
              <textarea className="textarea" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Preferências, histórico, alergias..." />
            </Field>
          </div>
          <div className="stack" style={{ gap: 10 }}>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.consent_email} onChange={(e) => setForm({ ...form, consent_email: e.target.checked })} />
              Autoriza o envio de e-mails sobre este agendamento e atendimentos
            </label>
            <label className="checkbox-row">
              <input type="checkbox" checked={form.consent_marketing} onChange={(e) => setForm({ ...form, consent_marketing: e.target.checked })} />
              Autoriza comunicações de marketing e promoções (opt-in LGPD)
            </label>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner /> : null} {editing ? 'Salvar alterações' : 'Cadastrar cliente'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(detail)} title={detail?.name || 'Cliente'} onClose={() => setDetail(null)} large>
        {detail ? (
          <div className="stack" style={{ gap: 18 }}>
            <div className="row between row-wrap">
              <div className="row row-wrap">
                {detail.anonymized_at ? <Badge tone="neutral">Anonimizado em {formatDateTime(detail.anonymized_at)}</Badge> : <Badge tone="success">Cadastro ativo</Badge>}
                {detail.consent_email ? <Badge tone="info">E-mail autorizado</Badge> : <Badge tone="neutral">Sem e-mail</Badge>}
                {detail.consent_marketing ? <Badge tone="gold">Marketing autorizado</Badge> : null}
              </div>
              {canWrite ? (
                <div className="row row-wrap">
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => exportCustomer(detail)}>
                    <Download size={14} /> Exportar dados
                  </button>
                  {!detail.anonymized_at ? (
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => setAnonymizeTarget(detail)}>
                      <ShieldOff size={14} /> Anonimizar
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
            <dl className="kv">
              <dt>Telefone</dt>
              <dd>{detail.phone}</dd>
              <dt>E-mail</dt>
              <dd>{detail.email || '—'}</dd>
              <dt>Cliente desde</dt>
              <dd>{formatDate(detail.created_at)}</dd>
              <dt>Total gasto</dt>
              <dd>{formatCents(detail.total_spent_cents)}</dd>
              <dt>Observações</dt>
              <dd>{detail.notes || '—'}</dd>
            </dl>

            <div>
              <div className="card-title" style={{ marginBottom: 10 }}>
                Histórico de agendamentos
              </div>
              {detailLoading ? (
                <LoadingBlock label="Carregando histórico..." />
              ) : !detailAppointments || detailAppointments.length === 0 ? (
                <p className="small muted">Este cliente ainda não possui agendamentos.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Data</th>
                        <th>Serviço</th>
                        <th>Profissional</th>
                        <th>Valor</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detailAppointments.map((item) => (
                        <tr key={item.id}>
                          <td className="nowrap">
                            {formatDate(item.start_at, undefined)} {formatTime(item.start_at)}
                          </td>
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
      </Modal>

      <ConfirmDialog
        open={Boolean(anonymizeTarget)}
        title="Anonimizar dados do cliente"
        message={
          <>
            Esta ação é <strong>irreversível</strong>. Nome, telefone, e-mail e observações de <strong>{anonymizeTarget?.name}</strong> serão
            substituídos por dados anonimizados, mantendo apenas os registros financeiros e de agendamento exigidos. Deseja continuar?
          </>
        }
        confirmLabel="Anonimizar definitivamente"
        busy={anonymizing}
        onConfirm={confirmAnonymize}
        onClose={() => setAnonymizeTarget(null)}
      />
    </div>
  )
}
