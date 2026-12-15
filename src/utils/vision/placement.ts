import type { FloorContents, Item, ItemType, Point, Room } from '@/types/layout'
import type { ReviewItem } from '@/types/vision'
import {
  clampValue, itemFootprint, polygonCoversPolygon, projectOnWall, wallItemRooms, wallLength,
} from '@/utils/geometry'
import { distance } from '@/utils/drawing'
import { footprintsOverlap } from '@/utils/overlap'
import { createId, defaultProperties } from '@/utils/layoutDefaults'
import { bounds } from './matching'

/** 在目标房间内从图中中心向近处寻找可放置点，始终保留模板的真实大小。 */
export function placeFurniture(seen: ReviewItem, type: ItemType, room: Room, floor: FloorContents): Item | null {
  const { widthCm, depthCm, heightCm, defaultAnchorType: anchorType } = type
  if (heightCm > room.ceilingHeightCm || type.elementKind !== 'item') return null
  const frame = bounds(room.vertices)
  const raw = {
    xCm: frame.xCm + seen.center[0] * frame.widthCm / 1000,
    yCm: frame.yCm + seen.center[1] * frame.depthCm / 1000,
  }
  const base = {
    id: createId('item'), name: seen.name, elementKind: 'item' as const,
    itemTypeId: type.id, roomId: room.id, dimensions: { widthCm, depthCm, heightCm }, anchorType,
    properties: defaultProperties(type), deviceId: null,
  }
  const footprints = floor.items.filter(i => i.roomId === room.id && i.anchorType === anchorType)
    .map(i => itemFootprint(i, floor.walls.find(w => w.id === i.wallId), room))
  function clear(footprint: Point[]) {
    return polygonCoversPolygon(room.vertices, footprint) && !footprints.some(f => footprintsOverlap(f, footprint))
  }

  if (anchorType === 'wall') {
    const options = floor.walls.map(wall => ({ wall, ...projectOnWall(wall, raw) }))
      .sort((a, b) => a.distanceCm - b.distanceCm)
    for (const choice of options) {
      const { wall } = choice
      if (wallLength(wall) < widthCm) continue
      const top = Math.min(room.ceilingHeightCm, wall.heightCm - room.floorOffsetCm)
      if (top < heightCm) continue
      const offsetCm = clampValue(choice.offsetCm, widthCm / 2, wallLength(wall) - widthCm / 2)
      if (!wallItemRooms([room], wall, offsetCm, widthCm, depthCm).length) continue
      if (floor.doorways.some(door => door.wallId === wall.id &&
        Math.abs(door.offsetCm - offsetCm) < (widthCm + door.widthCm) / 2)) continue
      const candidate = { ...base, wallId: wall.id, rotationDeg: 0,
        position: { offsetCm, zCm: Math.max(heightCm / 2, top - 12 - heightCm / 2) } }
      if (clear(itemFootprint(candidate, wall, room))) return candidate
    }
    return null
  }

  const vertical = anchorType === 'ceiling' ? { offsetFromCeilingCm: heightCm / 2 } : { zCm: heightCm / 2 }
  const turned = seen.rotation % 180 !== 0
  const w = (turned ? depthCm : widthCm) / 2, h = (turned ? widthCm : depthCm) / 2
  if (frame.widthCm < 2 * w || frame.depthCm < 2 * h) return null
  const points: Point[] = [{
    xCm: clampValue(raw.xCm, frame.xCm + w, frame.xCm + frame.widthCm - w),
    yCm: clampValue(raw.yCm, frame.yCm + h, frame.yCm + frame.depthCm - h),
  }]
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      points.push({ xCm: frame.xCm + w + (frame.widthCm - w * 2) * i / 8,
        yCm: frame.yCm + h + (frame.depthCm - h * 2) * j / 8 })
    }
  }
  points.sort((a, b) => distance(a, raw) - distance(b, raw))
  for (const point of points) {
    const candidate = { ...base, position: { ...point, ...vertical }, rotationDeg: seen.rotation }
    if (clear(itemFootprint(candidate))) return candidate
  }
  return null
}
