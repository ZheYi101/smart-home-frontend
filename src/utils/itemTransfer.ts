import { HttpError } from '@/services/http/client'
import type { LayoutElement, Point, WallPosition } from '@/types/layout'

export function readItems(text: string): LayoutElement[] {
  let payload
  try { payload = JSON.parse(text) } catch { throw new Error('文件不是有效的 JSON，请检查格式。') }
  if (![2, 3].includes(payload?.formatVersion) || !Array.isArray(payload.items) || !payload.items.length) {
    throw new Error('请选择含物品的第 2 版或第 3 版 JSON 文件。')
  }
  return payload.items.map((item: LayoutElement, index: number) => {
    const fail = (why: string) => { throw new Error('第 ' + (index + 1) + ' 件 · ' + why) }
    if (!item || ![item.id, item.name, item.itemTypeId].every(field =>
      typeof field === 'string' && field.trim())) fail('缺少物品编号、名称或模板。')
    if (item.elementKind !== 'item') {
      if (payload.formatVersion !== 3 || !['doorway', 'window'].includes(item.elementKind)) fail('无法识别物品类型。')
      if (![item.widthCm, item.heightCm].every(n => Number.isFinite(n) && n > 0) ||
        !Number.isFinite(item.offsetCm) || !Number.isFinite(item.bottomCm) || item.bottomCm < 0) fail('门窗尺寸或位置无效。')
      return { ...item, deviceId: null }
    }
    if (!['floor', 'wall', 'ceiling'].includes(item.anchorType)) fail('无法识别锚点。')
    const d = item.dimensions
    if (!d || ![d.widthCm, d.heightCm, d.depthCm].every(v => Number.isFinite(v) && v > 0)) fail('尺寸无效。')
    const pos = item.position as Point & WallPosition
    if (!pos || (item.anchorType === 'wall' ? !Number.isFinite(pos.offsetCm)
      : ![pos.xCm, pos.yCm].every(Number.isFinite))) fail('位置无效。')
    return { ...item, deviceId: null }
  })
}

export function copyItem<T extends LayoutElement>(item: T): T {
  const suffix = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2)
  return { ...item, id: 'item-' + suffix, deviceId: null }
}

export function importProblem(error: unknown, items: LayoutElement[]) {
  if (!(error instanceof HttpError)) return error instanceof Error ? error.message : '导入失败。'
  if (error.code === 'REVISION_CONFLICT') return '布局有更新，请重新核对墙段与房间后再导入。'
  const detail = error.details
  if (!detail || typeof detail !== 'object') return error.message
  const info = detail as { itemId?: string; elementId?: string; id?: string; itemTypeId?: string; key?: string; elementIds?: string[] }
  const identifier = info.itemId ?? info.elementId ?? info.id ?? info.elementIds?.find(id => items.some(item => item.id === id))
  let index = items.findIndex(item => identifier ? item.id === identifier : item.itemTypeId === info.itemTypeId)
  let field = info.key
  if (Array.isArray(detail) && detail[0]?.location) {
    const location: (number | string)[] = detail[0].location
    const at = location.indexOf('items') + 1
    if (at > 0 && typeof location[at] === 'number') {
      index = Number(location[at])
      field = location.slice(at + 1).join('.')
    }
  }
  const label = items[index] ? '第 ' + (index + 1) + ' 件「' + items[index].name + '」' : ''
  return label + (field ? ' · ' + field + ' ' : '') + error.message
    + (error.code === 'ITEM_ID_CONFLICT' ? '。如需新增副本，请选择复制模式。' : '')
}
