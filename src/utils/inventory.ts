import type { FloorContents, FloorView, ItemType, LayoutElement } from '@/types/layout'
import { wallLength } from '@/utils/geometry'

const categoryLabels: Record<string, string> = {
  furniture: '家具', lighting: '照明', appliance: '电器', opening: '门窗', others: '其他', other: '其他', curtain: '窗帘',
}
export const categoryLabel = (category: string) => Object.hasOwn(categoryLabels, category) ? categoryLabels[category] : category
export function categoryId(label: string, previous = '') {
  const value = label.trim()
  if (previous && categoryLabel(previous) === value) return previous
  return Object.keys(categoryLabels).find(key => categoryLabels[key] === value) ?? value
}

/** 管理区预览本层草稿和其他楼层的已保存内容，首页和控制指令只用已保存内容。 */
export function inventoryFloors(floors: FloorView[], base: FloorView | null, draft: FloorContents | null) {
  if (!base || !draft) return floors
  return floors.map(f => f.id === base.id ? { ...base, ...draft } : f)
}

function positionText(item: LayoutElement, level: FloorView) {
  if (item.elementKind !== 'item') {
    const wall = level.walls.find(w => w.id === item.wallId)
    const length = wall ? ' / ' + Math.round(wallLength(wall)) : ''
    return '沿墙 ' + Math.round(item.offsetCm) + length + ' cm'
  }
  const pos = item.position
  if ('offsetCm' in pos) return '沿墙 ' + Math.round(pos.offsetCm) + ' cm'
  return [Math.round(pos.xCm), Math.round(pos.yCm)].join(', ') + ' cm'
}

export function inventoryRows(floors: FloorView[], types: Map<string, ItemType>) {
  return floors.flatMap(floor => {
    const rooms = new Map(floor.rooms.map(room => [room.id, room.name]))
    return [...floor.items, ...floor.doorways, ...floor.windows].map(item => {
      const type = types.get(item.itemTypeId)
      const roomIds = item.elementKind === 'doorway' ? item.roomIds : (item.roomId ? [item.roomId] : [])
      const room = roomIds.map(id => rooms.get(id)).filter(Boolean).join(' / ') || '未指定房间'
      return {
        id: item.id, name: item.name, kind: item.elementKind, itemTypeId: item.itemTypeId,
        floorId: floor.id, floorName: floor.name, roomIds, room, location: positionText(item, floor),
        category: categoryLabel(type?.category ?? (item.elementKind === 'item' ? '其他' : '门窗')),
        template: type?.name ?? '', deviceId: item.deviceId ?? null, deviceTypeId: type?.deviceTypeId ?? null,
      }
    })
  })
}

export type InventoryRow = ReturnType<typeof inventoryRows>[number]

export function matchesRow(row: InventoryRow, filters: {
  floor: string; room: string; kind: string; category: string; type: string; deviceType: string
  keyword: string; devices: boolean
}) {
  if (filters.floor && filters.floor !== row.floorId) return false
  if (filters.room && !row.roomIds.includes(filters.room)) return false
  if (filters.kind && filters.kind !== row.kind) return false
  if (filters.category && filters.category !== row.category) return false
  if (filters.type && filters.type !== row.itemTypeId) return false
  if (filters.devices && !row.deviceId && !row.deviceTypeId) return false
  if (filters.deviceType && filters.deviceType !== row.deviceTypeId) return false
  const keyword = filters.keyword.trim().toLowerCase()
  return !keyword || [row.floorName, row.name, row.room, row.template, row.category]
    .some(value => value.toLowerCase().includes(keyword))
}
