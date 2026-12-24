import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Clock, Pencil, Plus, Scissors, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Professional, Service } from '../../lib/types'
import { centsToInput, formatCents, parseMoneyToCents } from '../../lib/format'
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
  Spinner,
} from '../../components/ui'
import { useToast } from '../../context/ToastContext'

interface ServiceForm {
  name: string
  category: string
  description: string
  price: string
  duration: string
  is_active: boolean
  professional_ids: number[]
}

const EMPTY_FORM: ServiceForm = {
  name: '',
  category: '',
  description: '',
  price: '',
  duration: '30',
  is_active: true,
  professional_ids: [],
}

export function BarberServices() {
  const { tenantId, role } = useTenant()
  const canWrite = role !== 'barber'
  const toast = useToast()
  const [services, setServices] = useState<Service[]>([])
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Service | null>(null)
  const [form, setForm] = useState<ServiceForm>(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const [deleteTarget, setDeleteTarget] = useState<Service | null>(null)
  const [deleting, setDeleting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [svcs, profs] = await Promise.all([
        api<Service[]>('/barber/services', { tenantId }),
        api<Professional[]>('/barber/professionals', { tenantId }),
      ])
      setServices(svcs)
      setProfessionals(profs)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    void load()
  }, [load])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setFormError('')
    setModalOpen(true)
  }

  const openEdit = (service: Service) => {
    setEditing(service)
    setForm({
      name: service.name,
      category: service.category || '',
      description: service.description || '',
      price: centsToInput(service.price_cents),
      duration: String(service.duration_minutes),
      is_active: service.is_active,
      professional_ids: service.professional_ids,
    })
    setFormError('')
    setModalOpen(true)
  }

  const toggleProfessional = (id: number) => {
    setForm((current) => ({
      ...current,
      professional_ids: current.professional_ids.includes(id)
        ? current.professional_ids.filter((p) => p !== id)
        : [...current.professional_ids, id],
    }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    const priceCents = parseMoneyToCents(form.price)
    const duration = Number(form.duration)
    if (!form.name.trim()) {
      setFormError('Informe o nome do serviço')
      return
    }
    if (!Number.isFinite(duration) || duration < 5) {
      setFormError('Duração mínima de 5 minutos')
      return
    }
    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        category: form.category.trim() || null,
        description: form.description.trim() || null,
        price_cents: priceCents,
        duration_minutes: duration,
        is_active: form.is_active,
        professional_ids: form.professional_ids,
      }
      if (editing) {
        await api(`/barber/services/${editing.id}`, { method: 'PATCH', tenantId, body })
        toast.success('Serviço atualizado')
      } else {
        await api('/barber/services', { method: 'POST', tenantId, body })
        toast.success('Serviço criado')
      }
      setModalOpen(false)
      await load()
    } catch (err) {
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleting(true)
    try {
      await api(`/barber/services/${deleteTarget.id}`, { method: 'DELETE', tenantId })
      toast.success('Serviço removido')
      setDeleteTarget(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Serviços"
        subtitle="Catálogo de serviços, preços, duração e profissionais habilitados."
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> Novo serviço
            </button>
          ) : null
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading ? (
        <LoadingBlock />
      ) : services.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Scissors size={22} />}
            title="Nenhum serviço cadastrado"
            text="Cadastre os serviços da sua barbearia para que os clientes possam agendar online."
            action={
              canWrite ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                  <Plus size={14} /> Cadastrar serviço
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="grid grid-3">
          {services.map((service) => (
            <div className="card card-pad" key={service.id} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="row between">
                <div className="row">
                  {service.category ? <Badge tone="gold">{service.category}</Badge> : <Badge tone="neutral">Geral</Badge>}
                  <Badge tone={service.is_active ? 'success' : 'danger'}>{service.is_active ? 'Ativo' : 'Inativo'}</Badge>
                </div>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: 18 }}>{formatCents(service.price_cents)}</strong>
              </div>
              <div>
                <h3 style={{ fontSize: 17 }}>{service.name}</h3>
                {service.description ? <p className="small muted" style={{ marginTop: 4 }}>{service.description}</p> : null}
              </div>
              <div className="row small muted">
                <Clock size={14} /> {service.duration_minutes} minutos
              </div>
              <div className="small muted">
                Profissionais:{' '}
                {service.professional_ids.length === 0
                  ? 'nenhum vinculado'
                  : service.professional_ids
                      .map((id) => professionals.find((p) => p.id === id)?.name || `#${id}`)
                      .join(', ')}
              </div>
              {canWrite ? (
                <div className="row" style={{ marginTop: 'auto', paddingTop: 6 }}>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => openEdit(service)}>
                    <Pencil size={14} /> Editar
                  </button>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(service)} aria-label={`Excluir ${service.name}`}>
                    <Trash2 size={14} /> Excluir
                  </button>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} title={editing ? 'Editar serviço' : 'Novo serviço'} onClose={() => setModalOpen(false)}>
        <form className="stack" style={{ gap: 15 }} onSubmit={submit}>
          {formError ? <div className="alert alert-error" role="alert">{formError}</div> : null}
          <div className="form-grid">
            <Field label="Nome do serviço" className="span-2">
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="Ex.: Corte masculino" />
            </Field>
            <Field label="Categoria">
              <input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Ex.: Cabelo, Barba" />
            </Field>
            <Field label="Duração (minutos)">
              <input type="number" min={5} max={600} className="input" value={form.duration} onChange={(e) => setForm({ ...form, duration: e.target.value })} required />
            </Field>
            <Field label="Preço (R$)">
              <input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="45,00" required />
            </Field>
            <Field label="Status">
              <select className="select" value={form.is_active ? '1' : '0'} onChange={(e) => setForm({ ...form, is_active: e.target.value === '1' })}>
                <option value="1">Ativo</option>
                <option value="0">Inativo</option>
              </select>
            </Field>
            <Field label="Descrição" className="span-2">
              <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Detalhes do serviço para a página pública" />
            </Field>
          </div>
          <Field label="Profissionais habilitados" hint="Somente serviços vinculados a um profissional aparecem na página pública.">
            {professionals.length === 0 ? (
              <span className="small muted">Cadastre profissionais antes de vincular serviços.</span>
            ) : (
              <div className="row row-wrap" style={{ gap: 10 }}>
                {professionals.map((pro) => (
                  <label key={pro.id} className="checkbox-row" style={{ padding: '7px 11px', border: '1px solid var(--line)', borderRadius: 9 }}>
                    <input type="checkbox" checked={form.professional_ids.includes(pro.id)} onChange={() => toggleProfessional(pro.id)} />
                    {pro.name}
                    {!pro.is_active ? <span className="small muted">(inativo)</span> : null}
                  </label>
                ))}
              </div>
            )}
          </Field>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner /> : null} {editing ? 'Salvar alterações' : 'Criar serviço'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir serviço"
        message={
          <>
            Tem certeza que deseja excluir <strong>{deleteTarget?.name}</strong>? Serviços com agendamentos futuros não podem ser
            excluídos — nesse caso, desative-o na edição.
          </>
        }
        confirmLabel="Excluir"
        busy={deleting}
        onConfirm={confirmDelete}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  )
}
