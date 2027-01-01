import type { FloorContents, ItemType, Point, Room, Wall } from '@/types/layout'
import type { Frame, ReviewRoom } from '@/types/vision'
import { distance, edges, MIN_WALL_CM, missingWallParts, roomIssue } from '@/utils/drawing'
import { createId } from '@/utils/layoutDefaults'
import { scaledOutline } from './matching'
import { placeFurniture } from './placement'

interface RoomCheck {
  room?: Room
  error?: string
  items: string[]
}
export interface Proposal {
  next: FloorContents
  checks: RoomCheck[]
  newRooms: number
  newItems: number
  updatedRooms: number
  valid: boolean
}

export function validFrame(frame: Frame) {
  return [frame.xCm, frame.yCm, frame.widthCm, frame.depthCm].every(Number.isFinite)
    && frame.widthCm >= 10 && frame.depthCm >= 10 && frame.widthCm <= 100000 && frame.depthCm <= 100000
}

/** 相邻边相差几厘米时共用坐标。优先吸附楼层边界、现有墙角，再吸附本次新建房间。 */
function align(vertices: Point[], boundary: Point[], walls: Wall[], tolerance: number): Point[] {
  if (!tolerance) return vertices
  const anchors = [...boundary, ...walls.flatMap(w => [w.start, w.end])]
  function nearest(key: keyof Point, value: number) {
    let delta = tolerance, answer = value
    for (const anchor of anchors) {
      const gap = Math.abs(anchor[key] - value)
      if (gap <= delta) { delta = gap; answer = anchor[key] }
    }
    return answer
  }
  return vertices.map(point => {
    const next = { xCm: nearest('xCm', point.xCm), yCm: nearest('yCm', point.yCm) }
    anchors.push(next)
    return next
  })
}

export function buildProposal(source: FloorContents, boundary: Point[], height: number, review: ReviewRoom[],
                              frame: Frame, templates: ItemType[], snap: boolean, roomsOnly = false): Proposal {
  const next: FloorContents = { ...source, rooms: source.rooms.map(room => ({ ...room })),
    walls: [...source.walls], items: [...source.items] }
  const assigned = new Set<string>()
  const checks: RoomCheck[] = []
  let updatedRooms = 0
  for (const entry of review) {
    const check: RoomCheck = { items: [] }
    checks.push(check)
    if (!entry.enabled) continue
    const name = entry.name.trim(), roomType = entry.roomType
    if ((!entry.targetId || entry.updateDetails) && (!name || name.length > 48)) {
      check.error = '请填写房间名称。'
      continue
    }
    if (entry.targetId) {
      const target = next.rooms.find(room => room.id === entry.targetId)
      if (!target || assigned.has(target.id)) {
        check.error = target ? '这个房间已经匹配过，请另选一个。' : '原房间已变化，请重新选择。'
        continue
      }
      assigned.add(target.id)
      if (entry.updateDetails && (name !== target.name || roomType !== target.roomType)) {
        Object.assign(target, { name, roomType })
        updatedRooms++
      }
      check.room = target
    } else {
      if (!validFrame(frame)) { check.error = '请检查尺寸和起点。'; continue }
      const vertices = align(scaledOutline(entry, frame), boundary, next.walls, snap ? 6 : 0)
      const issue = roomIssue(vertices, boundary, next.rooms)
      if (issue) { check.error = issue; continue }
      const newWalls: Wall[] = []
      for (const { start, end } of edges(vertices)) {
        for (const part of missingWallParts(start, end, next.walls)) {
          newWalls.push({ id: createId('wall'), ...part, thicknessCm: 12, heightCm: height })
        }
      }
      if (newWalls.some(wall => distance(wall.start, wall.end) < MIN_WALL_CM)) {
        check.error = '生成的墙段不足 10 cm，请调整尺寸或改用底图描绘。'
        continue
      }
      const room = { id: createId('room'), vertices, name, roomType, floorOffsetCm: 0, ceilingHeightCm: height }
      next.rooms.push(room)
      next.walls.push(...newWalls)
      check.room = room
    }

    if (!roomsOnly) {
      check.items = entry.furniture.map(item => {
        if (!item.enabled) return ''
        const type = templates.find(t => t.id === item.typeId && t.elementKind === 'item')
        if (!type) return '请选择物品模板或取消勾选。'
        const placed = placeFurniture(item, type, check.room!, next)
        if (!placed) return '房间内没有合适的位置，请换模板、旋转或取消勾选。'
        next.items.push(placed)
        return ''
      })
    }
  }
  const newRooms = next.rooms.length - source.rooms.length
  const newItems = next.items.length - source.items.length
  const valid = !!(newRooms || newItems || updatedRooms) && !checks.some(c => c.error || c.items.some(Boolean))
  return { next, checks, newRooms, newItems, updatedRooms, valid }
}
