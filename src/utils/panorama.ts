import { polygonCoversPoint, wallLength } from './geometry'
import type { FloorView, LayoutElement, Selection, Wall } from '@/types/layout'
import type { DeviceSnapshot } from '@/types/device'

/** 全景使用已保存楼层。房屋标高以厘米为准，分层模式的间距只用于展示。 */
export function levelsOf(floors: readonly FloorView[], apart: boolean) {
  const base = floors[0]?.elevationCm ?? 0
  const depth = Math.max(0, ...floors.map(floor => {
    const z = floor.boundary.map(p => p.yCm)
    return Math.max(...z) - Math.min(...z)
  }))
  const gap = apart ? Math.max(120, depth * .52) : 0
  return floors.map((floor, index) => ({
    floor,
    lift: floor.elevationCm - base + index * gap,
    elements: [...floor.items, ...floor.doorways, ...floor.windows] as LayoutElement[],
  }))
}

export function selectionFor(element: LayoutElement): Selection {
  return { kind: element.elementKind, id: element.id }
}

export function elementLocation(floor: FloorView, item: LayoutElement) {
  const ids = item.elementKind === 'doorway' ? item.roomIds : [item.roomId]
  const rooms = floor.rooms.filter(room => ids.includes(room.id)).map(room => room.name)
  return [floor.name, rooms.join(' / ')].filter(Boolean).join(' · ')
}

export function locationLabel(floors: FloorView[], device?: DeviceSnapshot) {
  const level = floors.find(f => f.id === device?.floorId)
  if (!level || !device) return ''
  const shared = level.doorways.find(door => door.id === device.itemId)
  const ids = shared?.roomIds ?? [device.roomId]
  const rooms = level.rooms.filter(room => ids.includes(room.id)).map(room => room.name)
  return [level.name, rooms.join(' / ')].filter(Boolean).join(' · ')
}

export function roomCount(floors: FloorView[]) {
  return floors.reduce((total, level) => total + level.rooms.length, 0)
}

/** 外围墙的室内方向。两侧都有房间的隔墙始终保留低墙，以免遮住另一侧。 */
export function insideNormal(floor: FloorView, wall: Wall) {
  const length = wallLength(wall)
  if (length < .01) return null
  const dx = wall.end.xCm - wall.start.xCm
  const dz = wall.end.yCm - wall.start.yCm
  const normal = { x: -dz / length, z: dx / length }
  const sides = new Set<number>()
  for (const ratio of [.2, .5, .8]) {
    for (const direction of [-1, 1]) {
      const p = {
        xCm: wall.start.xCm + dx * ratio + normal.x * direction,
        yCm: wall.start.yCm + dz * ratio + normal.z * direction,
      }
      const inside = floor.rooms.length ? floor.rooms.some(r => polygonCoversPoint(r.vertices, p))
        : polygonCoversPoint(floor.boundary, p)
      if (inside) sides.add(direction)
    }
  }
  if (sides.size !== 1) return null
  const sign = sides.has(1) ? 1 : -1
  return { x: sign * normal.x, z: sign * normal.z }
}

/** 取八个包围盒角在初始相机方向上的投影，兼容狭长房屋和竖屏。 */
export function sceneFrame(levels: ReturnType<typeof levelsOf>, width: number, height: number, top: boolean, cutaway: boolean) {
  const points = levels.flatMap(({ floor }) => floor.boundary)
  const xs = points.map(p => p.xCm / 100)
  const zs = points.map(p => p.yCm / 100)
  const low = levels.at(0)?.lift ?? 0
  const last = levels.at(-1)
  const roof = (last?.lift ?? 0) + (last ? (cutaway ? Math.min(last.floor.heightCm, 164) : last.floor.heightCm) : 180)
  const halfX = points.length ? (Math.max(...xs) - Math.min(...xs)) / 2 : 4
  const halfZ = points.length ? (Math.max(...zs) - Math.min(...zs)) / 2 : 3
  const halfY = (roof - low) / 200
  const target = {
    x: points.length ? Math.min(...xs) + halfX : 4,
    y: (low + roof) / 200 - (cutaway ? .31 : .08),
    z: points.length ? Math.min(...zs) + halfZ : 3,
  }
  const stacked = levels.length > 1
  const alpha = top ? Math.PI / 2 : stacked ? 1.13 : 1.04
  const beta = top ? .001 : stacked ? 1.12 : .81
  const aspect = Math.max(1, width) / Math.max(1, height)
  let distance = 0
  const tangent = Math.tan(.4)
  for (const x of [-halfX, halfX]) for (const z of [-halfZ, halfZ]) for (const y of [-halfY, halfY]) {
    const horizontal = Math.sin(alpha) * x - Math.cos(alpha) * z
    const along = Math.cos(alpha) * x + Math.sin(alpha) * z
    const vertical = y * Math.sin(beta) - along * Math.cos(beta)
    const near = y * Math.cos(beta) + along * Math.sin(beta)
    distance = Math.max(distance, near + Math.max(Math.abs(horizontal) / aspect, Math.abs(vertical)) / tangent)
  }
  const radius = top ? Math.max(halfX / aspect, halfZ) * 2.85 : distance * (aspect < 1 ? 1.11 : 1.06)
  return { ...target, alpha, beta, radius: Math.max(1.4, radius), height: (roof - low) / 100 }
}
