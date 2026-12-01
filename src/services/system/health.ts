import { getJson } from '@/services/http/client'

export async function checkBackend(signal: AbortSignal): Promise<void> {
  const result = await getJson<{ status: string; database: string }>('/api/health', signal)
  if (result.status !== 'ok' || result.database !== 'ready') {
    throw new Error('后端尚未就绪')
  }
}
