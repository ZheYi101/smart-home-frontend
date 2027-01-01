import type { FloorContents, Point, Room, Wall } from '../types/layout'
import { doorwayRoomPair, findItemRoom, isSimplePolygon, openingRoomId, polygonArea, polygonCoversPolygon } from './geometry'
import { roomsOverlap } from './drawing'

const MERGE_TOLERANCE_CM = 1
const MIN_ROOM_AREA_CM2 = 5000
const EPSILON = 1e-6

interface GraphNode extends Point {
  id: number
}

interface GraphEdge {
  from: number
  to: number
}

function signedArea(polygon: readonly Point[]): number {
  let sum = 0
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index]
    const next = polygon[(index + 1) % polygon.length]
    sum += current.xCm * next.yCm - next.xCm * current.yCm
  }
  return sum / 2
}

function simplifyCycle(cycle: readonly number[]): number[] {
  const stack: number[] = []
  for (const vertex of cycle) {
    const existing = stack.lastIndexOf(vertex)
    if (existing >= 0) {
      stack.length = existing + 1
    } else {
      stack.push(vertex)
    }
  }
  return stack
}

function mergePoint(nodes: GraphNode[], point: Point): number {
  const existing = nodes.find(node =>
    Math.hypot(node.xCm - point.xCm, node.yCm - point.yCm) <= MERGE_TOLERANCE_CM)
  if (existing) return existing.id
  const node: GraphNode = { id: nodes.length, ...point }
  nodes.push(node)
  return node.id
}

function isPointOnSegment(point: Point, start: Point, end: Point): boolean {
  const dx = end.xCm - start.xCm
  const dy = end.yCm - start.yCm
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared < EPSILON) {
    return Math.hypot(point.xCm - start.xCm, point.yCm - start.yCm) <= MERGE_TOLERANCE_CM
  }
  const t = ((point.xCm - start.xCm) * dx + (point.yCm - start.yCm) * dy) / lengthSquared
  if (t < -EPSILON || t > 1 + EPSILON) return false
  const projectionX = start.xCm + t * dx
  const projectionY = start.yCm + t * dy
  return Math.hypot(point.xCm - projectionX, point.yCm - projectionY) <= MERGE_TOLERANCE_CM
}

function segmentIntersection(
  a1: Point,
  a2: Point,
  b1: Point,
  b2: Point,
): Point | null {
  const aDx = a2.xCm - a1.xCm
  const aDy = a2.yCm - a1.yCm
  const bDx = b2.xCm - b1.xCm
  const bDy = b2.yCm - b1.yCm
  const denominator = aDx * bDy - aDy * bDx
  if (Math.abs(denominator) < EPSILON) return null
  const t = ((b1.xCm - a1.xCm) * bDy - (b1.yCm - a1.yCm) * bDx) / denominator
  const u = ((b1.xCm - a1.xCm) * aDy - (b1.yCm - a1.yCm) * aDx) / denominator
  if (t < -EPSILON || t > 1 + EPSILON || u < -EPSILON || u > 1 + EPSILON) return null
  return { xCm: a1.xCm + t * aDx, yCm: a1.yCm + t * aDy }
}

function buildGraph(walls: readonly Wall[]): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const nodes: GraphNode[] = []
  const edges: GraphEdge[] = []
  const edgeKeys = new Set<string>()
  const pointsByWall: Point[][] = walls.map(wall => [
    { xCm: wall.start.xCm, yCm: wall.start.yCm },
    { xCm: wall.end.xCm, yCm: wall.end.yCm },
  ])

  for (let left = 0; left < walls.length; left++) {
    for (let right = left + 1; right < walls.length; right++) {
      const [a1, a2] = pointsByWall[left]
      const [b1, b2] = pointsByWall[right]
      const intersection = segmentIntersection(a1, a2, b1, b2)
      if (intersection) {
        pointsByWall[left].push(intersection)
        pointsByWall[right].push(intersection)
      }
      for (const point of [b1, b2]) {
        if (isPointOnSegment(point, a1, a2)) pointsByWall[left].push(point)
      }
      for (const point of [a1, a2]) {
        if (isPointOnSegment(point, b1, b2)) pointsByWall[right].push(point)
      }
    }
  }

  for (let index = 0; index < walls.length; index++) {
    const wall = walls[index]
    const start = pointsByWall[index][0]
    const end = pointsByWall[index][1]
    const dx = end.xCm - start.xCm
    const dy = end.yCm - start.yCm
    const lengthSquared = dx * dx + dy * dy
    if (lengthSquared < EPSILON) continue

    const sorted = pointsByWall[index]
      .slice()
      .sort((left, right) =>
        ((left.xCm - start.xCm) * dx + (left.yCm - start.yCm) * dy) / lengthSquared
        - ((right.xCm - start.xCm) * dx + (right.yCm - start.yCm) * dy) / lengthSquared)

    const unique: Point[] = []
    for (const point of sorted) {
      const previous = unique[unique.length - 1]
      if (!previous
        || Math.hypot(point.xCm - previous.xCm, point.yCm - previous.yCm) > MERGE_TOLERANCE_CM) {
        unique.push(point)
      }
    }

    for (let pointIndex = 0; pointIndex < unique.length - 1; pointIndex++) {
      const from = mergePoint(nodes, unique[pointIndex])
      const to = mergePoint(nodes, unique[pointIndex + 1])
      if (from === to) continue
      const key = `${Math.min(from, to)}:${Math.max(from, to)}`
      if (edgeKeys.has(key)) continue
      edgeKeys.add(key)
      edges.push({ from, to })
    }
  }

  return { nodes, edges }
}

export function facesFromWalls(walls: readonly Wall[], minArea = MIN_ROOM_AREA_CM2): Point[][] {
  if (walls.length < 3) return []
  const { nodes, edges } = buildGraph(walls)
  if (nodes.length < 3 || edges.length < 3) return []

  const adjacency = new Map<number, number[]>()
  for (const node of nodes) adjacency.set(node.id, [])
  for (const edge of edges) {
    adjacency.get(edge.from)?.push(edge.to)
    adjacency.get(edge.to)?.push(edge.from)
  }
  for (const [id, neighbors] of adjacency) {
    const origin = nodes[id]
    neighbors.sort((left, right) =>
      Math.atan2(nodes[left].yCm - origin.yCm, nodes[left].xCm - origin.xCm)
      - Math.atan2(nodes[right].yCm - origin.yCm, nodes[right].xCm - origin.xCm))
  }

  // 先剥掉悬空枝条。否则从未闭合的支线出发时，会把相连的闭合面一起截掉。
  const leaves = [...adjacency.keys()].filter(id => adjacency.get(id)?.length === 1)
  while (leaves.length) {
    const id = leaves.pop()!
    const [other] = adjacency.get(id) ?? []
    if (other === undefined) continue
    adjacency.set(id, [])
    const rest = adjacency.get(other)!.filter(next => next !== id)
    adjacency.set(other, rest)
    if (rest.length === 1) leaves.push(other)
  }

  const visited = new Set<string>()
  const seenFaces = new Set<string>()
  const faces: Point[][] = []
  const stepLimit = edges.length * 2 + 4

  for (const [from, neighbors] of adjacency) {
    for (const to of neighbors) {
      if (visited.has(`${from}:${to}`)) continue
      const cycle: number[] = []
      let previous = from
      let current = to
      let steps = 0
      while (steps++ < stepLimit) {
        visited.add(`${previous}:${current}`)
        cycle.push(previous)
        const candidates = adjacency.get(current) ?? []
        const index = candidates.indexOf(previous)
        if (index < 0) break
        const next = candidates[(index - 1 + candidates.length) % candidates.length]
        previous = current
        current = next
        if (previous === from && current === to) break
      }
      if (previous !== from || current !== to) continue
      const simplified = simplifyCycle(cycle)
      if (simplified.length < 3) continue

      const boundary = simplified.map(id => ({ xCm: nodes[id].xCm, yCm: nodes[id].yCm }))
      if (signedArea(boundary) < minArea || !isSimplePolygon(boundary)) continue
      const key = boundary
        .map(point => `${Math.round(point.xCm)},${Math.round(point.yCm)}`)
        .sort()
        .join('|')
      if (seenFaces.has(key)) continue
      seenFaces.add(key)
      faces.push(boundary)
    }
  }

  return faces.sort((left, right) => signedArea(right) - signedArea(left))
}

export function detectClosedRooms(walls: readonly Wall[]): Point[][] {
  return facesFromWalls(walls)
}

export function filterNewRooms(candidates: readonly Point[][], existing: readonly Room[]): Point[][] {
  const result: Point[][] = []
  // 嵌套闭环无法表示为带洞房间，只取内圈。凹多边形的质心可能落到邻室。
  for (const candidate of [...candidates].sort((a, b) => polygonArea(a) - polygonArea(b))) {
    if (existing.some(room => roomsOverlap(room.vertices, candidate))) continue
    if (result.some(other => roomsOverlap(other, candidate))) continue
    result.push(candidate)
  }
  return result
}

export interface Detection {
  next: FloorContents
  added: number
  divided: string[]
  blocked: string[]
}

// 自动识别只处理与本次落笔共边的区域，避免把用户之前刻意留空的闭环也生成房间。
function alongStroke(vertices: Point[], { start, end }: Pick<Wall, 'start' | 'end'>) {
  const dx = end.xCm - start.xCm
  const dy = end.yCm - start.yCm
  const length = Math.hypot(dx, dy)
  if (!length) return false
  const onLine = (p: Point) => Math.abs(dx * (p.yCm - start.yCm) - dy * (p.xCm - start.xCm)) / length < .01
  const project = (p: Point) => ((p.xCm - start.xCm) * dx + (p.yCm - start.yCm) * dy) / length
  return vertices.some((a, index) => {
    const b = vertices[(index + 1) % vertices.length]
    if (!onLine(a) || !onLine(b)) return false
    const left = Math.min(project(a), project(b))
    const right = Math.max(project(a), project(b))
    return Math.min(length, right) - Math.max(0, left) > .01
  })
}

/** 只分割完整铺满原房间的闭合面。在副本中同步归属，物品跨隔墙时不改变房间。 */
export function recognizeRooms(
  source: FloorContents, boundary: Point[], makeRoom: (vertices: Point[], existing: Room[]) => Room,
  stroke?: Pick<Wall, 'start' | 'end'>,
): Detection {
  const next: FloorContents = JSON.parse(JSON.stringify(source))
  const candidates = filterNewRooms(detectClosedRooms(next.walls)
    .filter(vertices => polygonCoversPolygon(boundary, vertices)), [])
  const divided: string[] = []
  const blocked: string[] = []
  const spaces = filterNewRooms(candidates, source.rooms)
    .filter(vertices => !stroke || alongStroke(vertices, stroke))
  for (const vertices of spaces) next.rooms.push(makeRoom(vertices, next.rooms))
  for (const room of source.rooms) {
    const parts = candidates.filter(vertices => polygonCoversPolygon(room.vertices, vertices))
      .sort((a, b) => polygonArea(b) - polygonArea(a))
    if (parts.length < 2 || (stroke && !parts.some(vertices => alongStroke(vertices, stroke)))) continue
    const total = parts.reduce((sum, vertices) => sum + polygonArea(vertices), 0)
    if (Math.abs(total - polygonArea(room.vertices)) > .01) {
      blocked.push('“' + room.name + '”内的隔墙没有完整连接到边界。')
      continue
    }
    const children: Room[] = [{ ...room, vertices: parts[0] }]
    for (const vertices of parts.slice(1)) {
      const child = makeRoom(vertices, [...next.rooms, ...children.slice(1)])
      children.push({ ...child, floorOffsetCm: room.floorOffsetCm, ceilingHeightCm: room.ceilingHeightCm })
    }
    const all = next.rooms.flatMap(existing => existing.id === room.id ? children : [existing])
    const wall = (id?: string | null) => next.walls.find(entry => entry.id === id)
    const moves = next.items.filter(item => item.roomId === room.id).map(item => ({
      item, to: findItemRoom(children, item, wall(item.wallId)),
    }))
    const doors = next.doorways.filter(door => door.roomIds.includes(room.id)).map(door => {
      const edge = wall(door.wallId)
      return { door, pair: edge && doorwayRoomPair(all, edge, door.offsetCm, door.widthCm) }
    })
    const windows = next.windows.filter(win => win.roomId === room.id).map(win => {
      const edge = wall(win.wallId)
      return { win, id: edge && openingRoomId(children, edge, win.offsetCm, win.widthCm) }
    })
    const crossed = moves.find(move => !move.to)?.item ?? doors.find(move => !move.pair)?.door ??
      windows.find(move => !move.id)?.win
    if (crossed) {
      blocked.push('隔墙经过“' + crossed.name + '”，请先移动它，再识别“' + room.name + '”。')
      continue
    }
    next.rooms = all
    moves.forEach(({ item, to }) => { item.roomId = to!.id })
    doors.forEach(({ door, pair }) => { door.roomIds = pair! })
    windows.forEach(({ win, id }) => { win.roomId = id! })
    divided.push(room.name)
  }
  return { next, added: next.rooms.length - source.rooms.length, divided, blocked }
}
