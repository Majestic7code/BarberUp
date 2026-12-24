import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  Phone,
  Scissors,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { ApiError, api, errorMessage } from '../lib/api'
import type { PublicAppointmentCreated, PublicTenant } from '../lib/types'
import {
  WEEKDAYS,
  WEEKDAYS_SHORT,
  addDaysKey,
  formatCents,
  formatDate,
  formatLongDateKey,
  formatTime,
  initials,
  todayKey,
  weekdayOfKey,
} from '../lib/format'
import { ErrorBanner, Field, LoadingBlock, Spinner } from '../components/ui'

interface Slot {
  start_at: string
  end_at: string
  label: string
}

interface AvailabilityResponse {
  date: string
  timezone: string
  service_id: number
  professional_id: number
  slots: Slot[]
}

const STEP_TITLES = ['Serviço', 'Profissional', 'Data', 'Horário', 'Seus dados', 'Revisão', 'Confirmação']

export function PublicBooking() {
  const { slug = '' } = useParams()
  const [tenant, setTenant] = useState<PublicTenant | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notFound, setNotFound] = useState(false)

  const [step, setStep] = useState(1)
  const [serviceId, setServiceId] = useState<number | null>(null)
  const [professionalId, setProfessionalId] = useState<number | null>(null)
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState<Slot | null>(null)

  const [slots, setSlots] = useState<Slot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState('')
  const [slotsReload, setSlotsReload] = useState(0)

  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [notes, setNotes] = useState('')
  const [consentWhatsapp, setConsentWhatsapp] = useState(true)
  const [consentMarketing, setConsentMarketing] = useState(false)
  const [formError, setFormError] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [created, setCreated] = useState<PublicAppointmentCreated | null>(null)
  const [copied, setCopied] = useState(false)

  const loadTenant = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    setNotFound(false)
    try {
      const data = await api<PublicTenant>(`/public/tenants/${encodeURIComponent(slug)}`, { auth: false })
      setTenant(data)
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setNotFound(true)
      else setLoadError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [slug])

  useEffect(() => {
    setTenant(null)
    setStep(1)
    setServiceId(null)
    setProfessionalId(null)
    setDate('')
    setSlot(null)
    setCreated(null)
    void loadTenant()
  }, [loadTenant])

  const timezone = tenant?.timezone || 'America/Sao_Paulo'
  const minDate = todayKey(timezone)
  const maxAdvance = tenant?.booking_rules.booking_max_advance_days ?? 60
  const maxDate = addDaysKey(minDate, maxAdvance)

  const services = useMemo(() => {
    if (!tenant) return []
    return tenant.services.filter((service) => tenant.professionals.some((pro) => pro.service_ids.includes(service.id)))
  }, [tenant])

  const openWeekdays = useMemo(() => {
    const set = new Set<number>()
    for (const hour of tenant?.business_hours || []) {
      if (hour.is_open) set.add(hour.weekday)
    }
    return set
  }, [tenant])

  const dayOptions = useMemo(() => {
    const days: string[] = []
    const span = Math.min(maxAdvance, 21)
    for (let i = 0; i < span; i += 1) {
      const key = addDaysKey(minDate, i)
      if (openWeekdays.size === 0 || openWeekdays.has(weekdayOfKey(key))) days.push(key)
    }
    return days
  }, [minDate, maxAdvance, openWeekdays])

  const selectedService = services.find((service) => service.id === serviceId) || null
  const eligibleProfessionals = useMemo(() => {
    if (!tenant || !serviceId) return []
    return tenant.professionals.filter((pro) => pro.service_ids.includes(serviceId))
  }, [tenant, serviceId])
  const selectedProfessional = eligibleProfessionals.find((pro) => pro.id === professionalId) || null

  useEffect(() => {
    if (step !== 4 || !serviceId || !professionalId || !date) return
    let cancelled = false
    setSlotsLoading(true)
    setSlotsError('')
    setSlots([])
    const params = new URLSearchParams({
      service_id: String(serviceId),
      professional_id: String(professionalId),
      date,
    })
    api<AvailabilityResponse>(`/public/tenants/${encodeURIComponent(slug)}/availability?${params.toString()}`, { auth: false })
      .then((res) => {
        if (!cancelled) setSlots(res.slots)
      })
      .catch((err) => {
        if (!cancelled) setSlotsError(errorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [step, slug, serviceId, professionalId, date, slotsReload])

  const chooseService = (id: number) => {
    setServiceId(id)
    setProfessionalId(null)
    setSlot(null)
  }

  const chooseProfessional = (id: number) => {
    setProfessionalId(id)
    setSlot(null)
  }

  const chooseDate = (key: string) => {
    setDate(key)
    setSlot(null)
  }

  const chooseSlot = (value: Slot) => {
    setSlot(value)
    setStep(5)
  }

  const goNext = () => {
    setFormError('')
    if (step === 1 && serviceId) setStep(2)
    else if (step === 2 && professionalId) setStep(3)
    else if (step === 3 && date) {
      setSlot(null)
      setStep(4)
    }
  }

  const goBack = () => {
    setFormError('')
    setSubmitError('')
    if (step === 4) setStep(3)
    else if (step === 5) setStep(4)
    else if (step === 6) setStep(5)
    else if (step > 1 && step < 7) setStep(step - 1)
  }

  const submitDetails = (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    const digits = phone.replace(/\D/g, '')
    if (name.trim().length < 2) {
      setFormError('Informe seu nome completo')
      return
    }
    if (digits.length < 10 || digits.length > 15) {
      setFormError('Telefone inválido: informe DDD + número')
      return
    }
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) {
      setFormError('E-mail inválido')
      return
    }
    setStep(6)
  }

  const confirmBooking = async () => {
    if (!serviceId || !professionalId || !slot) return
    setSubmitting(true)
    setSubmitError('')
    try {
      const result = await api<PublicAppointmentCreated>(`/public/tenants/${encodeURIComponent(slug)}/appointments`, {
        method: 'POST',
        auth: false,
        body: {
          service_id: serviceId,
          professional_id: professionalId,
          start_at: slot.start_at,
          customer_name: name.trim(),
          customer_phone: phone.trim(),
          customer_email: email.trim() || null,
          notes: notes.trim() || null,
          consent_marketing: consentMarketing,
          consent_whatsapp: consentWhatsapp,
        },
      })
      setCreated(result)
      setStep(7)
    } catch (err) {
      setSubmitError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const pickAnotherSlot = () => {
    setSubmitError('')
    setSlot(null)
    setStep(4)
    setSlotsReload((value) => value + 1)
  }

  const manageLink = created
    ? `${window.location.origin}/meus-agendamentos?token=${encodeURIComponent(created.manage_token)}`
    : ''

  const copyManageLink = async () => {
    if (!manageLink) return
    try {
      await navigator.clipboard.writeText(manageLink)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }

  if (loading) {
    return (
      <div className="public-shell">
        <header className="public-top">
          <div className="public-top-inner">
            <Link to="/" className="row" style={{ color: 'inherit', gap: 10 }}>
              <div className="brand-mark">B</div>
              <span className="brand-name" style={{ color: 'var(--cream)' }}>
                Barba<span>Flow</span>
              </span>
            </Link>
          </div>
        </header>
        <LoadingBlock label="Carregando página de agendamento..." />
      </div>
    )
  }

  if (notFound) {
    return (
      <div className="public-shell">
        <header className="public-top">
          <div className="public-top-inner">
            <Link to="/" className="row" style={{ color: 'inherit', gap: 10 }}>
              <div className="brand-mark">B</div>
              <span className="brand-name" style={{ color: 'var(--cream)' }}>
                Barba<span>Flow</span>
              </span>
            </Link>
          </div>
        </header>
        <div className="public-body">
          <div className="card card-pad" style={{ maxWidth: 520, margin: '40px auto', textAlign: 'center' }}>
            <div className="empty">
              <div className="empty-icon">
                <CalendarDays size={24} />
              </div>
              <strong>Barbearia não encontrada</strong>
              <p className="muted small">
                O endereço <span className="mono">/b/{slug}</span> não corresponde a uma barbearia ativa no BarbaFlow. Confira o link ou
                entre em contato com a barbearia.
              </p>
              <div className="row" style={{ justifyContent: 'center', marginTop: 8 }}>
                <Link to="/" className="btn btn-outline btn-sm">
                  Ir para o início
                </Link>
                <Link to="/meus-agendamentos" className="btn btn-primary btn-sm">
                  Meus agendamentos
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (loadError || !tenant) {
    return (
      <div className="public-shell">
        <header className="public-top">
          <div className="public-top-inner">
            <Link to="/" className="row" style={{ color: 'inherit', gap: 10 }}>
              <div className="brand-mark">B</div>
              <span className="brand-name" style={{ color: 'var(--cream)' }}>
                Barba<span>Flow</span>
              </span>
            </Link>
          </div>
        </header>
        <div className="public-body">
          <ErrorBanner message={loadError || 'Não foi possível carregar a página.'} onRetry={loadTenant} />
        </div>
      </div>
    )
  }

  const addressLine = [tenant.address, tenant.city, tenant.state].filter(Boolean).join(' · ')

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
          <Link to="/meus-agendamentos" className="btn btn-sm btn-ghost" style={{ color: '#c9c5bd' }}>
            Já tenho agendamento
          </Link>
        </div>
      </header>

      <section className="public-hero">
        <div className="public-hero-inner">
          {tenant.logo_url ? (
            <img src={tenant.logo_url} alt={`Logotipo de ${tenant.name}`} className="public-logo" />
          ) : (
            <div className="public-logo">{initials(tenant.name)}</div>
          )}
          <div className="grow" style={{ minWidth: 220 }}>
            <h1>{tenant.name}</h1>
            {tenant.description ? <p>{tenant.description}</p> : <p>Agende seu horário online em poucos passos.</p>}
            <div className="row row-wrap small" style={{ marginTop: 10, color: '#c9c5bd', gap: 16 }}>
              {addressLine ? (
                <span className="row" style={{ gap: 6 }}>
                  <MapPin size={14} /> {addressLine}
                </span>
              ) : null}
              {tenant.phone ? (
                <span className="row" style={{ gap: 6 }}>
                  <Phone size={14} /> {tenant.phone}
                </span>
              ) : null}
              {tenant.whatsapp ? (
                <span className="row" style={{ gap: 6 }}>
                  WhatsApp {tenant.whatsapp}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <div className="public-body">
        {step === 7 && created ? (
          <div className="card card-pad">
            <div className="success-screen">
              <div className="success-icon">
                <CheckCircle2 size={34} />
              </div>
              <h2 style={{ fontSize: 26 }}>Agendamento solicitado com sucesso!</h2>
              <p className="muted" style={{ marginTop: 8 }}>
                {created.status === 'confirmed'
                  ? 'Seu horário está confirmado. Guarde o código e o link abaixo para consultar, editar ou cancelar.'
                  : 'Seu horário foi reservado e aguarda a confirmação da barbearia. Guarde o código e o link abaixo para acompanhar.'}
              </p>
              <div className="reference-box" aria-label="Código do agendamento">
                {created.reference}
                <button
                  type="button"
                  className="btn btn-sm btn-ghost btn-icon"
                  style={{ color: 'var(--gold-light)' }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(created.reference)
                  }}
                  aria-label="Copiar código"
                >
                  <Copy size={15} />
                </button>
              </div>

              <dl className="kv" style={{ textAlign: 'left', margin: '18px auto 6px', maxWidth: 440 }}>
                <dt>Barbearia</dt>
                <dd>{created.tenant_name}</dd>
                <dt>Serviço</dt>
                <dd>
                  {created.service_name} · {formatCents(created.price_cents)}
                </dd>
                <dt>Profissional</dt>
                <dd>{created.professional_name}</dd>
                <dt>Data e hora</dt>
                <dd>
                  {formatDate(created.start_at, created.timezone)} às {formatTime(created.start_at, created.timezone)}
                </dd>
                <dt>Cliente</dt>
                <dd>
                  {created.customer_name} · {created.customer_phone}
                </dd>
                {created.status ? (
                  <>
                    <dt>Status</dt>
                    <dd>{created.status === 'confirmed' ? 'Confirmado' : 'Aguardando confirmação'}</dd>
                  </>
                ) : null}
              </dl>

              <div className="card card-pad" style={{ background: '#fbfaf7', textAlign: 'left', marginTop: 16 }}>
                <div className="row between row-wrap" style={{ marginBottom: 8 }}>
                  <strong className="small">
                    <ShieldCheck size={14} style={{ display: 'inline', marginRight: 5 }} />
                    Link seguro para gerenciar seu agendamento
                  </strong>
                  <button type="button" className="btn btn-sm btn-outline" onClick={copyManageLink}>
                    {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Link copiado' : 'Copiar link'}
                  </button>
                </div>
                <input
                  className="input small"
                  readOnly
                  value={manageLink}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-label="Link de gerenciamento do agendamento"
                />
                <p className="hint" style={{ marginTop: 8 }}>
                  Este link é pessoal e permite consultar, editar dados e cancelar dentro do prazo configurado pela barbearia. Não o
                  compartilhe.
                </p>
              </div>

              <div className="row row-wrap" style={{ justifyContent: 'center', marginTop: 20 }}>
                <Link to={`/meus-agendamentos?token=${encodeURIComponent(created.manage_token)}`} className="btn btn-primary">
                  Gerenciar meu agendamento <ArrowRight size={16} />
                </Link>
                <Link to={`/b/${created.tenant_slug}`} className="btn btn-outline">
                  Fazer outro agendamento
                </Link>
              </div>
            </div>
          </div>
        ) : (
          <div className="booking-layout">
            <div className="card card-pad">
              <div className="row between row-wrap" style={{ marginBottom: 10 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: 16 }}>
                  Etapa {step} de 7 · {STEP_TITLES[step - 1]}
                </strong>
                <span className="small muted">Leva menos de 1 minuto</span>
              </div>
              <div className="steps" aria-hidden="true">
                {STEP_TITLES.map((title, index) => (
                  <span key={title} className={`step-dot ${index + 1 <= step ? 'done' : ''}`} />
                ))}
              </div>

              {step === 1 ? (
                <div>
                  <h2 style={{ fontSize: 22 }}>Qual serviço você deseja?</h2>
                  <p className="muted small" style={{ margin: '6px 0 16px' }}>
                    Escolha o serviço para ver os profissionais disponíveis.
                  </p>
                  {services.length === 0 ? (
                    <div className="alert alert-warning">
                      Nenhum serviço disponível para agendamento online no momento. Entre em contato com a barbearia.
                    </div>
                  ) : (
                    <div className="choice-grid" role="radiogroup" aria-label="Serviços disponíveis">
                      {services.map((service) => (
                        <button
                          key={service.id}
                          type="button"
                          role="radio"
                          aria-checked={serviceId === service.id}
                          className={`choice-card ${serviceId === service.id ? 'selected' : ''}`}
                          onClick={() => chooseService(service.id)}
                        >
                          <div className="row between" style={{ width: '100%' }}>
                            <strong>{service.name}</strong>
                            <span className="price nowrap">{formatCents(service.price_cents)}</span>
                          </div>
                          <span className="row" style={{ gap: 5 }}>
                            <Clock size={13} /> {service.duration_minutes} min
                            {service.category ? ` · ${service.category}` : ''}
                          </span>
                          {service.description ? <span>{service.description}</span> : null}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {step === 2 ? (
                <div>
                  <h2 style={{ fontSize: 22 }}>Com qual profissional?</h2>
                  <p className="muted small" style={{ margin: '6px 0 16px' }}>
                    Profissionais habilitados para <strong>{selectedService?.name}</strong>.
                  </p>
                  <div className="choice-grid" role="radiogroup" aria-label="Profissionais disponíveis">
                    {eligibleProfessionals.map((pro) => (
                      <button
                        key={pro.id}
                        type="button"
                        role="radio"
                        aria-checked={professionalId === pro.id}
                        className={`choice-card ${professionalId === pro.id ? 'selected' : ''}`}
                        onClick={() => chooseProfessional(pro.id)}
                      >
                        <div className="row" style={{ gap: 11 }}>
                          {pro.avatar_url ? (
                            <img src={pro.avatar_url} alt="" className="avatar" style={{ objectFit: 'cover' }} />
                          ) : (
                            <div className="avatar">
                              <UserRound size={16} />
                            </div>
                          )}
                          <div>
                            <strong style={{ display: 'block' }}>{pro.name}</strong>
                            {pro.bio ? <span>{pro.bio}</span> : <span>Profissional</span>}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {step === 3 ? (
                <div>
                  <h2 style={{ fontSize: 22 }}>Escolha o dia</h2>
                  <p className="muted small" style={{ margin: '6px 0 16px' }}>
                    Dias disponíveis nos próximos {Math.min(maxAdvance, 21)} dias. Atendimento em <strong>{timezone}</strong>.
                  </p>
                  {dayOptions.length === 0 ? (
                    <div className="alert alert-warning">Nenhum dia de atendimento configurado. Entre em contato com a barbearia.</div>
                  ) : (
                    <div className="row row-wrap" style={{ gap: 8 }} role="radiogroup" aria-label="Dias disponíveis">
                      {dayOptions.map((key) => {
                        const selected = date === key
                        return (
                          <button
                            key={key}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            aria-label={formatLongDateKey(key)}
                            className={`slot-btn ${selected ? 'selected' : ''}`}
                            style={{ minWidth: 72 }}
                            onClick={() => chooseDate(key)}
                          >
                            <span style={{ display: 'block', fontSize: 11, textTransform: 'uppercase', opacity: 0.75 }}>
                              {WEEKDAYS_SHORT[weekdayOfKey(key)]}
                            </span>
                            <span style={{ display: 'block' }}>{key.slice(8)}/{key.slice(5, 7)}</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                  <div className="divider" style={{ margin: '18px 0' }} />
                  <Field label="Ou escolha outra data" hint={`Entre ${formatDate(`${minDate}T12:00:00Z`, 'UTC')} e ${formatDate(`${maxDate}T12:00:00Z`, 'UTC')}`}>
                    <input
                      type="date"
                      className="input"
                      aria-label="Escolher outra data"
                      min={minDate}
                      max={maxDate}
                      value={date}
                      onChange={(e) => chooseDate(e.target.value)}
                      style={{ maxWidth: 220 }}
                    />
                  </Field>
                </div>
              ) : null}

              {step === 4 ? (
                <div>
                  <h2 style={{ fontSize: 22 }}>Horários disponíveis</h2>
                  <p className="muted small" style={{ margin: '6px 0 16px' }}>
                    <strong style={{ textTransform: 'capitalize' }}>{date ? formatLongDateKey(date) : ''}</strong> · {selectedProfessional?.name} ·{' '}
                    {selectedService?.name} ({selectedService?.duration_minutes} min)
                  </p>
                  {slotsLoading ? (
                    <div className="row small muted" style={{ padding: '18px 0' }}>
                      <Spinner /> Buscando horários livres...
                    </div>
                  ) : slotsError ? (
                    <ErrorBanner message={slotsError} onRetry={() => setSlotsReload((value) => value + 1)} />
                  ) : slots.length === 0 ? (
                    <div className="alert alert-warning" role="status">
                      Nenhum horário livre nesta data para este profissional. Escolha outro dia.
                    </div>
                  ) : (
                    <div className="slot-grid" role="radiogroup" aria-label="Horários disponíveis">
                      {slots.map((item) => (
                        <button
                          key={item.start_at}
                          type="button"
                          role="radio"
                          aria-checked={slot?.start_at === item.start_at}
                          className={`slot-btn ${slot?.start_at === item.start_at ? 'selected' : ''}`}
                          onClick={() => chooseSlot(item)}
                        >
                          {item.label || formatTime(item.start_at, timezone)}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="hint" style={{ marginTop: 14 }}>
                    <ShieldCheck size={13} style={{ display: 'inline', marginRight: 4 }} />
                    A disponibilidade é calculada em tempo real e o horário é reservado com exclusividade ao confirmar.
                  </p>
                </div>
              ) : null}

              {step === 5 ? (
                <form onSubmit={submitDetails} noValidate>
                  <h2 style={{ fontSize: 22 }}>Seus dados</h2>
                  <p className="muted small" style={{ margin: '6px 0 16px' }}>
                    Usamos estas informações apenas para confirmar e gerenciar seu atendimento.
                  </p>
                  {formError ? (
                    <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
                      {formError}
                    </div>
                  ) : null}
                  <div className="form-grid">
                    <Field label="Nome completo">
                      <input
                        className="input"
                        aria-label="Nome completo"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Como você quer ser chamado"
                        autoComplete="name"
                        required
                      />
                    </Field>
                    <Field label="Telefone / WhatsApp">
                      <input
                        className="input"
                        aria-label="Telefone / WhatsApp"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="(11) 99999-9999"
                        inputMode="tel"
                        autoComplete="tel"
                        required
                      />
                    </Field>
                    <Field label="E-mail (opcional)" className="span-2">
                      <input
                        type="email"
                        className="input"
                        aria-label="E-mail (opcional)"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="voce@email.com"
                        autoComplete="email"
                      />
                    </Field>
                    <Field label="Observações (opcional)" className="span-2">
                      <textarea
                        className="textarea"
                        aria-label="Observações (opcional)"
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Ex.: preferências, alergias, referência de corte"
                        maxLength={1000}
                      />
                    </Field>
                  </div>
                  <div className="stack" style={{ gap: 10, marginTop: 14 }}>
                    <label className="checkbox-row">
                      <input type="checkbox" checked={consentWhatsapp} onChange={(e) => setConsentWhatsapp(e.target.checked)} />
                      Autorizo contato por WhatsApp sobre este agendamento (confirmação, lembretes e alterações).
                    </label>
                    <label className="checkbox-row">
                      <input type="checkbox" checked={consentMarketing} onChange={(e) => setConsentMarketing(e.target.checked)} />
                      Quero receber promoções e novidades da barbearia (opcional).
                    </label>
                  </div>
                  <p className="hint" style={{ marginTop: 10 }}>
                    Ao continuar, você declara estar de acordo com o{' '}
                    <Link className="link" to="/privacidade" target="_blank">
                      aviso de privacidade e LGPD
                    </Link>{' '}
                    do BarbaFlow.
                  </p>
                  <div className="wizard-actions">
                    <button type="button" className="btn btn-outline" onClick={goBack}>
                      <ArrowLeft size={16} /> Voltar
                    </button>
                    <button type="submit" className="btn btn-primary">
                      Revisar agendamento <ArrowRight size={16} />
                    </button>
                  </div>
                </form>
              ) : null}

              {step === 6 ? (
                <div>
                  <h2 style={{ fontSize: 22 }}>Confirme os dados do agendamento</h2>
                  <p className="muted small" style={{ margin: '6px 0 16px' }}>
                    Revise as informações antes de reservar. Depois você receberá um código e um link para gerenciar.
                  </p>
                  {submitError ? (
                    <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
                      <div className="grow">{submitError}</div>
                      <button type="button" className="btn btn-sm btn-outline" onClick={pickAnotherSlot}>
                        Escolher outro horário
                      </button>
                    </div>
                  ) : null}
                  <dl className="kv">
                    <dt>Serviço</dt>
                    <dd>
                      {selectedService?.name} · {selectedService?.duration_minutes} min · {selectedService ? formatCents(selectedService.price_cents) : ''}
                    </dd>
                    <dt>Profissional</dt>
                    <dd>{selectedProfessional?.name}</dd>
                    <dt>Data e hora</dt>
                    <dd>
                      {date ? formatLongDateKey(date) : ''} · {slot ? slot.label || formatTime(slot.start_at, timezone) : ''}
                    </dd>
                    <dt>Cliente</dt>
                    <dd>
                      {name.trim()} · {phone.trim()}
                    </dd>
                    <dt>E-mail</dt>
                    <dd>{email.trim() || 'Não informado'}</dd>
                    {notes.trim() ? (
                      <>
                        <dt>Observações</dt>
                        <dd>{notes.trim()}</dd>
                      </>
                    ) : null}
                    <dt>Comunicação</dt>
                    <dd>
                      WhatsApp: {consentWhatsapp ? 'autorizado' : 'não autorizado'} · Marketing: {consentMarketing ? 'autorizado' : 'não autorizado'}
                    </dd>
                  </dl>
                  <div className="alert alert-info" style={{ marginTop: 16 }}>
                    Ao confirmar, você reserva este horário. O status inicial é{' '}
                    <strong>{tenant.booking_rules.auto_confirm_booking ? 'confirmado' : 'aguardando confirmação da barbearia'}</strong>.
                    Cancelamentos pelo cliente são permitidos até {tenant.booking_rules.cancellation_min_hours}h antes.
                  </div>
                  <div className="wizard-actions">
                    <button type="button" className="btn btn-outline" onClick={goBack} disabled={submitting}>
                      <ArrowLeft size={16} /> Voltar e editar
                    </button>
                    <button type="button" className="btn btn-primary" onClick={confirmBooking} disabled={submitting || !slot}>
                      {submitting ? <Spinner /> : <CheckCircle2 size={16} />} Confirmar agendamento
                    </button>
                  </div>
                </div>
              ) : null}

              {step >= 1 && step <= 4 ? (
                <div className="wizard-actions">
                  <button type="button" className="btn btn-outline" onClick={goBack} disabled={step === 1}>
                    <ArrowLeft size={16} /> Voltar
                  </button>
                  {step < 4 ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={goNext}
                      disabled={
                        (step === 1 && !serviceId) || (step === 2 && !professionalId) || (step === 3 && !date)
                      }
                    >
                      Continuar <ArrowRight size={16} />
                    </button>
                  ) : slots.length > 0 && !slotsLoading ? (
                    <span className="small muted">Selecione um horário para continuar</span>
                  ) : null}
                </div>
              ) : null}
            </div>

            <aside className="summary-card" aria-label="Resumo do agendamento">
              <div className="card-title" style={{ marginBottom: 12 }}>
                <Scissors size={16} style={{ display: 'inline', marginRight: 6 }} />
                Resumo do agendamento
              </div>
              <div className="summary-line">
                <span>Barbearia</span>
                <strong>{tenant.name}</strong>
              </div>
              <div className="summary-line">
                <span>Serviço</span>
                <strong>{selectedService ? selectedService.name : 'Não escolhido'}</strong>
              </div>
              <div className="summary-line">
                <span>Profissional</span>
                <strong>{selectedProfessional ? selectedProfessional.name : 'Não escolhido'}</strong>
              </div>
              <div className="summary-line">
                <span>Data</span>
                <strong style={{ textTransform: 'capitalize' }}>{date ? formatLongDateKey(date) : 'Não escolhida'}</strong>
              </div>
              <div className="summary-line">
                <span>Horário</span>
                <strong>{slot ? slot.label || formatTime(slot.start_at, timezone) : 'Não escolhido'}</strong>
              </div>
              <div className="summary-line">
                <span>Duração</span>
                <strong>{selectedService ? `${selectedService.duration_minutes} min` : '—'}</strong>
              </div>
              <div className="summary-total">
                <span>Total</span>
                <span>{selectedService ? formatCents(selectedService.price_cents) : '—'}</span>
              </div>
              <p className="hint" style={{ marginTop: 12 }}>
                O pagamento é realizado presencialmente na barbearia. Nenhuma cobrança é feita online.
              </p>

              <div className="divider" style={{ margin: '16px 0 12px' }} />
              <div className="small muted" style={{ fontWeight: 600, marginBottom: 6 }}>
                Horários de funcionamento
              </div>
              <div className="stack" style={{ gap: 4 }}>
                {WEEKDAYS.map((label, weekday) => {
                  const hour = tenant.business_hours.find((h) => h.weekday === weekday)
                  return (
                    <div className="row between small" key={label}>
                      <span className="muted">{label}</span>
                      <span>{hour?.is_open && hour.open_time && hour.close_time ? `${hour.open_time} – ${hour.close_time}` : 'Fechado'}</span>
                    </div>
                  )
                })}
              </div>
              <div className="row small muted" style={{ marginTop: 12, gap: 6 }}>
                <CalendarDays size={14} /> Agenda protegida e dados isolados por barbearia
              </div>
            </aside>
          </div>
        )}

        <footer className="row row-wrap between small muted" style={{ marginTop: 26, gap: 10 }}>
          <span>
            © {new Date().getFullYear()} {tenant.name} · Powered by{' '}
            <Link className="link" to="/">
              BarbaFlow
            </Link>
          </span>
          <span className="row" style={{ gap: 12 }}>
            <Link className="link" to="/privacidade">
              Privacidade e LGPD
            </Link>
            <Link className="link" to="/meus-agendamentos">
              Consultar agendamento
            </Link>
          </span>
        </footer>
      </div>
    </div>
  )
}
