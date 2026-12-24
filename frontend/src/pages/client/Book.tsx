import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock,
  MapPin,
  Search,
  UserRound,
} from 'lucide-react'
import { ApiError, api, errorMessage } from '../../lib/api'
import type {
  AvailabilityResponse,
  AvailabilitySlot,
  ClientAppointment,
  PublicTenant,
  PublicTenantSummary,
} from '../../lib/types'
import {
  WEEKDAYS_SHORT,
  addDaysKey,
  formatCents,
  formatDate,
  formatLongDateKey,
  formatTime,
  initials,
  todayKey,
  weekdayOfKey,
} from '../../lib/format'
import { ErrorBanner, Field, LoadingBlock, Spinner } from '../../components/ui'

type Step = 'service' | 'professional' | 'date' | 'time' | 'confirm' | 'done'

const STEP_ORDER: { key: Step; label: string }[] = [
  { key: 'service', label: 'Serviço' },
  { key: 'professional', label: 'Profissional' },
  { key: 'date', label: 'Data' },
  { key: 'time', label: 'Horário' },
  { key: 'confirm', label: 'Confirmação' },
]

export function ClientBook() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const slugParam = (searchParams.get('barbearia') || '').trim().toLowerCase()

  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [shops, setShops] = useState<PublicTenantSummary[] | null>(null)
  const [shopsError, setShopsError] = useState('')
  const [shopsLoading, setShopsLoading] = useState(false)
  const [tenantLoading, setTenantLoading] = useState(false)

  const [tenant, setTenant] = useState<PublicTenant | null>(null)
  const [step, setStep] = useState<Step>('service')
  const [serviceId, setServiceId] = useState<number | null>(null)
  const [professionalId, setProfessionalId] = useState<number | null>(null)
  const [date, setDate] = useState('')
  const [slot, setSlot] = useState<AvailabilitySlot | null>(null)
  const [notes, setNotes] = useState('')
  const [slots, setSlots] = useState<AvailabilitySlot[]>([])
  const [slotsLoading, setSlotsLoading] = useState(false)
  const [slotsError, setSlotsError] = useState('')
  const [slotsReload, setSlotsReload] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [created, setCreated] = useState<ClientAppointment | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (slugParam) return
    let cancelled = false
    setShopsLoading(true)
    setShopsError('')
    const params = new URLSearchParams({ limit: '30' })
    if (search) params.set('search', search)
    api<PublicTenantSummary[]>(`/public/tenants?${params.toString()}`, { auth: false })
      .then((list) => {
        if (!cancelled) setShops(list)
      })
      .catch((err) => {
        if (!cancelled) setShopsError(errorMessage(err))
      })
      .finally(() => {
        if (!cancelled) setShopsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [search, slugParam])

  const resetBookingState = () => {
    setStep('service')
    setServiceId(null)
    setProfessionalId(null)
    setDate('')
    setSlot(null)
    setNotes('')
    setSlots([])
    setSubmitError('')
    setCreated(null)
  }

  const loadTenant = useCallback(async (slug: string) => {
    setTenantLoading(true)
    setShopsError('')
    try {
      const data = await api<PublicTenant>(`/public/tenants/${encodeURIComponent(slug)}`, { auth: false })
      setTenant(data)
      resetBookingState()
      if (data.booking_rules.auto_confirm_booking) setStep('service')
    } catch (err) {
      setTenant(null)
      if (err instanceof ApiError && err.status === 404) {
        setShopsError('Barbearia não encontrada ou indisponível para agendamento online.')
      } else {
        setShopsError(errorMessage(err))
      }
      setSearchParams({}, { replace: true })
    } finally {
      setTenantLoading(false)
    }
  }, [setSearchParams])

  useEffect(() => {
    if (!slugParam) {
      setTenant(null)
      setCreated(null)
      return
    }
    setTenant(null)
    setShopsError('')
    void loadTenant(slugParam)
  }, [slugParam, loadTenant])

  const chooseShop = (shop: PublicTenantSummary) => {
    setShopsError('')
    setSearchParams({ barbearia: shop.slug }, { replace: false })
  }

  const changeShop = () => {
    setTenant(null)
    setCreated(null)
    setShopsError('')
    setSearchParams({}, { replace: true })
  }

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
    if (!tenant || step !== 'time' || !serviceId || !professionalId || !date) return
    let cancelled = false
    setSlotsLoading(true)
    setSlotsError('')
    setSlots([])
    const params = new URLSearchParams({
      service_id: String(serviceId),
      professional_id: String(professionalId),
      date,
    })
    api<AvailabilityResponse>(`/public/tenants/${encodeURIComponent(tenant.slug)}/availability?${params.toString()}`, { auth: false })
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
  }, [tenant, step, serviceId, professionalId, date, slotsReload])

  const confirmBooking = async () => {
    if (!tenant || !serviceId || !professionalId || !slot) return
    setSubmitting(true)
    setSubmitError('')
    try {
      const result = await api<ClientAppointment>('/client/appointments', {
        method: 'POST',
        body: {
          tenant_slug: tenant.slug,
          service_id: serviceId,
          professional_id: professionalId,
          start_at: slot.start_at,
          notes: notes.trim() || null,
        },
      })
      setCreated(result)
      setStep('done')
      window.dispatchEvent(new CustomEvent('barbaflow:notifications-changed'))
    } catch (err) {
      setSubmitError(errorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const goBack = () => {
    setSubmitError('')
    if (step === 'service') changeShop()
    else if (step === 'professional') setStep('service')
    else if (step === 'date') setStep('professional')
    else if (step === 'time') setStep('date')
    else if (step === 'confirm') setStep('time')
  }

  const stepIndex = STEP_ORDER.findIndex((item) => item.key === step)

  if (tenantLoading) {
    return (
      <div>
        <h1 style={{ fontSize: 26, marginBottom: 14 }}>Agendar atendimento</h1>
        <LoadingBlock label="Carregando barbearia..." />
      </div>
    )
  }

  if (!tenant) {
    return (
      <div>
        <h1 style={{ fontSize: 26, marginBottom: 6 }}>Agendar atendimento</h1>
        <p className="muted small" style={{ marginBottom: 18 }}>
          Encontre uma barbearia, escolha o serviço e reserve seu horário. O pagamento é feito presencialmente na barbearia.
        </p>

        {shopsError ? <ErrorBanner message={shopsError} onRetry={() => void loadTenant(slugParam)} /> : null}

        <div className="card card-pad" style={{ marginBottom: 18 }}>
          <Field label="Buscar barbearia" hint="Busque por nome, slug ou cidade">
            <div className="input-group">
              <Search size={16} style={{ color: 'var(--text-soft)' }} />
              <input
                className="input"
                aria-label="Buscar barbearias"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Ex.: Barbearia Central ou São Paulo"
              />
            </div>
          </Field>
        </div>

        {shopsLoading && !shops ? (
          <LoadingBlock label="Buscando barbearias..." />
        ) : shops && shops.length > 0 ? (
          <div className="choice-grid" data-testid="shop-list">
            {shops.map((shop) => (
              <button key={shop.slug} type="button" className="choice-card" onClick={() => chooseShop(shop)}>
                <div className="row" style={{ gap: 11, width: '100%' }}>
                  {shop.logo_url ? (
                    <img src={shop.logo_url} alt="" className="avatar" style={{ objectFit: 'cover' }} />
                  ) : (
                    <div className="avatar">{initials(shop.name)}</div>
                  )}
                  <div className="grow" style={{ textAlign: 'left' }}>
                    <strong>{shop.name}</strong>
                    <span className="row" style={{ gap: 4 }}>
                      <MapPin size={12} /> {[shop.city, shop.state].filter(Boolean).join(' · ') || `/b/${shop.slug}`}
                    </span>
                    {shop.description ? <span>{shop.description}</span> : null}
                  </div>
                  <ArrowRight size={16} />
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="card card-pad">
            <strong>Nenhuma barbearia encontrada</strong>
            <p className="small muted" style={{ marginTop: 4 }}>
              {search ? `Não encontramos barbearias para "${search}". Tente outro termo.` : 'Ainda não há barbearias com agendamento online ativo.'}
            </p>
          </div>
        )}
      </div>
    )
  }

  const addressLine = [tenant.address, tenant.city, tenant.state].filter(Boolean).join(' · ')

  if (step === 'done' && created) {
    return (
      <div className="card card-pad" data-testid="client-booking-success">
        <div className="success-screen">
          <div className="success-icon"><CheckCircle2 size={34} /></div>
          <h1 style={{ fontSize: 26 }}>Agendamento solicitado com sucesso!</h1>
          <p className="muted" style={{ marginTop: 8 }}>
            {created.status === 'confirmed'
              ? 'Seu horário está confirmado. Acompanhe os detalhes e possíveis alterações pela sua conta.'
              : 'Seu horário foi reservado e aguarda a confirmação da barbearia. Você será avisado pela central de notificações.'}
          </p>
          <div className="reference-box" aria-label="Código do agendamento">{created.reference}</div>
          <dl className="kv" style={{ textAlign: 'left', margin: '18px auto 6px', maxWidth: 460 }}>
            <dt>Barbearia</dt>
            <dd>{created.tenant_name}</dd>
            <dt>Serviço</dt>
            <dd>{created.service_name} · {formatCents(created.price_cents)}</dd>
            <dt>Profissional</dt>
            <dd>{created.professional_name}</dd>
            <dt>Data e hora</dt>
            <dd>{formatDate(created.start_at, created.timezone)} às {formatTime(created.start_at, created.timezone)}</dd>
            <dt>Status</dt>
            <dd>{created.status === 'confirmed' ? 'Confirmado' : 'Aguardando confirmação'}</dd>
            {created.notes ? (
              <>
                <dt>Observações</dt>
                <dd>{created.notes}</dd>
              </>
            ) : null}
          </dl>
          <div className="row row-wrap" style={{ justifyContent: 'center', marginTop: 20 }}>
            <Link to="/cliente" className="btn btn-primary">Ver meus agendamentos <ArrowRight size={16} /></Link>
            <Link to="/cliente/notificacoes" className="btn btn-outline">Ver notificações</Link>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                resetBookingState()
                setStep('service')
              }}
            >
              Agendar outro horário
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div>
      <div className="row between row-wrap" style={{ marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 26 }}>Agendar em {tenant.name}</h1>
          <p className="small muted" style={{ marginTop: 4 }}>
            {addressLine || tenant.description || 'Agende seu horário online em poucos passos.'}
            {tenant.phone ? ` · ${tenant.phone}` : ''}
          </p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={changeShop}>
          <Search size={14} /> Trocar barbearia
        </button>
      </div>

      <div className="booking-layout">
        <div className="card card-pad">
          <div className="row between row-wrap" style={{ marginBottom: 10 }}>
            <strong style={{ fontFamily: 'var(--font-display)', fontSize: 16 }}>
              Etapa {stepIndex + 1} de {STEP_ORDER.length} · {STEP_ORDER[stepIndex]?.label}
            </strong>
            <span className="small muted">{tenant.name}</span>
          </div>
          <div className="steps" aria-hidden="true">
            {STEP_ORDER.map((item, index) => (
              <span key={item.key} className={`step-dot ${index <= stepIndex ? 'done' : ''}`} />
            ))}
          </div>

          {step === 'service' ? (
            <div>
              <h2 style={{ fontSize: 22 }}>Qual serviço você deseja?</h2>
              <p className="muted small" style={{ margin: '6px 0 16px' }}>Escolha o serviço para ver os profissionais disponíveis.</p>
              {services.length === 0 ? (
                <div className="alert alert-warning">Nenhum serviço disponível para agendamento online no momento. Entre em contato com a barbearia.</div>
              ) : (
                <div className="choice-grid" role="radiogroup" aria-label="Serviços disponíveis">
                  {services.map((service) => (
                    <button
                      key={service.id}
                      type="button"
                      role="radio"
                      aria-checked={serviceId === service.id}
                      className={`choice-card ${serviceId === service.id ? 'selected' : ''}`}
                      onClick={() => {
                        setServiceId(service.id)
                        setProfessionalId(null)
                        setSlot(null)
                        setDate('')
                      }}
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

          {step === 'professional' ? (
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
                    onClick={() => {
                      setProfessionalId(pro.id)
                      setSlot(null)
                      setDate('')
                    }}
                  >
                    <div className="row" style={{ gap: 11 }}>
                      {pro.avatar_url ? (
                        <img src={pro.avatar_url} alt="" className="avatar" style={{ objectFit: 'cover' }} />
                      ) : (
                        <div className="avatar"><UserRound size={16} /></div>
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

          {step === 'date' ? (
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
                        onClick={() => {
                          setDate(key)
                          setSlot(null)
                        }}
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
                  onChange={(e) => {
                    setDate(e.target.value)
                    setSlot(null)
                  }}
                  style={{ maxWidth: 220 }}
                />
              </Field>
            </div>
          ) : null}

          {step === 'time' ? (
            <div>
              <h2 style={{ fontSize: 22 }}>Horários disponíveis</h2>
              <p className="muted small" style={{ margin: '6px 0 16px' }}>
                <strong style={{ textTransform: 'capitalize' }}>{date ? formatLongDateKey(date) : ''}</strong> · {selectedProfessional?.name} ·{' '}
                {selectedService?.name} ({selectedService?.duration_minutes} min)
              </p>
              {slotsLoading ? (
                <div className="row small muted" style={{ padding: '18px 0' }}><Spinner /> Buscando horários livres...</div>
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
                      onClick={() => {
                        setSlot(item)
                        setSubmitError('')
                      }}
                    >
                      {item.label || formatTime(item.start_at, timezone)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : null}

          {step === 'confirm' ? (
            <div>
              <h2 style={{ fontSize: 22 }}>Confirme os dados do agendamento</h2>
              <p className="muted small" style={{ margin: '6px 0 16px' }}>
                Revise as informações antes de reservar. O agendamento fica vinculado à sua conta e você recebe um aviso de confirmação.
              </p>
              {submitError ? (
                <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
                  <div className="grow">{submitError}</div>
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setStep('time')}>
                    Escolher outro horário
                  </button>
                </div>
              ) : null}
              <dl className="kv">
                <dt>Barbearia</dt>
                <dd>{tenant.name}</dd>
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
              </dl>
              <div style={{ marginTop: 14 }}>
                <Field label="Observações (opcional)">
                  <textarea
                    className="textarea"
                    aria-label="Observações (opcional)"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Ex.: preferências, referência de corte"
                    maxLength={1000}
                  />
                </Field>
              </div>
              <div className="alert alert-info" style={{ marginTop: 14 }}>
                Status inicial: <strong>{tenant.booking_rules.auto_confirm_booking ? 'confirmado' : 'aguardando confirmação da barbearia'}</strong>.
                Cancelamentos e alterações pelo cliente são permitidos até {tenant.booking_rules.cancellation_min_hours}h antes
                {tenant.booking_rules.allow_customer_cancel ? '' : ' (desabilitados nesta barbearia)'}. O pagamento é presencial, na barbearia.
              </div>
              <div className="wizard-actions">
                <button type="button" className="btn btn-outline" onClick={goBack} disabled={submitting}>
                  <ArrowLeft size={16} /> Voltar
                </button>
                <button type="button" className="btn btn-primary" onClick={confirmBooking} disabled={submitting || !slot}>
                  {submitting ? <Spinner /> : <CheckCircle2 size={16} />} Confirmar agendamento
                </button>
              </div>
            </div>
          ) : null}

          {step !== 'confirm' ? (
            <div className="wizard-actions">
              <button type="button" className="btn btn-outline" onClick={goBack}>
                <ArrowLeft size={16} /> Voltar
              </button>
              {step === 'service' ? (
                <button type="button" className="btn btn-primary" disabled={!serviceId} onClick={() => setStep('professional')}>
                  Continuar <ArrowRight size={16} />
                </button>
              ) : step === 'professional' ? (
                <button type="button" className="btn btn-primary" disabled={!professionalId} onClick={() => setStep('date')}>
                  Continuar <ArrowRight size={16} />
                </button>
              ) : step === 'date' ? (
                <button type="button" className="btn btn-primary" disabled={!date} onClick={() => setStep('time')}>
                  Continuar <ArrowRight size={16} />
                </button>
              ) : (
                <button type="button" className="btn btn-primary" disabled={!slot} onClick={() => setStep('confirm')}>
                  Revisar agendamento <ArrowRight size={16} />
                </button>
              )}
            </div>
          ) : null}
        </div>

        <aside className="summary-card" aria-label="Resumo do agendamento">
          <div className="card-title" style={{ marginBottom: 12 }}>Resumo do agendamento</div>
          <div className="summary-line"><span>Barbearia</span><strong>{tenant.name}</strong></div>
          <div className="summary-line"><span>Serviço</span><strong>{selectedService ? selectedService.name : 'Não escolhido'}</strong></div>
          <div className="summary-line"><span>Profissional</span><strong>{selectedProfessional ? selectedProfessional.name : 'Não escolhido'}</strong></div>
          <div className="summary-line">
            <span>Data</span>
            <strong style={{ textTransform: 'capitalize' }}>{date ? formatLongDateKey(date) : 'Não escolhida'}</strong>
          </div>
          <div className="summary-line">
            <span>Horário</span>
            <strong>{slot ? slot.label || formatTime(slot.start_at, timezone) : 'Não escolhido'}</strong>
          </div>
          <div className="summary-total">
            <span>Total</span>
            <span>{selectedService ? formatCents(selectedService.price_cents) : '—'}</span>
          </div>
          <p className="hint" style={{ marginTop: 12 }}>
            O pagamento é realizado presencialmente na barbearia. Nenhuma cobrança é feita online.
          </p>
          <div className="row small muted" style={{ marginTop: 12, gap: 6 }}>
            <CalendarDays size={14} /> Agenda protegida e dados isolados por barbearia
          </div>
          <div className="row small muted" style={{ marginTop: 8, gap: 6 }}>
            <Link to="/cliente" className="link">Voltar para meus agendamentos</Link>
          </div>
        </aside>
      </div>

      <div className="row small muted" style={{ marginTop: 18 }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/cliente')}>
          <ArrowLeft size={14} /> Meus agendamentos
        </button>
      </div>
    </div>
  )
}
