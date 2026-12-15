// Cookie 在各标签页共享。每个已打开的页面还要声明草稿属于哪个账号。
let boundAccount = ''
export function bindAccount(id: string) { boundAccount = id }
export function currentAccountId() { return boundAccount }

export interface ApiErrorPayload {
  code?: string
  message?: string
  details?: unknown
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export function formError(error: unknown, fallback: string): string {
  if (!(error instanceof HttpError)) return error instanceof Error ? error.message : fallback
  if (!Array.isArray(error.details)) return error.message
  const issues = error.details.flatMap(issue => {
    if (!Array.isArray(issue?.location)) return []
    const path = issue.location.filter((part: unknown) => part !== 'body').join('.')
    return [path + ' · ' + issue.message]
  })
  return issues.length ? issues.join('，') : error.message
}

async function errorFrom(response: Response): Promise<HttpError> {
  let payload: ApiErrorPayload = {}
  try {
    payload = await response.json() as ApiErrorPayload
  } catch {
    // Keep the status-based message when the response has no JSON body.
  }
  return new HttpError(
    response.status,
    payload.code ?? 'HTTP_ERROR',
    payload.message ?? (response.status >= 500 ? '服务暂时不可用，请稍后再试。' : '操作未完成，请检查后重试。'),
    payload.details,
  )
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      ...(boundAccount && (!path.startsWith('/api/auth/') || path === '/api/auth/logout')
        ? { 'X-Account-Id': boundAccount } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  }).catch(cause => {
    if (cause instanceof TypeError) throw new Error('网络暂时不可用，请检查后重试。')
    throw cause
  })
  if (!response.ok) {
    if (response.status === 401 && (!path.startsWith('/api/auth/') || path === '/api/auth/logout')) {
      window.dispatchEvent(new Event('session-expired'))
    }
    throw await errorFrom(response)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return request<T>('GET', path, undefined, signal)
}

export function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH', path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return request<T>(method, path, body, signal)
}
