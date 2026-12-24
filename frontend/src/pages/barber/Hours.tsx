import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarOff, Clock, Plus, Save, Trash2 } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Barbershop, BusinessHour, Professional, ScheduleBlock } from '../../lib/types'
import { formatDate, formatTime, todayKey, WEEKDAYS, zonedToUtcIso } from '../../lib/format'
import { useTenant } from '../../lib/tenant'
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingBlock,
  PageHeader,
  Spinner,
} from '../../components/ui'
import { useToast } from '../../context/ToastContext'

export function BarberHours() {
  const { tenantId, role } = useTenant()
  const canWrite = role !== 'barber'
  const toast = useToast()

  const [shop, setShop] = useState<Barbershop | null>(null)
  const [hours, setHours] = useState<BusinessHour[]>([])
  const [professionals, setProfessionals] = useState<Professional[]>([])
  const [blocks, setBlocks] = useState<ScheduleBlock[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingHours, setSavingHours] = useState(false)

  const [blockDate, setBlockDate] = useState(() => todayKey())
  const [blockStart, setBlockStart] = useState('12:00')
  const [blockEnd, setBlockEnd] = useState('13:00')
  const [blockProfessional, setBlockProfessional] = useState('')
  const [blockReason, setBlockReason] = useState('')
  const [creatingBlock, setCreatingBlock] = useState(false)
  const [blockError, setBlockError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<ScheduleBlock | null>(null)
  const [deletingBlock, setDeletingBlock] = useState(false)

  const timezone = shop?.timezone || 'America/Sao_Paulo'

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [shopData, hoursData, profs, blockRows] = await Promise.all([
        api<Barbershop>('/barber/barbershop', { tenantId }),
        api<BusinessHour[]>('/barber/business-hours', { tenantId }),
        api<Professional[]>('/barber/professionals', { tenantId }),
        api<ScheduleBlock[]>('/barber/schedule-blocks', { tenantId }),
      ])
      setShop(shopData)
      setHours(hoursData)
      setProfessionals(profs)
      setBlocks(blockRows)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    void load()
  }, [load])

  const updateDay = (weekday: number, patch: Partial<BusinessHour>) => {
    setHours((days) => days.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)))
  }

  const saveHours = async () => {
    setSavingHours(true)
    try {
      const days = hours.map((d) => ({
        weekday: d.weekday,
        is_open: d.is_open,
        open_time: d.open_time || '09:00',
        close_time: d.close_time || '19:00',
        break_start: d.break_start || null,
        break_end: d.break_end || null,
      }))
      setHours(await api<BusinessHour[]>('/barber/business-hours', { method: 'PUT', tenantId, body: { days } }))
      toast.success('Horários de funcionamento atualizados')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSavingHours(false)
    }
  }

  const submitBlock = async (event: FormEvent) => {
    event.preventDefault()
    setBlockError('')
    if (!blockDate || !blockStart || !blockEnd) {
      setBlockError('Informe data, início e fim do bloqueio')
      return
    }
    if (blockEnd <= blockStart) {
      setBlockError('O término do bloqueio deve ser posterior ao início')
      return
    }
    setCreatingBlock(true)
    try {
      await api('/barber/schedule-blocks', {
        method: 'POST',
        tenantId,
        body: {
          professional_id: blockProfessional ? Number(blockProfessional) : null,
          start_at: zonedToUtcIso(blockDate, blockStart, timezone),
          end_at: zonedToUtcIso(blockDate, blockEnd, timezone),
          reason: blockReason.trim() || null,
        },
      })
      toast.success('Bloqueio adicionado à agenda')
      setBlockReason('')
      const blockRows = await api<ScheduleBlock[]>('/barber/schedule-blocks', { tenantId })
      setBlocks(blockRows)
    } catch (err) {
      setBlockError(errorMessage(err))
    } finally {
      setCreatingBlock(false)
    }
  }

  const confirmDeleteBlock = async () => {
    if (!deleteTarget) return
    setDeletingBlock(true)
    try {
      await api(`/barber/schedule-blocks/${deleteTarget.id}`, { method: 'DELETE', tenantId })
      toast.success('Bloqueio removido')
      setDeleteTarget(null)
      setBlocks(await api<ScheduleBlock[]>('/barber/schedule-blocks', { tenantId }))
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setDeletingBlock(false)
    }
  }

  if (loading) return <LoadingBlock />

  return (
    <div>
      <PageHeader
        title="Horários e bloqueios"
        subtitle="Defina quando a barbearia atende e bloqueie horários específicos da agenda."
        actions={
          <>
            <a href="/app/profissionais" className="btn btn-outline">
              Expediente dos profissionais
            </a>
          </>
        }
      />
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      <div className="stack" style={{ gap: 20 }}>
        <div className="card card-pad">
          <div className="card-head">
            <div>
              <div className="card-title">Horário de funcionamento</div>
              <div className="small muted">Fuso horário da barbearia: {timezone}</div>
            </div>
            {canWrite ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={saveHours} disabled={savingHours}>
                {savingHours ? <Spinner /> : <Save size={14} />} Salvar horários
              </button>
            ) : null}
          </div>
          <div>
            {hours.map((day) => (
              <div className="business-row" key={day.weekday}>
                <label className="checkbox-row">
                  <input type="checkbox" checked={day.is_open} disabled={!canWrite} onChange={(e) => updateDay(day.weekday, { is_open: e.target.checked })} />
                  <strong style={{ minWidth: 74 }}>{WEEKDAYS[day.weekday]}</strong>
                </label>
                <input type="time" className="input" aria-label={`Abertura ${WEEKDAYS[day.weekday]}`} disabled={!canWrite || !day.is_open} value={day.open_time} onChange={(e) => updateDay(day.weekday, { open_time: e.target.value })} />
                <input type="time" className="input" aria-label={`Fechamento ${WEEKDAYS[day.weekday]}`} disabled={!canWrite || !day.is_open} value={day.close_time} onChange={(e) => updateDay(day.weekday, { close_time: e.target.value })} />
                <input type="time" className="input" aria-label={`Início do intervalo ${WEEKDAYS[day.weekday]}`} disabled={!canWrite || !day.is_open} value={day.break_start || ''} onChange={(e) => updateDay(day.weekday, { break_start: e.target.value || null })} />
                <input type="time" className="input" aria-label={`Fim do intervalo ${WEEKDAYS[day.weekday]}`} disabled={!canWrite || !day.is_open} value={day.break_end || ''} onChange={(e) => updateDay(day.weekday, { break_end: e.target.value || null })} />
              </div>
            ))}
            <div className="small muted" style={{ marginTop: 10 }}>
              Colunas: abertura · fechamento · início do intervalo · fim do intervalo (intervalo opcional).
            </div>
          </div>
        </div>

        <div className="grid grid-split">
          <div className="card card-pad">
            <div className="card-head">
              <div>
                <div className="card-title">Bloqueios de agenda</div>
                <div className="small muted">Almoços, compromissos, férias ou folgas</div>
              </div>
              <Badge tone="gold">{blocks.length} bloqueio(s)</Badge>
            </div>
            {blocks.length === 0 ? (
              <EmptyState icon={<CalendarOff size={22} />} title="Nenhum bloqueio ativo" text="Use o formulário ao lado para bloquear horários específicos." />
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Horário</th>
                      <th>Profissional</th>
                      <th>Motivo</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {blocks.map((block) => (
                      <tr key={block.id}>
                        <td className="nowrap">{formatDate(block.start_at, timezone)}</td>
                        <td className="mono nowrap">
                          {formatTime(block.start_at, timezone)} – {formatTime(block.end_at, timezone)}
                        </td>
                        <td>{block.professional_name || 'Toda a barbearia'}</td>
                        <td>{block.reason || '—'}</td>
                        <td className="text-right">
                          {canWrite ? (
                            <button type="button" className="btn btn-sm btn-danger" onClick={() => setDeleteTarget(block)} aria-label="Remover bloqueio">
                              <Trash2 size={14} />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {canWrite ? (
            <form className="card card-pad stack" onSubmit={submitBlock} style={{ gap: 14 }}>
              <div className="card-title">
                <Clock size={16} style={{ display: 'inline', marginRight: 6 }} />
                Novo bloqueio
              </div>
              {blockError ? <div className="alert alert-error" role="alert">{blockError}</div> : null}
              <Field label="Data">
                <input type="date" className="input" value={blockDate} onChange={(e) => setBlockDate(e.target.value)} required />
              </Field>
              <div className="form-grid">
                <Field label="Início">
                  <input type="time" className="input" value={blockStart} onChange={(e) => setBlockStart(e.target.value)} required />
                </Field>
                <Field label="Término">
                  <input type="time" className="input" value={blockEnd} onChange={(e) => setBlockEnd(e.target.value)} required />
                </Field>
              </div>
              <Field label="Profissional">
                <select className="select" value={blockProfessional} onChange={(e) => setBlockProfessional(e.target.value)}>
                  <option value="">Toda a barbearia</option>
                  {professionals.map((pro) => (
                    <option key={pro.id} value={pro.id}>
                      {pro.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Motivo (opcional)">
                <input className="input" value={blockReason} onChange={(e) => setBlockReason(e.target.value)} placeholder="Ex.: Almoço, folga, compromisso" />
              </Field>
              <button type="submit" className="btn btn-primary" disabled={creatingBlock}>
                {creatingBlock ? <Spinner /> : <Plus size={16} />} Adicionar bloqueio
              </button>
              <span className="hint">O bloqueio impede novos agendamentos no período e não pode conflitar com atendimentos já marcados.</span>
            </form>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remover bloqueio"
        message="O horário voltará a ficar disponível para agendamentos. Deseja continuar?"
        confirmLabel="Remover"
        busy={deletingBlock}
        onConfirm={confirmDeleteBlock}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  )
}
