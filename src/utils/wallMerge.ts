import type { Doorway, FloorContents, Item, Point, Wall, WallPosition, WindowElement } from '@/types/layout'
import { MIN_WALL_CM } from './drawing'
import { pointOnWall, projectOnWall, wallAngleDeg, wallItemRooms, wallLength } from './geometry'

const LINE_TOLERANCE_CM = 2
const ANGLE_TOLERANCE_DEG = .05
const PROPERTY_TOLERANCE = .01
const EPS = 1e-6
const COLLINEAR_SIN = Math.sin(ANGLE_TOLERANCE_DEG * Math.PI / 180)

type Attached = Doorway | WindowElement | Item

function distance(a: Point, b: Point): number {
  return Math.hypot(a.xCm - b.xCm, a.yCm - b.yCm)
}

/** 移除房间轮廓上的重复点与共线中间点，保留拐角和凹口，使顶点数收敛到最小。 */
export function simplifyRoomVertices(vertices: readonly Point[]): Point[] {
  const result = vertices.map(point => ({ ...point }))
  let changed = true
  while (changed && result.length > 3) {
    changed = false
    for (let i = 0; i < result.length; i++) {
      const previous = result[(i - 1 + result.length) % result.length]
      const current = result[i]
      const next = result[(i + 1) % result.length]
      const first = { xCm: current.xCm - previous.xCm, yCm: current.yCm - previous.yCm }
      const second = { xCm: next.xCm - current.xCm, yCm: next.yCm - current.yCm }
      const lenFirst = Math.hypot(first.xCm, first.yCm)
      const lenSecond = Math.hypot(second.xCm, second.yCm)
      if (lenFirst <= EPS || lenSecond <= EPS
        || (Math.abs(first.xCm * second.yCm - first.yCm * second.xCm) <= COLLINEAR_SIN * lenFirst * lenSecond
          && first.xCm * second.xCm + first.yCm * second.yCm > 0)) {
        result.splice(i, 1)
        changed = true
        break
      }
    }
  }
  return result
}

function direction(wall: Wall): Point {
  const length = wallLength(wall) || 1
  return { xCm: (wall.end.xCm - wall.start.xCm) / length, yCm: (wall.end.yCm - wall.start.yCm) / length }
}

function lineDistance(wall: Wall, point: Point): number {
  const dir = direction(wall)
  return Math.abs(dir.xCm * (point.yCm - wall.start.yCm) - dir.yCm * (point.xCm - wall.start.xCm))
}

function collinear(a: Wall, b: Wall): boolean {
  const angleA = wallAngleDeg(a)
  const angleB = wallAngleDeg(b)
  const diff = Math.abs(((angleA - angleB) % 180 + 180) % 180)
  if (Math.min(diff, 180 - diff) > ANGLE_TOLERANCE_DEG) return false
  return lineDistance(a, b.start) <= LINE_TOLERANCE_CM && lineDistance(a, b.end) <= LINE_TOLERANCE_CM
}

function sameProperties(a: Wall, b: Wall): boolean {
  return Math.abs(a.thicknessCm - b.thicknessCm) <= PROPERTY_TOLERANCE
    && Math.abs(a.heightCm - b.heightCm) <= PROPERTY_TOLERANCE
}

function attachmentCount(wallId: string, contents: FloorContents): number {
  return [...contents.doorways, ...contents.windows, ...contents.items]
    .filter(entry => entry.wallId === wallId).length
}

function attachedCenter(entry: Attached, wall: Wall): Point {
  const offset = entry.elementKind === 'item'
    ? (entry.position as WallPosition).offsetCm : entry.offsetCm
  return pointOnWall(wall, offset)
}

function setAttached(entry: Attached, wallId: string, offsetCm: number): void {
  entry.wallId = wallId
  if (entry.elementKind === 'item') (entry.position as WallPosition).offsetCm = offsetCm
  else entry.offsetCm = offsetCm
}

/** 合并共线、端点相接且属性相同的墙段；转角、分叉、断口或属性变化均不合并。 */
function mergePair(contents: FloorContents, a: Wall, b: Wall): Wall | null {
  const dir = direction(a)
  const projection = (point: Point) => (point.xCm - a.start.xCm) * dir.xCm + (point.yCm - a.start.yCm) * dir.yCm
  const points = [a.start, a.end, b.start, b.end]
  const low = Math.min(...points.map(projection))
  const high = Math.max(...points.map(projection))
  const merged: Wall = {
    ...a,
    start: { ...points.find(point => Math.abs(projection(point) - low) < EPS)! },
    end: { ...points.find(point => Math.abs(projection(point) - high) < EPS)! },
  }
  if (wallLength(merged) < MIN_WALL_CM) return null
  // 其余墙的端点落在这条直线上说明存在分叉，不能跨过分叉合并。
  for (const other of contents.walls) {
    if (other.id === a.id || other.id === b.id) continue
    for (const endpoint of [other.start, other.end]) {
      if (lineDistance(merged, endpoint) > LINE_TOLERANCE_CM) continue
      const at = projection(endpoint)
      if (at > low + LINE_TOLERANCE_CM && at < high - LINE_TOLERANCE_CM) return null
    }
  }
  const remapped: Attached[] = []
  for (const entry of [...contents.doorways, ...contents.windows, ...contents.items]) {
    if (entry.wallId !== a.id && entry.wallId !== b.id) continue
    const oldWall = entry.wallId === a.id ? a : b
    const widthCm = entry.elementKind === 'item' ? entry.dimensions.widthCm : entry.widthCm
    const center = attachedCenter(entry, oldWall)
    const offsetCm = Math.min(Math.max(projectOnWall(merged, center).offsetCm, widthCm / 2),
      wallLength(merged) - widthCm / 2)
    if (entry.elementKind === 'item' && entry.roomId
      && !wallItemRooms(contents.rooms, merged, offsetCm, widthCm, entry.dimensions.depthCm)
        .some(room => room.id === entry.roomId)) return null
    const next = { ...entry }
    setAttached(next, merged.id, offsetCm)
    remapped.push(next)
  }
  for (const entry of remapped) {
    const list = entry.elementKind === 'doorway' ? contents.doorways
      : entry.elementKind === 'window' ? contents.windows : contents.items
    const target = list.find(candidate => candidate.id === entry.id)
    if (target) Object.assign(target, entry)
  }
  return merged
}

export interface WallMergeResult {
  contents: FloorContents
  wallMap: Record<string, string>
}

function onSegment(point: Point, start: Point, end: Point): boolean {
  const dx = end.xCm - start.xCm
  const dy = end.yCm - start.yCm
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared < EPS) return false
  const cross = Math.abs(dx * (point.yCm - start.yCm) - dy * (point.xCm - start.xCm)) / Math.sqrt(lengthSquared)
  const projection = ((point.xCm - start.xCm) * dx + (point.yCm - start.yCm) * dy) / lengthSquared
  return cross <= LINE_TOLERANCE_CM && projection >= -EPS && projection <= 1 + EPS
}

/** 房间顶点只保留当前墙体节点，并补入落在房间边上的墙体端点。 */
function syncRoomsToWallNodes(contents: FloorContents): void {
  const nodes = contents.walls.flatMap(wall => [wall.start, wall.end])
  for (const room of contents.rooms) {
    const kept = room.vertices.map(point => ({ ...point }))
      .filter(point => nodes.some(node => distance(point, node) <= LINE_TOLERANCE_CM))
    const vertices = simplifyRoomVertices(kept.length >= 3 ? kept : room.vertices)
    const result: Point[] = []
    for (let i = 0; i < vertices.length; i++) {
      const start = vertices[i]
      const end = vertices[(i + 1) % vertices.length]
      result.push(start)
      const additions = nodes.filter(node => onSegment(node, start, end))
        .sort((a, b) => ((a.xCm - start.xCm) * (end.xCm - start.xCm) + (a.yCm - start.yCm) * (end.yCm - start.yCm))
          - ((b.xCm - start.xCm) * (end.xCm - start.xCm) + (b.yCm - start.yCm) * (end.yCm - start.yCm)))
      for (const node of additions) {
        if (result.some(existing => distance(existing, node) <= LINE_TOLERANCE_CM)) continue
        if (distance(node, end) <= LINE_TOLERANCE_CM) continue
        result.push({ ...node })
      }
    }
    room.vertices = simplifyRoomVertices(result)
  }
}

export function mergeWalls(source: FloorContents): WallMergeResult {
  const contents: FloorContents = {
    rooms: source.rooms.map(room => ({ ...room, vertices: simplifyRoomVertices(room.vertices) })),
    walls: source.walls.map(wall => ({ ...wall, start: { ...wall.start }, end: { ...wall.end } })),
    doorways: source.doorways.map(entry => ({ ...entry })),
    windows: source.windows.map(entry => ({ ...entry })),
    items: source.items.map(entry => ({ ...entry, position: { ...entry.position } })),
  }
  const wallMap: Record<string, string> = {}
  let changed = true
  while (changed) {
    changed = false
    outer: for (let i = 0; i < contents.walls.length; i++) {
      for (let j = i + 1; j < contents.walls.length; j++) {
        const a = contents.walls[i]
        const b = contents.walls[j]
        if (!collinear(a, b) || !sameProperties(a, b)) continue
        const dir = direction(a)
        const projection = (point: Point) => (point.xCm - a.start.xCm) * dir.xCm + (point.yCm - a.start.yCm) * dir.yCm
        const aSpan = [projection(a.start), projection(a.end)]
        const bSpan = [projection(b.start), projection(b.end)]
        if (Math.min(Math.max(...aSpan), Math.max(...bSpan)) - Math.max(Math.min(...aSpan), Math.min(...bSpan))
          < -LINE_TOLERANCE_CM) continue
        const master = attachmentCount(a.id, contents) >= attachmentCount(b.id, contents) ? a : b
        const absorbed = master === a ? b : a
        const merged = mergePair(contents, master, absorbed)
        if (!merged) continue
        const position = contents.walls.indexOf(master)
        contents.walls.splice(position, 1, merged)
        contents.walls = contents.walls.filter(wall => wall.id !== absorbed.id)
        for (const [oldId, target] of Object.entries(wallMap)) {
          if (target === absorbed.id) wallMap[oldId] = merged.id
        }
        wallMap[absorbed.id] = merged.id
        changed = true
        break outer
      }
    }
  }
  syncRoomsToWallNodes(contents)
  return { contents, wallMap }
}

/** 保存期间产生的新编辑同步映射到归并后的墙编号与沿墙偏移。 */
export function remapWallReferences(
  contents: FloorContents,
  oldWalls: readonly Wall[],
  newWalls: readonly Wall[],
  wallMap: Record<string, string>,
): void {
  const oldById = new Map(oldWalls.map(wall => [wall.id, wall]))
  const newById = new Map(newWalls.map(wall => [wall.id, wall]))
  const replaced = new Map<string, Wall>()
  contents.walls = contents.walls.flatMap(wall => {
    const mergedId = wallMap[wall.id]
    if (!mergedId) return [wall]
    const target = newById.get(mergedId)
    if (!target) return [wall]
    if (replaced.has(mergedId)) return []
    const copy = { ...target, start: { ...target.start }, end: { ...target.end } }
    replaced.set(mergedId, copy)
    return [copy]
  })
  for (const entry of [...contents.doorways, ...contents.windows, ...contents.items]) {
    const mergedId = entry.wallId ? wallMap[entry.wallId] : undefined
    if (!mergedId || !entry.wallId) continue
    const oldWall = oldById.get(entry.wallId)
    const newWall = newById.get(mergedId)
    if (!oldWall || !newWall) continue
    const widthCm = entry.elementKind === 'item' ? entry.dimensions.widthCm : entry.widthCm
    const center = attachedCenter(entry, oldWall)
    setAttached(entry, newWall.id, Math.min(Math.max(projectOnWall(newWall, center).offsetCm, widthCm / 2),
      wallLength(newWall) - widthCm / 2))
  }
}
