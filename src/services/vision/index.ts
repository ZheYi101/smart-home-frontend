import { currentAccountId, getJson, sendJson } from '@/services/http/client'
import type { Provider, SourceMode, VisionResult } from '@/types/vision'

export const listProviders = () => getJson<Provider[]>('/api/vision/providers')

export interface Preferences {
  baseUrl: string
  workspace: string
  model: string
}

export function serviceAddress(pref: Preferences) {
  return pref.baseUrl.replace('{workspace}', pref.workspace.trim())
}

function preferenceKey() { return 'vision-settings:' + currentAccountId() }

// 凭据仅限本页面、当前账号和选中的服务，避免出现在 Pinia 快照和持久化数据里。
let temporary: { account: string; prefs: Preferences } | undefined
let credential: { account: string; address: string; key: string } | undefined

export function clearVisionKey() { credential = undefined }

export function readPreferences(): Preferences {
  if (temporary?.account === currentAccountId()) return { ...temporary.prefs }
  try {
    const stored = JSON.parse(localStorage.getItem(preferenceKey()) ?? 'null')
    if (stored && ['baseUrl', 'workspace', 'model'].every(k => typeof stored[k] === 'string')) {
      return { baseUrl: stored.baseUrl, workspace: stored.workspace, model: stored.model }
    }
  } catch { /* 禁用本地存储时仍可在本次使用中配置。 */ }
  return { baseUrl: '', workspace: '', model: '' }
}

export function hasKey(pref: Preferences) {
  return !!credential?.key && credential.account === currentAccountId() && credential.address === serviceAddress(pref)
}

export function savePreferences(pref: Preferences, key: string) {
  if (key.trim()) credential = { account: currentAccountId(), address: serviceAddress(pref), key: key.trim() }
  else if (!hasKey(pref)) clearVisionKey()
  const { baseUrl, workspace, model } = pref
  temporary = { account: currentAccountId(), prefs: { baseUrl, workspace, model } }
  try {
    localStorage.setItem(preferenceKey(), JSON.stringify(temporary.prefs))
  } catch { /* 浏览器拒绝本地存储。 */ }
}

export function recognize(pref: Preferences, mode: SourceMode, photo: string, signal: AbortSignal) {
  return sendJson<VisionResult>('POST', '/api/vision/recognize', {
    baseUrl: serviceAddress(pref), model: pref.model.trim(), mode, image: photo.split(',')[1],
    apiKey: hasKey(pref) ? credential?.key : '',
  }, signal)
}

export interface LocalStatus {
  ready: boolean
  canPrepare: boolean
  downloading: boolean
  progress: number
}
export const localStatus = () => getJson<LocalStatus>('/api/vision/local-model')
export const prepareLocalModel = () => sendJson<LocalStatus>('POST', '/api/vision/local-model', {})
export const recognizePhoto = (image: string, signal: AbortSignal) =>
  sendJson<VisionResult>('POST', '/api/vision/recognize', {
    engine: 'local', model: 'yolos-tiny', mode: 'photo', image: image.split(',')[1],
  }, signal)
