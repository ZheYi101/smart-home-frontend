import type { RobotZone } from '@/types/robot'

/** 常用区域：划区模式下保存的范围——几块矩形加上点选的房间（也可以只有房间），按账号 + 楼层分开存。 */
export interface SavedZone {
  id: string
  name: string
  zones: RobotZone[]
  /** 一起点选的房间 id；旧存储里没有这一项，读出来按空处理。 */
  roomIds: string[]
}

/** 浏览器存储的最小接口：测试里传同形的假存储即可。 */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** window.localStorage 的小包装：只在此处触到浏览器，其余都是纯函数。 */
export const browserStore: KeyValueStore = {
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => {
    window.localStorage.setItem(key, value)
  },
}

export function savedZoneKey(accountId: string | null | undefined, floorId: string): string {
  return `smart-home.saved-zones.${accountId || 'guest'}.${floorId}`
}

const newZoneId = (): string => `zone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const toZone = (value: unknown): RobotZone | null => {
  if (!value || typeof value !== 'object') return null
  const { xCm, yCm, widthCm, depthCm } = value as Record<string, unknown>
  const numbers = [xCm, yCm, widthCm, depthCm]
  if (numbers.some(entry => typeof entry !== 'number' || !Number.isFinite(entry))) return null
  // 上面的 typeof 检查保证都是有限数字
  return { xCm: xCm as number, yCm: yCm as number, widthCm: widthCm as number, depthCm: depthCm as number }
}

const toRoomIds = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && !!id))] : []

/** 读取常用区域：坏 JSON、坏条目一律跳过，绝不因存储里的脏数据抛错。 */
export function loadSavedZones(storage: KeyValueStore, key: string): SavedZone[] {
  let raw: string | null
  try {
    raw = storage.getItem(key)
  } catch {
    return []
  }
  if (!raw) return []
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(data)) return []
  const zones: SavedZone[] = []
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name : ''
    const list = Array.isArray(record.zones)
      ? record.zones.map(toZone).filter((zone): zone is RobotZone => zone !== null)
      : []
    const roomIds = toRoomIds(record.roomIds)
    if (!name || (!list.length && !roomIds.length)) continue
    zones.push({
      id: typeof record.id === 'string' && record.id ? record.id : newZoneId(), name, zones: list, roomIds,
    })
  }
  return zones
}

/** 保存一条常用区域：新条目排最前，缺 id 就生成，超过 max 从尾部裁掉；既没矩形也没房间的条目不保存。 */
export function saveSavedZone(
  list: readonly SavedZone[],
  entry: { id?: string; name: string; zones: RobotZone[]; roomIds?: string[] },
  max = 12,
): SavedZone[] {
  const zones = (entry.zones ?? []).map(toZone).filter((zone): zone is RobotZone => zone !== null)
  const roomIds = toRoomIds(entry.roomIds)
  if (!zones.length && !roomIds.length) return [...list]
  const saved: SavedZone = { id: entry.id || newZoneId(), name: entry.name || '常用区域', zones, roomIds }
  return [saved, ...list].slice(0, Math.max(0, max))
}

export function removeSavedZone(list: readonly SavedZone[], id: string): SavedZone[] {
  return list.filter(entry => entry.id !== id)
}

export function writeSavedZones(storage: KeyValueStore, key: string, list: readonly SavedZone[]): void {
  try {
    storage.setItem(key, JSON.stringify(list))
  } catch {
    // 配额满或隐私模式写失败：保存只是体验增强，静默放弃。
  }
}
