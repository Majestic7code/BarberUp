export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

let accessToken: string | null = null
let refreshPromise: Promise<string | null> | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
}

export function getAccessToken() {
  return accessToken
}

function extractDetail(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') return fallback
  const detail = (payload as { detail?: unknown }).detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: string } | undefined
    if (first?.msg) return String(first.msg).replace(/^Value error,\s*/i, '')
  }
  return fallback
}

export async function refreshAccessToken(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          headers: { Accept: 'application/json' },
        })
        if (!response.ok) {
          accessToken = null
          return null
        }
        const data = (await response.json()) as { access_token: string }
        accessToken = data.access_token
        return accessToken
      } catch {
        accessToken = null
        return null
      } finally {
        refreshPromise = null
      }
    })()
  }
  return refreshPromise
}

interface RequestOptions {
  method?: string
  body?: unknown
  tenantId?: number | null
  auth?: boolean
  retry?: boolean
  signal?: AbortSignal
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, tenantId, auth = true, retry = true, signal } = options
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (tenantId) headers['X-Tenant-Id'] = String(tenantId)
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`

  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers,
      credentials: 'include',
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new ApiError('Não foi possível conectar ao servidor. Verifique sua conexão.', 0)
  }

  if (response.status === 401 && auth && retry && !path.startsWith('/auth/')) {
    const newToken = await refreshAccessToken()
    if (newToken) {
      return api<T>(path, { ...options, retry: false })
    }
    window.dispatchEvent(new CustomEvent('barbaflow:unauthorized'))
  }

  if (response.status === 204) return undefined as T
  const contentType = response.headers.get('content-type') || ''
  const isJson = contentType.includes('application/json')
  const payload: unknown = isJson ? await response.json().catch(() => null) : null
  if (!response.ok) {
    throw new ApiError(extractDetail(payload, `Erro ${response.status} ao processar a solicitação`), response.status)
  }
  return payload as T
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error) return error.message
  return 'Ocorreu um erro inesperado'
}

export async function downloadFile(path: string, tenantId: number, filename: string): Promise<void> {
  const headers: Record<string, string> = { 'X-Tenant-Id': String(tenantId) }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  let response = await fetch(`/api${path}`, { headers, credentials: 'include' })
  if (response.status === 401) {
    const token = await refreshAccessToken()
    if (token) {
      response = await fetch(`/api${path}`, {
        headers: { ...headers, Authorization: `Bearer ${token}` },
        credentials: 'include',
      })
    }
  }
  if (!response.ok) {
    throw new ApiError('Não foi possível gerar o arquivo', response.status)
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export function assetUrl(path: string) {
  return `/api${path}`
}
