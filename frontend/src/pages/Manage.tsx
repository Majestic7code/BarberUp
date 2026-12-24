import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  CalendarClock,
  CalendarX2,
  CheckCircle2,
  Clock,
  KeyRound,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import type { PublicAppointment } from '../lib/types'
import { formatCents, formatDate, formatLongDateKey, formatTime, toLocalDateKey } from '../lib/format'
import { Field, LoadingBlock, Modal, Spinner } from '../components/ui'
import { StatusBadge } from '../components/StatusBadge'
import { useToast } from '../context/ToastContext'

function AppointmentCard({
  item,
  onEdit,
  onCancel,
}: {
  item: PublicAppointment
  onEdit: (item: PublicAppointment) => void
  onCancel: (item: PublicAppointment) => void
}) {
  const activeStatus = item.status === 'pending' || item.status === 'confirmed'
  return (
    <div className="card card-pad" data-testid={`appointment-${item.reference}`}>
      <div className="row between row-wrap" style={{ marginBottom: 12 }}>
        <div className="row row-wrap">
          <StatusBadge status={item.status} />
          <span className="mono small muted" style={{ fontWeight: 700, letterSpacing: '0.06em' }}>
            {item.reference}
          </span>
        </div>
        <span className="small muted">{item.tenant_name}</span>
      </div>

      <div className="row row-wrap" style={{ alignItems: 'flex-start', gap: 18 }}>
        <div className="grow" style={{ minWidth: 240 }}>
          <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
            <div className="avatar" style={{ width: 44, height: 44 }}>
              <CalendarClock size={19} />
            </div>
            <div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 17 }}>{item.service_name}</div>
              <div className="small muted">
                {item.professional_name} · {item.service_duration_minutes} min · {formatCents(item.price_cents)}
              </div>
            </div>
          </div>
          <dl className="kv" style={{ marginTop: 14 }}>
            <dt>Data</dt>
            <dd style={{ textTransform: 'capitalize' }}>{formatLongDateKey(toLocalDateKey(item.start_at, item.timezone))}</dd>
            <dt>Horário</dt>
            <dd>
              {formatTime(item.start_at, item.timezone)} – {formatTime(item.end_at, item.timezone)} ({item.timezone})
            </dd>
            <dt>Cliente</dt>
            <dd>
              {item.customer_name} · {item.customer_phone}
            </dd>
            {item.notes ? (
              <>
                <dt>Observações</dt>
                <dd>{item.notes}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </div>

      {activeStatus && !item.can_cancel ? (
        <div className="alert alert-info" style={{ marginTop: 14 }}>
          O cancelamento online não está disponível para este agendamento (prazo mínimo de {item.cancellation_min_hours}h de antecedência
          ou cancelamento desabilitado pela barbearia). Entre em contato diretamente com a barbearia.
        </div>
      ) : null}

      {item.status === 'cancelled' ? (
        <div className="alert alert-warning" style={{ marginTop: 14 }}>
          Este agendamento foi cancelado. Se precisar de um novo horário, acesse a página da barbearia.
        </div>
      ) : null}

      <div className="row row-wrap" style={{ marginTop: 16 }}>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => onEdit(item)}>
          <Pencil size={14} /> Editar meus dados
        </button>
        {item.can_cancel ? (
          <button type="button" className="btn btn-danger btn-sm" onClick={() => onCancel(item)}>
            <CalendarX2 size={14} /> Cancelar agendamento
          </button>
        ) : null}
        <Link to={`/b/${item.tenant_slug}`} className="btn btn-ghost btn-sm">
          Ver página da barbearia
        </Link>
      </div>
    </div>
  )
}

export function ManageAppointments() {
  const [searchParams, setSearchParams] = useSearchParams()
  const tokenParam = searchParams.get('token') || ''
  const toast = useToast()

  const [items, setItems] = useState<PublicAppointment[]>([])
  const [loadingToken, setLoadingToken] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [tokenReload, setTokenReload] = useState(0)

  const [phone, setPhone] = useState('')
  const [reference, setReference] = useState('')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const [lookedUp, setLookedUp] = useState(false)

  const [cancelTarget, setCancelTarget] = useState<PublicAppointment | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')

  const [editTarget, setEditTarget] = useState<PublicAppointment | null>(null)
  const [editName, setEditName] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editConsentWhatsapp, setEditConsentWhatsapp] = useState(true)
  const [editConsentMarketing, setEditConsentMarketing] = useState(false)
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  const loadByToken = useCallback(async () => {
    if (!tokenParam) {
      setItems([])
      setLoadError('')
      setLoadingToken(false)
      return
    }
    setLoadingToken(true)
    setLoadError('')
    setItems([])
    try {
      const data = await api<PublicAppointment>(`/public/appointments/manage?token=${encodeURIComponent(tokenParam)}`, {
        auth: false,
      })
      setItems([{ ...data, manage_token: tokenParam }])
    } catch (err) {
      setLoadError(errorMessage(err))
    } finally {
      setLoadingToken(false)
    }
  }, [tokenParam])

  useEffect(() => {
    void loadByToken()
  }, [loadByToken, tokenReload])

  const clearTokenAndLookup = () => {
    setLookedUp(false)
    setLookupError('')
    setSearchParams({}, { replace: true })
  }

  const submitLookup = async (event: FormEvent) => {
    event.preventDefault()
    setLookupError('')
    const digits = phone.replace(/\D/g, '')
    const ref = reference.trim().toUpperCase()
    if (digits.length < 10) {
      setLookupError('Informe o telefone com DDD')
      return
    }
    if (ref.length < 4) {
      setLookupError('Informe o código do agendamento')
      return
    }
    setLookupBusy(true)
    try {
      const list = await api<PublicAppointment[]>('/public/appointments/lookup', {
        method: 'POST',
        auth: false,
        body: { phone: phone.trim(), reference: ref },
      })
      setItems(list)
      setLookedUp(true)
    } catch (err) {
      setLookupError(errorMessage(err))
      setItems([])
      setLookedUp(true)
    } finally {
      setLookupBusy(false)
    }
  }

  const openCancel = (item: PublicAppointment) => {
    setCancelTarget(item)
    setCancelReason('')
    setCancelError('')
  }

  const confirmCancel = async () => {
    if (!cancelTarget || !cancelTarget.manage_token) return
    setCancelling(true)
    setCancelError('')
    try {
      const updated = await api<PublicAppointment>('/public/appointments/manage/cancel', {
        method: 'POST',
        auth: false,
        body: { token: cancelTarget.manage_token, reason: cancelReason.trim() || undefined },
      })
      setItems((current) =>
        current.map((item) =>
          item.id === updated.id ? { ...updated, manage_token: item.manage_token ?? cancelTarget.manage_token } : item,
        ),
      )
      toast.success('Agendamento cancelado com sucesso')
      setCancelTarget(null)
    } catch (err) {
      setCancelError(errorMessage(err))
    } finally {
      setCancelling(false)
    }
  }

  const openEdit = (item: PublicAppointment) => {
    setEditTarget(item)
    setEditName(item.customer_name)
    setEditEmail('')
    setEditConsentWhatsapp(true)
    setEditConsentMarketing(false)
    setEditError('')
  }

  const submitEdit = async (event: FormEvent) => {
    event.preventDefault()
    if (!editTarget || !editTarget.manage_token) return
    setEditError('')
    if (editName.trim().length < 2) {
      setEditError('Informe seu nome completo')
      return
    }
    if (editEmail.trim() && !/^\S+@\S+\.\S+$/.test(editEmail.trim())) {
      setEditError('E-mail inválido')
      return
    }
    setSavingEdit(true)
    try {
      const body: Record<string, unknown> = {
        token: editTarget.manage_token,
        name: editName.trim(),
        consent_whatsapp: editConsentWhatsapp,
        consent_marketing: editConsentMarketing,
      }
      if (editEmail.trim()) body.email = editEmail.trim()
      const updated = await api<PublicAppointment>('/public/appointments/manage', {
        method: 'PATCH',
        auth: false,
        body,
      })
      setItems((current) =>
        current.map((item) =>
          item.id === updated.id ? { ...updated, manage_token: item.manage_token ?? editTarget.manage_token } : item,
        ),
      )
      toast.success('Dados atualizados com sucesso')
      setEditTarget(null)
    } catch (err) {
      setEditError(errorMessage(err))
    } finally {
      setSavingEdit(false)
    }
  }

  return (
    <div className="public-shell">
      <header className="public-top">
        <div className="public-top-inner">
          <Link to="/" className="row" style={{ color: 'inherit', gap: 10 }} aria-label="BarbaFlow - início">
            <div className="brand-mark">B</div>
            <span className="brand-name" style={{ color: 'var(--cream)' }}>
              Barba<span>Flow</span>
            </span>
          </Link>
          <Link to="/" className="btn btn-sm btn-ghost" style={{ color: '#c9c5bd' }}>
            Voltar ao início
          </Link>
        </div>
      </header>

      <section className="public-hero">
        <div className="public-hero-inner">
          <div className="public-logo">
            <KeyRound size={30} />
          </div>
          <div className="grow" style={{ minWidth: 220 }}>
            <h1>Meus agendamentos</h1>
            <p>
              Consulte seus horários com o link seguro recebido na confirmação ou pelo telefone + código do agendamento. Você pode atualizar
              seus dados e cancelar quando o prazo da barbearia permitir.
            </p>
          </div>
        </div>
      </section>

      <div className="public-body">
        {loadingToken ? (
          <LoadingBlock label="Carregando agendamento..." />
        ) : tokenParam ? (
          loadError ? (
            <div className="card card-pad" style={{ maxWidth: 620, margin: '0 auto' }}>
              <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
                <span className="grow">{loadError}</span>
                <button type="button" className="btn btn-sm btn-outline" onClick={() => setTokenReload((v) => v + 1)}>
                  <RefreshCw size={14} /> Tentar novamente
                </button>
              </div>
              <p className="small muted" style={{ marginBottom: 14 }}>
                O link de gerenciamento pode ter sido substituído por uma consulta mais recente. Consulte seu agendamento pelo telefone e
                código abaixo.
              </p>
              <button type="button" className="btn btn-primary" onClick={clearTokenAndLookup}>
                Consultar por telefone e código
              </button>
            </div>
          ) : (
            <div className="stack" style={{ gap: 16, maxWidth: 760, margin: '0 auto' }}>
              <div className="alert alert-info">
                <ShieldCheck size={16} style={{ flexShrink: 0 }} />
                <span>Você acessou por link seguro. Guarde o link para futuras alterações.</span>
              </div>
              {items.map((item) => (
                <AppointmentCard key={item.id} item={item} onEdit={openEdit} onCancel={openCancel} />
              ))}
              {items.length > 0 ? (
                <button type="button" className="btn btn-ghost" style={{ alignSelf: 'center' }} onClick={clearTokenAndLookup}>
                  <Search size={16} /> Consultar outros agendamentos pelo telefone
                </button>
              ) : null}
            </div>
          )
        ) : (
          <div className="booking-layout">
            <div className="stack" style={{ gap: 18 }}>
              {lookedUp && items.length === 0 ? (
                <div className="card card-pad">
                  <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                    <div className="empty-icon">
                      <Search size={20} />
                    </div>
                    <div>
                      <strong>Nenhum agendamento encontrado</strong>
                      <p className="small muted" style={{ marginTop: 4 }}>
                        {lookupError || 'Confira o telefone e o código informados e tente novamente.'}
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
              {items.length === 0 ? (
                !lookedUp ? (
                  <div className="card card-pad">
                    <div className="empty-icon">
                      <CalendarClock size={24} />
                    </div>
                    <h2 style={{ fontSize: 22, marginTop: 12 }}>Acesse seus agendamentos</h2>
                    <p className="muted small" style={{ marginTop: 6 }}>
                      Use o link seguro que você recebeu na confirmação ou consulte pelo telefone informado no agendamento e o código de
                      referência.
                    </p>
                  </div>
                ) : null
              ) : (
                <>
                  <div className="row between row-wrap">
                    <strong style={{ fontFamily: 'var(--font-display)', fontSize: 17 }}>
                      {items.length} agendamento{items.length === 1 ? '' : 's'} encontrado{items.length === 1 ? '' : 's'}
                    </strong>
                    <span className="small muted">Links de gerenciamento renovados com segurança</span>
                  </div>
                  {items.map((item) => (
                    <AppointmentCard key={item.id} item={item} onEdit={openEdit} onCancel={openCancel} />
                  ))}
                </>
              )}
            </div>

            <div className="stack" style={{ gap: 16 }}>
              <form className="summary-card" onSubmit={submitLookup} noValidate>
                <div className="card-title" style={{ marginBottom: 4 }}>
                  <Search size={16} style={{ display: 'inline', marginRight: 6 }} />
                  Consultar por telefone e código
                </div>
                <p className="small muted" style={{ marginBottom: 14 }}>
                  Informe o telefone usado no agendamento e o código de referência de 8 caracteres (ex.: <span className="mono">ABCD2345</span>).
                </p>
                <div className="stack" style={{ gap: 14 }}>
                  <Field label="Telefone / WhatsApp">
                    <input
                      className="input"
                      aria-label="Telefone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="(11) 99999-9999"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                    />
                  </Field>
                  <Field label="Código do agendamento">
                    <input
                      className="input mono"
                      aria-label="Código do agendamento"
                      value={reference}
                      onChange={(e) => setReference(e.target.value.toUpperCase())}
                      placeholder="ABCD2345"
                      autoCapitalize="characters"
                      required
                    />
                  </Field>
                  {lookupError && !(lookedUp && items.length === 0) ? (
                    <div className="alert alert-error" role="alert">
                      {lookupError}
                    </div>
                  ) : null}
                  <button type="submit" className="btn btn-primary btn-block" disabled={lookupBusy}>
                    {lookupBusy ? <Spinner /> : <Search size={16} />} Consultar agendamentos
                  </button>
                </div>
              </form>

              <div className="card card-pad">
                <div className="card-title" style={{ marginBottom: 8 }}>
                  <ShieldCheck size={16} style={{ display: 'inline', marginRight: 6 }} />
                  Privacidade e segurança
                </div>
                <p className="small muted" style={{ lineHeight: 1.6 }}>
                  Seus dados são usados apenas para gerenciar o atendimento na barbearia. Cada consulta gera novos links individuais e
                  invalida os anteriores. Para dúvidas sobre dados pessoais, consulte o{' '}
                  <Link to="/privacidade" className="link">
                    aviso de privacidade e LGPD
                  </Link>
                  .
                </p>
                <div className="row small muted" style={{ marginTop: 10, gap: 14 }}>
                  <span className="row" style={{ gap: 5 }}>
                    <Phone size={13} /> Telefone + código
                  </span>
                  <span className="row" style={{ gap: 5 }}>
                    <Clock size={13} /> Cancelamento dentro do prazo
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Modal de cancelamento */}
      <Modal open={Boolean(cancelTarget)} title="Cancelar agendamento" onClose={() => !cancelling && setCancelTarget(null)}>
        {cancelTarget ? (
          <div className="stack" style={{ gap: 14 }}>
            <div className="card card-pad" style={{ background: '#fbfaf7' }}>
              <div style={{ fontWeight: 600 }}>{cancelTarget.service_name}</div>
              <div className="small muted">
                {cancelTarget.professional_name} · {cancelTarget.tenant_name}
              </div>
              <div className="small" style={{ marginTop: 6 }}>
                {formatDate(cancelTarget.start_at, cancelTarget.timezone)} às {formatTime(cancelTarget.start_at, cancelTarget.timezone)} ·{' '}
                {cancelTarget.reference}
              </div>
            </div>
            {cancelError ? (
              <div className="alert alert-error" role="alert">
                {cancelError}
              </div>
            ) : null}
            <div className="alert alert-warning">
              O horário será liberado para outros clientes e esta ação não pode ser desfeita. Você poderá fazer um novo agendamento depois.
            </div>
            <Field label="Motivo do cancelamento (opcional)">
              <textarea
                className="textarea"
                aria-label="Motivo do cancelamento"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Ex.: imprevisto, mudança de horário"
                maxLength={200}
              />
            </Field>
            <div className="modal-foot">
              <button type="button" className="btn btn-outline" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                Manter agendamento
              </button>
              <button type="button" className="btn btn-danger" onClick={confirmCancel} disabled={cancelling}>
                {cancelling ? <Spinner /> : <CalendarX2 size={15} />} Confirmar cancelamento
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Modal de edição de dados */}
      <Modal open={Boolean(editTarget)} title="Editar meus dados" onClose={() => !savingEdit && setEditTarget(null)}>
        {editTarget ? (
          <form className="stack" style={{ gap: 14 }} onSubmit={submitEdit} noValidate>
            {editError ? (
              <div className="alert alert-error" role="alert">
                {editError}
              </div>
            ) : null}
            <Field label="Nome completo">
              <input
                className="input"
                aria-label="Nome completo"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </Field>
            <Field label="Novo e-mail (opcional)" hint="Deixe em branco para manter o e-mail atual. O e-mail não é exibido por segurança.">
              <input
                type="email"
                className="input"
                aria-label="Novo e-mail"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                placeholder="voce@email.com"
              />
            </Field>
            <div className="stack" style={{ gap: 10 }}>
              <label className="checkbox-row">
                <input type="checkbox" checked={editConsentWhatsapp} onChange={(e) => setEditConsentWhatsapp(e.target.checked)} />
                Autorizo contato por WhatsApp sobre este agendamento
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={editConsentMarketing} onChange={(e) => setEditConsentMarketing(e.target.checked)} />
                Quero receber promoções e novidades da barbearia
              </label>
            </div>
            <div className="row small muted">
              <UserRound size={14} style={{ marginRight: 5 }} /> Telefone: {editTarget.customer_phone} · Compra: {editTarget.tenant_name}
            </div>
            <div className="modal-foot">
              <button type="button" className="btn btn-outline" onClick={() => setEditTarget(null)} disabled={savingEdit}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={savingEdit}>
                {savingEdit ? <Spinner /> : <CheckCircle2 size={15} />} Salvar dados
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  )
}
