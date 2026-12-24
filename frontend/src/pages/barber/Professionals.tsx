import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarClock, Mail, Pencil, Phone, Plus, Trash2, UserRound } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Professional, ProfessionalScheduleDay, Service } from '../../lib/types'
import { initials, WEEKDAYS } from '../../lib/format'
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

interface ProfessionalForm {
  name: string
  bio: string
  phone: string
  email: string
  is_active: boolean
  service_ids: number[]
}

const EMPTY_FORM: ProfessionalForm = {
  name: '',
  bio: '',
  phone: '',
  email: '',
  is_active: true,
  service_ids: [],
}

export function BarberProfessionals() {
  const { tenantId, role } = useTenant()
  const canWrite = role !== 'barber'
  const toast = useToast()
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [services, setServices] = useState<Service[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Professional | null>(null)
  const [form, setForm] = useState<ProfessionalForm>(EMPTY_FORM)
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Professional | null>(null)
  const [deleting, setDeleting] = useState(false)

  const [scheduleFor, setScheduleFor] = useState<Professional | null>(null)
  const [scheduleDays, setScheduleDays] = useState<ProfessionalScheduleDay[]>([])
  const [scheduleLoading, setScheduleLoading] = useState(false)
  const [scheduleError, setScheduleError] = useState('')
  const [scheduleSaving, setScheduleSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [profs, svcs] = await Promise.all([
        api<Professional[]>('/barber/professionals', { tenantId }),
        api<Service[]>('/barber/services', { tenantId }),
      ])
      setProfessionals(profs)
      setServices(svcs)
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

  const openEdit = (pro: Professional) => {
    setEditing(pro)
    setForm({
      name: pro.name,
      bio: pro.bio || '',
      phone: pro.phone || '',
      email: pro.email || '',
      is_active: pro.is_active,
      service_ids: pro.service_ids,
    })
    setFormError('')
    setModalOpen(true)
  }

  const toggleService = (id: number) => {
    setForm((current) => ({
      ...current,
      service_ids: current.service_ids.includes(id)
        ? current.service_ids.filter((s) => s !== id)
        : [...current.service_ids, id],
    }))
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    if (form.name.trim().length < 2) {
      setFormError('Informe o nome do profissional')
      return
    }
    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        bio: form.bio.trim() || null,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        is_active: form.is_active,
        service_ids: form.service_ids,
      }
      if (editing) {
        await api(`/barber/professionals/${editing.id}`, { method: 'PATCH', tenantId, body })
        toast.success('Profissional atualizado')
      } else {
        await api('/barber/professionals', { method: 'POST', tenantId, body })
        toast.success('Profissional cadastrado')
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
      await api(`/barber/professionals/${deleteTarget.id}`, { method: 'DELETE', tenantId })
      toast.success('Profissional removido')
      setDeleteTarget(null)
      await load()
    } catch (err) {
      toast.error(errorMessage(err))
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  const openSchedule = async (pro: Professional) => {
    setScheduleFor(pro)
    setScheduleDays([])
    setScheduleError('')
    setScheduleLoading(true)
    try {
      setScheduleDays(await api<ProfessionalScheduleDay[]>(`/barber/professionals/${pro.id}/schedule`, { tenantId }))
    } catch (err) {
      setScheduleError(errorMessage(err))
    } finally {
      setScheduleLoading(false)
    }
  }

  const updateDay = (weekday: number, patch: Partial<ProfessionalScheduleDay>) => {
    setScheduleDays((days) => days.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)))
  }

  const saveSchedule = async () => {
    if (!scheduleFor) return
    setScheduleSaving(true)
    setScheduleError('')
    try {
      const days = scheduleDays.map((d) => ({
        weekday: d.weekday,
        is_available: d.is_available,
        start_time: d.start_time || '09:00',
        end_time: d.end_time || '19:00',
        break_start: d.break_start || null,
        break_end: d.break_end || null,
      }))
      setScheduleDays(
        await api<ProfessionalScheduleDay[]>(`/barber/professionals/${scheduleFor.id}/schedule`, {
          method: 'PUT',
          tenantId,
          body: { days },
        }),
      )
      toast.success(`Expediente de ${scheduleFor.name} atualizado`)
      setScheduleFor(null)
    } catch (err) {
      setScheduleError(errorMessage(err))
    } finally {
      setScheduleSaving(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="Profissionais"
        subtitle="Equipe da barbearia, serviços habilitados e expediente semanal."
        actions={
          canWrite ? (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> Novo profissional
            </button>
          ) : null
        }
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      {loading ? (
        <LoadingBlock />
      ) : professionals.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<UserRound size={22} />}
            title="Nenhum profissional cadastrado"
            text="Cadastre os barbeiros e profissionais da sua equipe para configurar serviços e horários."
            action={
              canWrite ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>
                  <Plus size={14} /> Cadastrar profissional
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="grid grid-2">
          {professionals.map((pro) => {
            const proServices = services.filter((s) => pro.service_ids.includes(s.id))
            return (
              <div className="card card-pad" key={pro.id}>
                <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
                  <div className="avatar" style={{ width: 46, height: 46, fontSize: 16 }}>
                    {initials(pro.name)}
                  </div>
                  <div className="grow">
                    <div className="row between row-wrap">
                      <div>
                        <h3 style={{ fontSize: 17 }}>{pro.name}</h3>
                        {pro.bio ? <p className="small muted" style={{ marginTop: 3 }}>{pro.bio}</p> : null}
                      </div>
                      <Badge tone={pro.is_active ? 'success' : 'danger'}>{pro.is_active ? 'Ativo' : 'Inativo'}</Badge>
                    </div>
                    <div className="row row-wrap small muted" style={{ marginTop: 10, gap: 14 }}>
                      {pro.phone ? (
                        <span className="row" style={{ gap: 5 }}>
                          <Phone size={13} /> {pro.phone}
                        </span>
                      ) : null}
                      {pro.email ? (
                        <span className="row" style={{ gap: 5 }}>
                          <Mail size={13} /> {pro.email}
                        </span>
                      ) : null}
                    </div>
                    <div className="row row-wrap" style={{ marginTop: 10, gap: 6 }}>
                      {proServices.length === 0 ? (
                        <span className="small muted">Nenhum serviço vinculado</span>
                      ) : (
                        proServices.map((s) => (
                          <Badge key={s.id} tone="gold">
                            {s.name}
                          </Badge>
                        ))
                      )}
                    </div>
                    <div className="row row-wrap" style={{ marginTop: 14 }}>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => openSchedule(pro)}>
                        <CalendarClock size={14} /> Expediente
                      </button>
                      {canWrite ? (
                        <>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => openEdit(pro)}>
                            <Pencil size={14} /> Editar
                          </button>
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => setDeleteTarget(pro)}>
                            <Trash2 size={14} /> Excluir
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal open={modalOpen} title={editing ? 'Editar profissional' : 'Novo profissional'} onClose={() => setModalOpen(false)}>
        <form className="stack" style={{ gap: 15 }} onSubmit={submit}>
          {formError ? <div className="alert alert-error" role="alert">{formError}</div> : null}
          <div className="form-grid">
            <Field label="Nome" className="span-2">
              <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="Nome do profissional" />
            </Field>
            <Field label="Telefone">
              <input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(11) 99999-9999" />
            </Field>
            <Field label="E-mail">
              <input type="email" className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="profissional@barbearia.com" />
            </Field>
            <Field label="Status">
              <select className="select" value={form.is_active ? '1' : '0'} onChange={(e) => setForm({ ...form, is_active: e.target.value === '1' })}>
                <option value="1">Ativo</option>
                <option value="0">Inativo</option>
              </select>
            </Field>
            <Field label="Bio" className="span-2">
              <textarea className="textarea" value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} placeholder="Especialidades e apresentação curta" />
            </Field>
          </div>
          <Field label="Serviços que realiza">
            <div className="row row-wrap" style={{ gap: 10 }}>
              {services.map((service) => (
                <label key={service.id} className="checkbox-row" style={{ padding: '7px 11px', border: '1px solid var(--line)', borderRadius: 9 }}>
                  <input type="checkbox" checked={form.service_ids.includes(service.id)} onChange={() => toggleService(service.id)} />
                  {service.name}
                </label>
              ))}
            </div>
          </Field>
          <div className="modal-foot">
            <button type="button" className="btn btn-outline" onClick={() => setModalOpen(false)} disabled={saving}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? <Spinner /> : null} {editing ? 'Salvar alterações' : 'Cadastrar'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(scheduleFor)} title={`Expediente · ${scheduleFor?.name || ''}`} onClose={() => setScheduleFor(null)} large>
        {scheduleLoading ? (
          <LoadingBlock label="Carregando expediente..." />
        ) : (
          <div className="stack" style={{ gap: 14 }}>
            {scheduleError ? <div className="alert alert-error" role="alert">{scheduleError}</div> : null}
            <p className="small muted">
              Defina os dias e horários em que o profissional atende. Os horários precisam estar dentro do funcionamento da barbearia.
            </p>
            <div>
              {scheduleDays.map((day) => (
                <div className="schedule-row" key={day.weekday}>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={day.is_available} onChange={(e) => updateDay(day.weekday, { is_available: e.target.checked })} />
                    <strong style={{ minWidth: 74 }}>{WEEKDAYS[day.weekday]}</strong>
                  </label>
                  <input type="time" className="input" aria-label={`Início ${WEEKDAYS[day.weekday]}`} disabled={!day.is_available} value={day.start_time} onChange={(e) => updateDay(day.weekday, { start_time: e.target.value })} />
                  <input type="time" className="input" aria-label={`Fim ${WEEKDAYS[day.weekday]}`} disabled={!day.is_available} value={day.end_time} onChange={(e) => updateDay(day.weekday, { end_time: e.target.value })} />
                  <input type="time" className="input" aria-label={`Início do intervalo ${WEEKDAYS[day.weekday]}`} disabled={!day.is_available} value={day.break_start || ''} onChange={(e) => updateDay(day.weekday, { break_start: e.target.value || null })} />
                  <input type="time" className="input" aria-label={`Fim do intervalo ${WEEKDAYS[day.weekday]}`} disabled={!day.is_available} value={day.break_end || ''} onChange={(e) => updateDay(day.weekday, { break_end: e.target.value || null })} />
                </div>
              ))}
              <div className="small muted" style={{ marginTop: 8 }}>
                Colunas: início · fim · início do intervalo · fim do intervalo (intervalo opcional).
              </div>
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-outline" onClick={() => setScheduleFor(null)} disabled={scheduleSaving}>
                Cancelar
              </button>
              <button type="button" className="btn btn-primary" onClick={saveSchedule} disabled={scheduleSaving}>
                {scheduleSaving ? <Spinner /> : null} Salvar expediente
              </button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Excluir profissional"
        message={
          <>
            Deseja excluir <strong>{deleteTarget?.name}</strong>? Profissionais com agendamentos futuros não podem ser excluídos — desative-o
            na edição.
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
