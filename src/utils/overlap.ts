import type { Item, Point, Room, Wall } from '@/types/layout'
import { itemFootprint } from '@/utils/geometry'

const EPSILON = 0.01

function axes(points: Point[]): Point[] {
  return points.map((point, index) => {
    const next = points[(index + 1) % points.length]
    const edgeX = next.xCm - point.xCm
    const edgeY = next.yCm - point.yCm
    const length = Math.hypot(edgeX, edgeY) || 1
    return { xCm: -edgeY / length, yCm: edgeX / length }
  })
}

function project(points: Point[], axis: Point): { min: number; max: number } {
  const values = points.map(point => point.xCm * axis.xCm + point.yCm * axis.yCm)
  return { min: Math.min(...values), max: Math.max(...values) }
}

function separated(left: Point[], right: Point[], axis: Point): boolean {
  const a = project(left, axis)
  const b = project(right, axis)
  return a.max <= b.min + EPSILON || b.max <= a.min + EPSILON
}

export function footprintsOverlap(left: Point[], right: Point[]): boolean {
  if (left.length === 0 || right.length === 0) return false
  return [...axes(left), ...axes(right)].every(axis => !separated(left, right, axis))
}

export interface ItemVolume {
  footprint: Point[]
  minZCm: number
  maxZCm: number
}

/** 以房间地面为基准计算物品的三维占用：水平投影 + 竖向区间。 */
export function itemVolume(item: Item, rooms: readonly Room[] = [], walls: readonly Wall[] = []): ItemVolume {
  const room = rooms.find(candidate => candidate.id === item.roomId)
  const wall = item.wallId ? walls.find(candidate => candidate.id === item.wallId) : null
  const footprint = itemFootprint(item, wall, room)
  const floorOffset = room?.floorOffsetCm ?? 0
  const ceilingHeight = room?.ceilingHeightCm ?? 280
  const half = item.dimensions.heightCm / 2
  const position = item.position as { zCm?: number; offsetFromCeilingCm?: number }
  const centerZ = floorOffset + (item.anchorType === 'ceiling'
    ? ceilingHeight - (position.offsetFromCeilingCm ?? half)
    : (position.zCm ?? half))
  return { footprint, minZCm: centerZ - half, maxZCm: centerZ + half }
}

export function itemVolumesOverlap(
  left: Item,
  right: Item,
  rooms: readonly Room[] = [],
  walls: readonly Wall[] = [],
): boolean {
  const a = itemVolume(left, rooms, walls)
  const b = itemVolume(right, rooms, walls)
  if (a.maxZCm <= b.minZCm + EPSILON || b.maxZCm <= a.minZCm + EPSILON) return false
  return footprintsOverlap(a.footprint, b.footprint)
}

export function overlappingItem(
  candidate: Item,
  others: readonly Item[],
  rooms: readonly Room[] = [],
  walls: readonly Wall[] = [],
): Item | undefined {
  return others.find(other => other.id !== candidate.id && itemVolumesOverlap(candidate, other, rooms, walls))
}

/** 三维空间重叠检测：平面占地与竖向区间都相交才算重叠。 */
export function findOverlappingItemIds(
  items: readonly Item[],
  rooms: readonly Room[] = [],
  walls: readonly Wall[] = [],
): string[] {
  const ids = new Set<string>()
  for (let left = 0; left < items.length; left++) {
    for (let right = left + 1; right < items.length; right++) {
      if (itemVolumesOverlap(items[left], items[right], rooms, walls)) {
        ids.add(items[left].id)
        ids.add(items[right].id)
      }
    }
  }
  return [...ids]
}
