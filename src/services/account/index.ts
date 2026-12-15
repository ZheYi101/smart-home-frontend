import { getJson, sendJson } from '@/services/http/client'

export interface Account {
  id: string
  username: string
  role: 'admin' | 'member'
}

export const currentAccount = () => getJson<Account>('/api/auth/me')
export const signOut = () => sendJson<void>('POST', '/api/auth/logout', {})
export const submitAccount = (mode: 'login' | 'setup' | 'register', username: string, password: string) =>
  sendJson<Account>('POST', `/api/auth/${mode}`, { username: username.trim(), password })
