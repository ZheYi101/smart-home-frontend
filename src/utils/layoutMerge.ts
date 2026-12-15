import type { FloorContents, FloorView, LayoutElement, Room, Wall } from '@/types/layout'

type Entity = Room | Wall | LayoutElement
type Section = keyof FloorContents
export type Resolution = 'local' | 'remote'
export interface Collision {
  key: string
  name: string
  local: string
  remote: string
  allowLocal: boolean
}

const labels: Record<Section, string> = {
  rooms: '房间', walls: '墙段', items: '物品', windows: '窗户', doorways: '门洞',
}
const fields: Record<string, string> = {
  name: '名称', roomId: '房间', roomIds: '房间', vertices: '轮廓', start: '起点',
  end: '终点', position: '位置', dimensions: '尺寸', properties: '属性', wallId: '墙段',
  offsetCm: '沿墙偏移', rotationDeg: '角度', heightCm: '高度', widthCm: '宽度',
  ceilingHeightCm: '净高', floorOffsetCm: '地面偏移', bottomCm: '底部高度',
  thicknessCm: '厚度', roomType: '房间类型',
}

// 后端会补齐可空字段和设备编号，不能把这些变化当成用户编辑。
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
    return Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]]))
  }) ?? ''
}

function content(entity?: Entity): Record<string, unknown> {
  if (!entity) return {}
  const values: Record<string, unknown> = { ...entity }
  delete values.deviceId
  if (values.wallId === null) delete values.wallId
  return values
}

function same(a?: Entity, b?: Entity) {
  return a === b || (!!a && !!b && canonical(content(a)) === canonical(content(b)))
}

/** 比较真正需要提交的内容，忽略服务端分配的设备编号及等价的空墙引用。 */
export function sameFloorContents(a: FloorContents, b: FloorContents): boolean {
  return (Object.keys(labels) as Section[]).every(section => {
    const left = a[section]
    const right = b[section]
    return left === right || (left.length === right.length && left.every((entity, i) => same(entity, right[i])))
  })
}

function describe(base: Entity | undefined, edited?: Entity): string {
  if (!edited) return '已删除'
  const before = content(base)
  const after = content(edited)
  const changes = Object.keys(after).filter(key => canonical(before[key]) !== canonical(after[key]))
  return changes.map(key => `${fields[key] ?? key} ${canonical(after[key])}`).join('，')
}

export function mergeFloor(base: FloorContents, local: FloorContents, remote: FloorContents,
                           choices: Record<string, Resolution> = {}) {
  const merged: FloorContents = { rooms: [], walls: [], doorways: [], windows: [], items: [] }
  const collisions: Collision[] = []
  for (const section of Object.keys(labels) as Section[]) {
    const byId = (doc: FloorContents) =>
      new Map<string, Entity>(doc[section].map(entity => [entity.id, entity] as const))
    const initial = byId(base)
    const mine = byId(local)
    const theirs = byId(remote)
    const ids = new Set([...theirs.keys(), ...mine.keys()])
    for (const id of ids) {
      const a = initial.get(id)
      const b = mine.get(id)
      const c = theirs.get(id)
      let take = c
      if (same(a, c)) take = b
      else if (!same(a, b) && !same(b, c)) {
        const key = `${section}/${id}`
        const element = a ?? b ?? c!
        // 已归档的 ID 不能靠再次写入而复用，同号新建也不能覆盖。
        const allowLocal = Boolean(a && c)
        if (choices[key] === 'local' && allowLocal) take = b
        else if (choices[key] !== 'remote') {
          collisions.push({
            key, name: labels[section] + ' ' + ('name' in element ? element.name : id),
            local: describe(a, b), remote: describe(a, c), allowLocal,
          })
        }
      }
      if (take) {
        const list: Entity[] = merged[section]
        list.push(take)
      }
    }
  }
  return { merged: bindDevices(merged, remote), collisions }
}

export function bindDevices(draft: FloorContents, server: FloorContents): FloorContents {
  const next: FloorContents = JSON.parse(JSON.stringify(draft))
  for (const section of ['items', 'doorways', 'windows'] as const) {
    const ids = new Map(server[section].map(item => [item.id, item.deviceId] as const))
    for (const item of next[section]) {
      if (ids.has(item.id)) item.deviceId = ids.get(item.id)
    }
  }
  return next
}

export interface ConflictState {
  latest: FloorView
  collisions: Collision[]
}
