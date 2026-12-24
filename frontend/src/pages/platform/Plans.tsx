import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Layers, Pencil, Plus, Sparkles } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Plan } from '../../lib/types'
import { centsToInput, formatCents, parseMoneyToCents } from '../../lib/format'
import {
  Badge,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  Modal,
  PageHeader,
  Spinner,
} from '../../components/ui'
import { useToast } from '../../context/ToastContext'

interface PlanForm {
  name: string
  slug: string
  description: string
  price: string
  billing_interval: 'monthly' | 'yearly'
  max_professionals: string
  max_services: string
  max_appointments_per_month: string
  trial_days: string
  features: string
  is_active: boolean
}

const EMPTY_FORM: PlanForm = {
  name: '',
  slug: '',
  description: '',
  price: '',
  billing_interval: 'monthly',
  max_professionals: '3',
  max_services: '20',
  max_appointments_per_month: '500',
  trial_days: '7',
  features: '',
  is_active: true,
}

export function PlatformPlans() {
  const toast = useToast()
  const [plans, setPlans] = useState<Plan[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Plan | null>(null)
  const [form, setForm] = useState<PlanForm>(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [seeding, setSeeding] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setPlans(await api<Plan[]>('/platform/plans'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const openCreate = () => {
    setEditing(null)
    setForm(EMPTY_FORM)
    setFormError('')
    setModalOpen(true)
  }

  const openEdit = (plan: Plan) => {
    setEditing(plan)
    setForm({
      name: plan.name,
      slug: plan.slug,
      description: plan.description || '',
      price: centsToInput(plan.price_cents),
      billing_interval: plan.billing_interval,
      max_professionals: String(plan.max_professionals),
      max_services: String(plan.max_services),
      max_appointments_per_month: String(plan.max_appointments_per_month),
      trial_days: String(plan.trial_days),
      features: plan.features.join('\n'),
      is_active: plan.is_active,
    })
    setFormError('')
    setModalOpen(true)
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (form.name.trim().length < 2) {
      setFormError('Informe o nome do plano')
      return
    }
    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        slug: form.slug.trim() || undefined,
        description: form.description.trim() || null,
        price_cents: parseMoneyToCents(form.price),
        billing_interval: form.billing_interval,
        max_professionals: Number(form.max_professionals) || 1,
        max_services: Number(form.max_services) || 1,
        max_appointments_per_month: Number(form.max_appointments_per_month) || 1,
        trial_days: Number(form.trial_days) || 0,
        features: form.features
          .split(/[\n,]/)
          .map((f) => f.trim())
          .filter(Boolean),
        is_active: form.is_active,
      }
      if (editing) {
        await api(`/platform/plans/${editing.id}`, { method: 'PATCH', body })
        toast.success('Plano atualizado')
      } else {
        await api('/platform/plans', { method: 'POST', body })
        toast.success('Plano criado')
      }
      setModalOpen(false)
      await load()
    } catch (err) {
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const seedDefaults = async () => {
    setSeeding(true)
    try {
      const response = await api<{ message: string }>('/platform/plans/seed-defaults', { method: 'POST' })
      toast.success(response.message)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSeeding(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Planos"
        subtitle="Planos comerciais, preços e limites aplicados pelo backend a cada barbearia."
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={seedDefaults} disabled={seeding}>
              {seeding ? <Spinner /> : <Sparkles size={16} />} Restaurar padrões
            </button>
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> Novo plano
            </button>
          </>
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading ? (
        <LoadingBlock />
      ) : plans.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<Layers size={22} />}
            title="Nenhum plano cadastrado"
            text="Crie planos ou restaure os planos padrão para começar a cadastrar barbearias."
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={seedDefaults}>
                <Sparkles size={14} /> Restaurar planos padrão
              </button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-3">
          {plans.map((plan) => (
            <div className="card card-pad" key={plan.id} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="row between">
                <Badge tone={plan.is_active ? 'success' : 'danger'}>{plan.is_active ? 'Ativo' : 'Inativo'}</Badge>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => openEdit(plan)}>
                  <Pencil size={14} /> Editar
                </button>
              </div>
              <div>
                <h3 style={{ fontSize: 19 }}>{plan.name}</h3>
                <div className="small muted mono">/{plan.slug}</div>
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 26, fontWeight: 800 }}>
                {formatCents(plan.price_cents)}
                <span className="small muted" style={{ fontFamily: 'var(--font-sans)', fontWeight: 500 }}>
                  {' '}
                  /{plan.billing_interval === 'yearly' ? 'ano' : 'mês'}
                </span>
              </div>
              {plan.description ? <p className="small muted">{plan.description}</p> : null}
              <div className="stack small" style={{ gap: 5 }}>
                <div className="row between">
                  <span className="muted">Profissionais</span>
                  <strong>{plan.max_professionals}</strong>
                </div>
                <div className="row between">
                  <span className="muted">Serviços</span>
                  <strong>{plan.max_services}</strong>
                </div>
                <div className="row between">
                  <span className="muted">Agendamentos/mês</span>
                  <strong>{plan.max_appointments_per_month}</strong>
                </div>
                <div className="row between">
                  <span className="muted">Período de teste</span>
                  <strong>{plan.trial_days} dias</strong>
                </div>
              </div>
              {plan.features.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18 }} className="small muted">
                  {plan.features.map((feature) => (
                    <li key={feature}>{feature}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} title={editing ? 'Editar plano' : 'Novo plano'} onClose={() => setModalOpen(false)} large>
        <form className="stack" style={{ gap: 16 }} onSubmit={submit}>
          {formError ? <div className="alert alert-error" role="alert">{formError}</div> : null}
          <div className="form-grid">
            <Field label="Nome do plano">
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Slug (opcional)" hint="Identificador único, ex.: essencial, profissional, premium.">
              <input className="input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="gerado automaticamente" />
            </Field>
            <Field label="Preço (R$)">
              <input className="input" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0,00" required />
            </Field>
            <Field label="Cobrança">
              <select className="select" value={form.billing_interval} onChange={(e) => setForm({ ...form, billing_interval: e.target.value as 'monthly' | 'yearly' })}>
                <option value="monthly">Mensal</option>
                <option value="yearly">Anual</option>
              </select>
            </Field>
            <Field label="Máx. profissionais ativos">
              <input type="number" min={1} className="input" value={form.max_professionals} onChange={(e) => setForm({ ...form, max_professionals: e.target.value })} required />
            </Field>
            <Field label="Máx. serviços ativos">
              <input type="number" min={1} className="input" value={form.max_services} onChange={(e) => setForm({ ...form, max_services: e.target.value })} required />
            </Field>
            <Field label="Máx. agendamentos por mês">
              <input type="number" min={1} className="input" value={form.max_appointments_per_month} onChange={(e) => setForm({ ...form, max_appointments_per_month: e.target.value })} required />
            </Field>
            <Field label="Dias de teste">
              <input type="number" min={0} className="input" value={form.trial_days} onChange={(e) => setForm({ ...form, trial_days: e.target.value })} required />
            </Field>
            <Field label="Descrição" className="span-2">
              <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </Field>
            <Field label="Benefícios (um por linha)" className="span-2">
              <textarea className="textarea" value={form.features} onChange={(e) => setForm({ ...form, features: e.target.value })} placeholder={'Agenda inteligente\nPágina pública de agendamento'} />
            </Field>
            <label className="checkbox-row span-2">
              <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              Plano ativo para novas barbearias
            </label>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner /> : null} {editing ? 'Salvar alterações' : 'Criar plano'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
