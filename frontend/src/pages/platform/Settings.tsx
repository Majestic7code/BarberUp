import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { AtSign, Braces, Save, Settings2 } from 'lucide-react'
import { api, errorMessage } from '../../lib/api'
import { ErrorBanner, Field, LoadingBlock, PageHeader, Spinner } from '../../components/ui'
import { useToast } from '../../context/ToastContext'

interface PlatformSettingsData {
  platform_name: string
  support_email: string | null
  defaults: Record<string, unknown>
}

export function PlatformSettings() {
  const toast = useToast()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [platformName, setPlatformName] = useState('BarbaFlow')
  const [supportEmail, setSupportEmail] = useState('')
  const [defaultsText, setDefaultsText] = useState('{}')
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  const apply = (data: PlatformSettingsData) => {
    setPlatformName(data.platform_name || 'BarbaFlow')
    setSupportEmail(data.support_email || '')
    setDefaultsText(JSON.stringify(data.defaults || {}, null, 2))
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      apply(await api<PlatformSettingsData>('/platform/settings'))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setFormError('')
    let parsed: unknown
    try {
      parsed = JSON.parse(defaultsText || '{}')
    } catch {
      setFormError('Os padrões precisam ser um JSON válido.')
      return
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setFormError('Os padrões precisam ser um objeto JSON (chave: valor).')
      return
    }
    setSaving(true)
    try {
      const updated = await api<PlatformSettingsData>('/platform/settings', {
        method: 'PUT',
        body: {
          platform_name: platformName.trim() || 'BarbaFlow',
          support_email: supportEmail.trim() || null,
          defaults: parsed,
        },
      })
      apply(updated)
      toast.success('Configurações da plataforma salvas')
    } catch (err) {
      setFormError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div>
        <PageHeader title="Configurações da plataforma" subtitle="Identidade, contato de suporte e padrões globais." />
        {error ? <ErrorBanner message={error} onRetry={load} /> : <LoadingBlock />}
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="Configurações da plataforma"
        subtitle="Identidade, contato de suporte e padrões globais aplicados a novas barbearias."
      />

      {error ? <ErrorBanner message={error} onRetry={load} /> : null}

      <form className="card card-pad stack" onSubmit={submit} style={{ gap: 16, maxWidth: 760 }}>
        <div>
          <div className="card-title row" style={{ gap: 7 }}>
            <Settings2 size={17} /> Identidade e suporte
          </div>
          <div className="small muted">Informações exibidas nas comunicações e telas administrativas.</div>
        </div>
        {formError ? <div className="alert alert-error" role="alert">{formError}</div> : null}

        <div className="form-grid">
          <Field label="Nome da plataforma">
            <input className="input" value={platformName} onChange={(e) => setPlatformName(e.target.value)} required maxLength={80} />
          </Field>
          <Field label="E-mail de suporte">
            <input
              type="email"
              className="input"
              value={supportEmail}
              onChange={(e) => setSupportEmail(e.target.value)}
              placeholder="suporte@barbaflow.com"
            />
          </Field>
        </div>

        <div className="divider" />

        <div>
          <div className="card-title row" style={{ gap: 7 }}>
            <Braces size={17} /> Padrões globais (JSON)
          </div>
          <div className="small muted" style={{ marginBottom: 10 }}>
            Objeto JSON com valores padrão para novas barbearias e comunicações. Ex.: {'{"trial_days": 7, "timezone": "America/Sao_Paulo"}'}.
          </div>
          <Field label="defaults">
            <textarea
              className="textarea mono"
              style={{ minHeight: 180 }}
              value={defaultsText}
              onChange={(e) => setDefaultsText(e.target.value)}
              spellCheck={false}
            />
          </Field>
        </div>

        <div className="alert alert-info" role="note">
          <AtSign size={16} style={{ flexShrink: 0 }} />
          <span>
            As integrações externas (SMTP de e-mail e Sentry) são configuradas exclusivamente por variáveis de ambiente no backend. Sem
            credenciais, o sistema informa “não configurado” e não simula envios. As notificações internas da central in-app funcionam
            independentemente do SMTP.
          </span>
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving} style={{ alignSelf: 'flex-start' }}>
          {saving ? <Spinner /> : <Save size={16} />} Salvar configurações
        </button>
      </form>
    </div>
  )
}
