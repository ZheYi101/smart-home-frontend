import type { FloorContents, ItemType, Point, Room } from '@/types/layout'
import type { Frame, ReviewRoom, SeenItem, SeenRoom, SourceMode, VisionResult } from '@/types/vision'
import { polygonArea, polygonCoversPoint, polygonCenter } from '@/utils/geometry'

const builtin: Partial<Record<SeenItem['kind'], string>> = {
  sofa: 'sofa', bed: 'bed', lamp: 'lamp', table: 'dining-table', ac: 'air-conditioner', curtain: 'curtain',
}

export function bounds(vertices: Point[]): Frame {
  const xs = vertices.map(p => p.xCm), ys = vertices.map(p => p.yCm)
  const xCm = Math.min(...xs), yCm = Math.min(...ys)
  return { xCm, yCm, widthCm: Math.max(...xs) - xCm, depthCm: Math.max(...ys) - yCm }
}

export function scaledOutline(room: SeenRoom, frame: Frame) {
  return room.outline.map(([x, y]) => ({
    xCm: frame.xCm + frame.widthCm * x / 1000, yCm: frame.yCm + frame.depthCm * y / 1000,
  }))
}

function bestRoom(room: SeenRoom, candidates: Room[], frame: Frame, mode: SourceMode) {
  const byName = candidates.filter(r => r.name === room.name && !/^房间\s*\d+$/.test(room.name))
  if (byName.length === 1) return byName[0]
  if (mode === 'floorplan') {
    const polygon = scaledOutline(room, frame)
    const byShape = candidates.filter(r =>
      Math.abs(polygonArea(r.vertices) / polygonArea(polygon) - 1) < .12
      && polygonCoversPoint(r.vertices, polygonCenter(polygon))
      && polygonCoversPoint(polygon, polygonCenter(r.vertices)))
    if (byShape.length === 1) return byShape[0]
  }
  const byType = candidates.filter(r => r.roomType === room.roomType && room.roomType !== 'other')
  if (byType.length === 1) return byType[0]
}

export function matchType(item: SeenItem, types: ItemType[]) {
  const choices = types.filter(t => t.elementKind === 'item')
  const exact = choices.find(t => t.name.trim().toLowerCase() === item.name.trim().toLowerCase())
  if (exact) return exact
  const key = builtin[item.kind] ?? (item.kind === 'other' ? undefined : item.kind)
  const known = key && choices.find(t => t.id === 'builtin.' + key)
  if (known) return known
  const similar = choices.filter(t => Math.min(t.name.length, item.name.length) >= 2 &&
    (item.name.includes(t.name) || t.name.includes(item.name)))
  return similar.length === 1 ? similar[0] : undefined
}

export function retargetRoom(room: ReviewRoom, targetId: string, draft: FloorContents, types: ItemType[]) {
  room.targetId = targetId
  room.updateDetails = false
  for (const item of room.furniture) {
    const type = types.find(t => t.id === item.typeId)
    const duplicate = draft.items.some(i => i.roomId === targetId && i.itemTypeId === item.typeId)
    item.enabled = !!type && !type.deviceTypeId && !item.excluded && item.confidence >= .5 && !duplicate
  }
}

export function matchRooms(result: VisionResult, draft: FloorContents, types: ItemType[], frame: Frame,
                           mode: SourceMode, selectedId?: string): ReviewRoom[] {
  const taken = new Set<string>()
  return result.rooms.map(room => {
    const chosen = mode === 'photo' && selectedId ? draft.rooms.find(r => r.id === selectedId) : undefined
    const matched = chosen ?? bestRoom(room, draft.rooms, frame, mode)
    const targetId = matched && !taken.has(matched.id) ? matched.id : ''
    if (targetId) taken.add(targetId)
    const review = {
      ...room, targetId, enabled: room.confidence >= .5, updateDetails: false,
      furniture: room.furniture.map(item => ({
        ...item, enabled: false, typeId: matchType(item, types)?.id ?? '',
      })),
    }
    // 智能模板在保存后会创建设备，换房也要重新确认。
    retargetRoom(review, targetId, draft, types)
    return review
  })
}
