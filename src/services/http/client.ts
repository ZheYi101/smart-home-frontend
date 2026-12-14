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
    payload.message ?? `请求失败（HTTP ${response.status}）`,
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
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/api/auth/')) {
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

export function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH', path: string, body: unknown): Promise<T> {
  return request<T>(method, path, body)
}
