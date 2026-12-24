import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Building2, KeyRound, Save, Settings2, UserRound } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import type { Barbershop, BookingRules } from '../../lib/types'
import { useTenant } from '../../lib/tenant'
import { useAuth } from '../../context/AuthContext'
import { ErrorBanner, Field, LoadingBlock, PageHeader, Spinner } from '../../components/ui'
import { useToast } from '../../context/ToastContext'

interface ShopForm {
  name: string
  slug: string
  description: string
  phone: string
  whatsapp: string
  email: string
  address: string
  city: string
  state: string
  postal_code: string
  timezone: string
  logo_url: string
}

const TIMEZONES = [
  'America/Sao_Paulo',
  'America/Bahia',
  'America/Fortaleza',
  'America/Recife',
  'America/Maceio',
  'America/Belem',
  'America/Manaus',
  'America/Cuiaba',
  'America/Campo_Grande',
  'America/Porto_Velho',
  'America/Boa_Vista',
  'America/Rio_Branco',
]

export function BarberSettings() {
  const { tenantId, role } = useTenant()
  const { user, refreshMe } = useAuth()
  const canWrite = role !== 'barber'
  const toast = useToast()

  const [shop, setShop] = useState<Barbershop | null>(null)
  const [form, setForm] = useState<ShopForm | null>(null)
  const [rules, setRules] = useState<BookingRules | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [savingShop, setSavingShop] = useState(false)
  const [shopError, setShopError] = useState('')

  const [profileName, setProfileName] = useState(user?.name || '')
  const [profilePhone, setProfilePhone] = useState(user?.phone || '')
  const [savingProfile, setSavingProfile] = useState(false)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)
  const [passwordError, setPasswordError] = useState('')

  const applyShop = (data: Barbershop) => {
    setShop(data)
    setRules(data.booking_rules)
    setForm({
      name: data.name,
      slug: data.slug,
      description: data.description || '',
      phone: data.phone || '',
      whatsapp: data.whatsapp || '',
      email: data.email || '',
      address: data.address || '',
      city: data.city || '',
      state: data.state || '',
      postal_code: data.postal_code || '',
      timezone: data.timezone,
      logo_url: data.logo_url || '',
    })
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      applyShop(await api<Barbershop>('/barber/barbershop', { tenantId }))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [tenantId])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setProfileName(user?.name || '')
    setProfilePhone(user?.phone || '')
  }, [user])

  const saveShop = async (event: FormEvent) => {
    event.preventDefault()
    if (!form || !rules) return
    setShopError('')
    setSavingShop(true)
    try {
      const payload = {
        name: form.name.trim(),
        slug: form.slug.trim(),
        description: form.description.trim() || null,
        phone: form.phone.trim() || null,
        whatsapp: form.whatsapp.trim() || null,
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        city: form.city.trim() || null,
        state: form.state.trim().toUpperCase() || null,
        postal_code: form.postal_code.trim() || null,
        timezone: form.timezone.trim(),
        logo_url: form.logo_url.trim() || null,
        booking_rules: rules,
      }
      const updated = await api<Barbershop>('/barber/barbershop', { method: 'PATCH', tenantId, body: payload })
      applyShop(updated)
      toast.success('Configurações da barbearia salvas')
    } catch (err) {
      setShopError(errorMessage(err))
    } finally {
      setSavingShop(false)
    }
  }

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault()
    setSavingProfile(true)
    try {
      await api('/auth/me', { method: 'PATCH', body: { name: profileName.trim(), phone: profilePhone.trim() || null } })
      await refreshMe()
      toast.success('Perfil atualizado')
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSavingProfile(false)
    }
  }

  const changePassword = async (event: FormEvent) => {
    event.preventDefault()
    setPasswordError('')
    if (newPassword !== confirmPassword) {
      setPasswordError('A nova senha e a confirmação não coincidem')
      return
    }
    setSavingPassword(true)
    try {
      await api('/auth/change-password', {
        method: 'POST',
        body: { current_password: currentPassword, new_password: newPassword },
      })
      toast.success('Senha alterada com sucesso')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setPasswordError(errorMessage(err))
    } finally {
      setSavingPassword(false)
    }
  }

  if (loading || !form || !rules || !shop) {
    return (
      <div>
        <PageHeader title="Configurações" subtitle="Dados da barbearia, regras de agendamento e segurança da conta." />
        {error ? <ErrorBanner message={error} onRetry={load} /> : <LoadingBlock />}
      </div>
    )
  }

  return (
    <div>
      <PageHeader title="Configurações" subtitle="Dados da barbearia, regras de agendamento e segurança da conta." />

      <div className="stack" style={{ gap: 20 }}>
        <form className="card card-pad stack" onSubmit={saveShop} style={{ gap: 16 }}>
          <div className="card-head" style={{ marginBottom: 0 }}>
            <div>
              <div className="card-title row" style={{ gap: 7 }}>
                <Building2 size={17} /> Dados da barbearia
              </div>
              <div className="small muted">Aparecem no painel e na sua página pública de agendamento.</div>
            </div>
            {canWrite ? (
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingShop}>
                {savingShop ? <Spinner /> : <Save size={14} />} Salvar
              </button>
            ) : null}
          </div>
          {shopError ? <div className="alert alert-error" role="alert">{shopError}</div> : null}
          <div className="form-grid">
            <Field label="Nome da barbearia">
              <input className="input" value={form.name} disabled={!canWrite} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Slug da página pública" hint={`Sua página: /b/${form.slug}`}>
              <input
                className="input"
                value={form.slug}
                disabled={!canWrite}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                required
              />
            </Field>
            <Field label="Descrição" className="span-2">
              <textarea className="textarea" value={form.description} disabled={!canWrite} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Conte em poucas palavras o diferencial da sua barbearia" />
            </Field>
            <Field label="Telefone">
              <input className="input" value={form.phone} disabled={!canWrite} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(11) 3333-4444" />
            </Field>
            <Field label="WhatsApp">
              <input className="input" value={form.whatsapp} disabled={!canWrite} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} placeholder="(11) 99999-9999" />
            </Field>
            <Field label="E-mail">
              <input type="email" className="input" value={form.email} disabled={!canWrite} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="contato@barbearia.com" />
            </Field>
            <Field label="URL do logotipo">
              <input className="input" value={form.logo_url} disabled={!canWrite} onChange={(e) => setForm({ ...form, logo_url: e.target.value })} placeholder="https://..." />
            </Field>
            <Field label="Endereço">
              <input className="input" value={form.address} disabled={!canWrite} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="Rua, número, bairro" />
            </Field>
            <Field label="Cidade">
              <input className="input" value={form.city} disabled={!canWrite} onChange={(e) => setForm({ ...form, city: e.target.value })} />
            </Field>
            <Field label="UF">
              <input className="input" maxLength={2} value={form.state} disabled={!canWrite} onChange={(e) => setForm({ ...form, state: e.target.value.toUpperCase() })} placeholder="SP" />
            </Field>
            <Field label="CEP">
              <input className="input" value={form.postal_code} disabled={!canWrite} onChange={(e) => setForm({ ...form, postal_code: e.target.value })} placeholder="00000-000" />
            </Field>
            <Field label="Fuso horário" hint="Use o identificador IANA, ex.: America/Sao_Paulo">
              <input className="input" list="tz-list" value={form.timezone} disabled={!canWrite} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
              <datalist id="tz-list">
                {TIMEZONES.map((tz) => (
                  <option key={tz} value={tz} />
                ))}
              </datalist>
            </Field>
          </div>

          <div className="divider" />
          <div>
            <div className="card-title row" style={{ gap: 7 }}>
              <Settings2 size={17} /> Regras de agendamento online
            </div>
            <div className="small muted" style={{ marginBottom: 12 }}>
              Aplicadas tanto à página pública quanto aos agendamentos feitos no painel.
            </div>
            <div className="form-grid">
              <Field label="Antecedência mínima (minutos)">
                <input type="number" min={0} max={10080} className="input" disabled={!canWrite} value={rules.booking_min_advance_minutes} onChange={(e) => setRules({ ...rules, booking_min_advance_minutes: Number(e.target.value) })} />
              </Field>
              <Field label="Antecedência máxima (dias)">
                <input type="number" min={1} max={365} className="input" disabled={!canWrite} value={rules.booking_max_advance_days} onChange={(e) => setRules({ ...rules, booking_max_advance_days: Number(e.target.value) })} />
              </Field>
              <Field label="Cancelamento pelo cliente (horas antes)">
                <input type="number" min={0} max={720} className="input" disabled={!canWrite} value={rules.cancellation_min_hours} onChange={(e) => setRules({ ...rules, cancellation_min_hours: Number(e.target.value) })} />
              </Field>
              <Field label="Intervalo entre horários (minutos)">
                <input type="number" min={5} max={120} className="input" disabled={!canWrite} value={rules.slot_step_minutes} onChange={(e) => setRules({ ...rules, slot_step_minutes: Number(e.target.value) })} />
              </Field>
              <label className="checkbox-row span-2">
                <input type="checkbox" disabled={!canWrite} checked={rules.auto_confirm_booking} onChange={(e) => setRules({ ...rules, auto_confirm_booking: e.target.checked })} />
                Confirmar agendamentos públicos automaticamente (se desmarcado, ficam aguardando sua confirmação)
              </label>
              <label className="checkbox-row span-2">
                <input type="checkbox" disabled={!canWrite} checked={rules.allow_customer_cancel} onChange={(e) => setRules({ ...rules, allow_customer_cancel: e.target.checked })} />
                Permitir que o cliente cancele o próprio agendamento dentro do prazo
              </label>
            </div>
          </div>
        </form>

        <div className="grid grid-2">
          <form className="card card-pad stack" onSubmit={saveProfile} style={{ gap: 14 }}>
            <div>
              <div className="card-title row" style={{ gap: 7 }}>
                <UserRound size={17} /> Meu perfil
              </div>
              <div className="small muted">{user?.email}</div>
            </div>
            <Field label="Nome">
              <input className="input" value={profileName} onChange={(e) => setProfileName(e.target.value)} required />
            </Field>
            <Field label="Telefone">
              <input className="input" value={profilePhone} onChange={(e) => setProfilePhone(e.target.value)} placeholder="(11) 99999-9999" />
            </Field>
            <button type="submit" className="btn btn-outline" disabled={savingProfile} style={{ alignSelf: 'flex-start' }}>
              {savingProfile ? <Spinner /> : <Save size={15} />} Salvar perfil
            </button>
          </form>

          <form className="card card-pad stack" onSubmit={changePassword} style={{ gap: 14 }}>
            <div>
              <div className="card-title row" style={{ gap: 7 }}>
                <KeyRound size={17} /> Alterar senha
              </div>
              <div className="small muted">Mínimo de 8 caracteres, com maiúscula, minúscula, número e caractere especial.</div>
            </div>
            {passwordError ? <div className="alert alert-error" role="alert">{passwordError}</div> : null}
            <Field label="Senha atual">
              <input type="password" className="input" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
            </Field>
            <Field label="Nova senha">
              <input type="password" className="input" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
            </Field>
            <Field label="Confirmar nova senha">
              <input type="password" className="input" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
            </Field>
            <button type="submit" className="btn btn-outline" disabled={savingPassword} style={{ alignSelf: 'flex-start' }}>
              {savingPassword ? <Spinner /> : <KeyRound size={15} />} Alterar senha
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
