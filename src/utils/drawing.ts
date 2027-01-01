import type { FloorContents, Point, Room, Wall } from '@/types/layout'
import {
  coversSegment, isSimplePolygon, pointOnWall, polygonCoversPoint, polygonCoversPolygon,
  projectOnWall, segmentsIntersect, wallLength,
} from './geometry'

const EPS = 1e-6
export const GRID_CM = 20
export const MIN_WALL_CM = 10
export function distance(a: Point, b: Point) {
  return Math.hypot(a.xCm - b.xCm, a.yCm - b.yCm)
}
export function samePoint(a: Point, b: Point) {
  return distance(a, b) < EPS
}
export function edges(points: readonly Point[]) {
  return points.map((start, i) => ({ start, end: points[(i + 1) % points.length] }))
}
export function rectangle(a: Point, b: Point): Point[] {
  return [{ ...a }, { xCm: b.xCm, yCm: a.yCm }, { ...b }, { xCm: a.xCm, yCm: b.yCm }]
}

type SnapKind = '起点' | '端点' | '墙面' | '边界' | '对齐' | '网格' | '自由'
export interface Snap { point: Point; kind: SnapKind }
interface DrawingOptions {
  boundary: readonly Point[]
  walls: readonly Wall[]
  rooms: readonly Room[]
  grid: boolean
  tolerance: number
  origin?: Point
  first?: Point
  lockAxis?: boolean
  free?: boolean
}

/** 按屏幕像素吸附。端点优先，其次精确投影到有限墙段或楼层边线。 */
export function drawingSnap(raw: Point, options: DrawingOptions): Snap {
  const { walls, rooms, boundary, origin, first, tolerance } = options
  const round = (n: number) => options.grid ? Math.round(n / GRID_CM) * GRID_CM : Math.round(n * 10) / 10
  const point = { xCm: round(raw.xCm), yCm: round(raw.yCm) }
  const dx = origin ? Math.abs(raw.xCm - origin.xCm) : Infinity
  const dy = origin ? Math.abs(raw.yCm - origin.yCm) : Infinity
  const axis = dx < dy ? 'xCm' : 'yCm'
  const aligned = !!origin && (options.lockAxis || (!options.free && Math.min(dx, dy) <= tolerance))
  if (aligned) point[axis] = origin![axis]
  const hit = { ...raw }
  if (aligned) hit[axis] = point[axis]
  if (options.free) return { point: options.lockAxis ? hit : { ...raw }, kind: '自由' }
  const allowed = (p: Point) => !options.lockAxis || !origin || Math.abs(p[axis] - origin[axis]) < EPS
  if (first && allowed(first) && distance(hit, first) < tolerance * 1.25) {
    return { point: { ...first }, kind: '起点' }
  }
  const ends = [...walls.flatMap(w => [w.start, w.end]), ...rooms.flatMap(r => r.vertices), ...boundary]
  let nearest: Point | undefined
  let closest = tolerance
  for (const end of ends) {
    const d = distance(hit, end)
    if (d <= closest && allowed(end)) { nearest = end; closest = d }
  }
  if (nearest) return { point: { xCm: nearest.xCm, yCm: nearest.yCm }, kind: '端点' }

  let result: Snap | undefined
  const consider = (wall: Wall, kind: SnapKind) => {
    const onWall = projectOnWall(wall, hit)
    if (onWall.distanceCm >= closest || wallLength(wall) < EPS) return
    let snapped = pointOnWall(wall, projectOnWall(wall, point).offsetCm)
    if (aligned) {
      const change = wall.end[axis] - wall.start[axis]
      if (Math.abs(change) > EPS) {
        const t = (point[axis] - wall.start[axis]) / change
        if (t >= 0 && t <= 1) snapped = pointOnWall(wall, t * wallLength(wall))
      }
    }
    if (!allowed(snapped)) return
    closest = onWall.distanceCm
    result = { point: snapped, kind }
  }
  walls.forEach(wall => consider(wall, '墙面'))
  for (const edge of edges(boundary)) consider({ ...edge, id: '', thicknessCm: 0, heightCm: 0 }, '边界')
  return result ?? { point, kind: aligned ? '对齐' : options.grid ? '网格' : '自由' }
}

/** 将共线的既有墙投影到新线段上，只补齐未覆盖的区间。保留原墙编号与门窗。 */
export function missingWallParts(start: Point, end: Point, walls: readonly Wall[]) {
  const line = { start, end, thicknessCm: 0, heightCm: 0, id: '' }
  const length = distance(start, end)
  if (length < EPS) return []
  const dx = (end.xCm - start.xCm) / length
  const dy = (end.yCm - start.yCm) / length
  const offset = (p: Point) => dx * (p.xCm - start.xCm) + dy * (p.yCm - start.yCm)
  const collinear = (p: Point) => Math.abs(dx * (p.yCm - start.yCm) - dy * (p.xCm - start.xCm)) < EPS
  const covered = walls.flatMap(wall => {
    if (!collinear(wall.start) || !collinear(wall.end)) return []
    const a = offset(wall.start)
    const b = offset(wall.end)
    return [{ from: Math.max(0, Math.min(a, b)), to: Math.min(length, Math.max(a, b)) }]
  }).filter(span => span.to - span.from > EPS).sort((a, b) => a.from - b.from)

  const gaps: { start: Point; end: Point }[] = []
  let last = 0
  for (const { from, to } of [...covered, { from: length, to: length }]) {
    if (from > last + EPS) {
      gaps.push({ start: last === 0 ? { ...start } : pointOnWall(line, last),
        end: from === length ? { ...end } : pointOnWall(line, from) })
    }
    last = Math.max(last, to)
  }
  return gaps
}

export function wallIssue(start: Point, end: Point, boundary: Point[], walls: readonly Wall[]) {
  if (distance(start, end) < MIN_WALL_CM) return '墙段至少需要 10 cm，请再移远一点。'
  if (!coversSegment(boundary, start, end)) return '墙体须在本层轮廓内，换一个终点试试。'
  const parts = missingWallParts(start, end, walls)
  if (parts.length === 0) return '这里已有墙体。可从墙上另选起点。'
  if (parts.some(part => distance(part.start, part.end) < MIN_WALL_CM)) return '两段墙之间不足 10 cm，请对齐已有端点。'
  return ''
}

/** 从横截面判断两个简单多边形内部是否相交。交点和各顶点分带，允许共边与共点。 */
export function roomsOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  const left = edges(a)
  const right = edges(b)
  const ys = new Set([...a, ...b].map(point => point.yCm))
  for (const { start: p, end: q } of left) for (const { start: u, end: v } of right) {
    const cross = (r: Point, s: Point, t: Point) =>
      (s.xCm - r.xCm) * (t.yCm - r.yCm) - (s.yCm - r.yCm) * (t.xCm - r.xCm)
    const d1 = cross(p, q, u)
    const d2 = cross(p, q, v)
    const d3 = cross(u, v, p)
    const d4 = cross(u, v, q)
    if (Math.abs(d1) > EPS && Math.abs(d2) > EPS && d1 * d2 < 0 &&
        Math.abs(d3) > EPS && Math.abs(d4) > EPS && d3 * d4 < 0) return true
  }
  const cuts = [...ys].sort((m, n) => m - n)
  const span = (lines: typeof left, y: number) => lines.filter(({ start, end }) => (start.yCm > y) !== (end.yCm > y))
    .map(({ start, end }) => start.xCm + (y - start.yCm) * (end.xCm - start.xCm) / (end.yCm - start.yCm))
    .sort((m, n) => m - n)
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] < EPS) continue
    const y = (cuts[i] + cuts[i - 1]) / 2
    const xs = span(left, y)
    const other = span(right, y)
    for (let x = 1; x < xs.length; x += 2) for (let j = 1; j < other.length; j += 2) {
      if (Math.min(xs[x], other[j]) - Math.max(xs[x - 1], other[j - 1]) > EPS) return true
    }
  }
  return false
}

/** 平移墙体或拖动公共顶点时，在副本上验证受影响的轮廓。 */
export function geometryIssue(before: FloorContents, after: FloorContents, boundary: Point[]) {
  const wallBefore = new Map(before.walls.map(wall => [wall.id, wall]))
  for (const wall of after.walls) {
    const original = wallBefore.get(wall.id)
    if (original && samePoint(original.start, wall.start) && samePoint(original.end, wall.end)) continue
    if (wallLength(wall) < MIN_WALL_CM || !coversSegment(boundary, wall.start, wall.end)) {
      return '墙体不能超出本层，长度至少为 10 cm。'
    }
    const length = wallLength(wall)
    const short = [...after.doorways, ...after.windows].find(opening => opening.wallId === wall.id &&
      opening.offsetCm + opening.widthCm / 2 > length + EPS)
    if (short) return '缩短后放不下“' + short.name + '”。'
  }
  const roomBefore = new Map(before.rooms.map(room => [room.id, room]))
  for (const room of after.rooms) {
    const original = roomBefore.get(room.id)
    if (original && original.vertices.length === room.vertices.length
      && original.vertices.every((vertex, i) => samePoint(vertex, room.vertices[i]))) continue
    const issue = roomIssue(room.vertices, boundary, after.rooms.filter(other => other.id !== room.id))
    if (issue) return issue
  }
  return ''
}

const NODE_CONNECTION_TOLERANCE_CM = 1

/** 拒绝把节点移动到与它不相连的墙体上；房屋边界不是墙体，允许移动到边界上（越界仍由几何校验拦截）。 */
export function nodeMoveIssue(
  contents: FloorContents,
  previous: Point,
  proposed: Point,
): string {
  if (samePoint(previous, proposed)) return ''
  const connected = contents.walls.filter(wall =>
    projectOnWall(wall, previous).distanceCm <= NODE_CONNECTION_TOLERANCE_CM)
  if (connected.some(wall => projectOnWall(wall, proposed).distanceCm <= NODE_CONNECTION_TOLERANCE_CM)) return ''
  const unconnected = contents.walls.filter(wall => !connected.includes(wall))
  if (unconnected.some(wall => projectOnWall(wall, proposed).distanceCm <= NODE_CONNECTION_TOLERANCE_CM)) {
    return '不能把节点移动到与它不相连的墙体上；请在目标墙体上使用“分割”工具。'
  }
  return ''
}

/** 直接移动墙体节点及其共点端点/房间顶点，不做墙面投影吸附。 */
export function moveNode(contents: FloorContents, previous: Point, proposed: Point) {
  const move = (p: Point) => samePoint(p, previous) ? { ...proposed } : p
  for (const wall of contents.walls) {
    wall.start = move(wall.start)
    wall.end = move(wall.end)
  }
  for (const room of contents.rooms) room.vertices = room.vertices.map(move)
}

export function moveCorner(contents: FloorContents, previous: Point, proposed: Point) {
  // 丁字交点沿连续长墙滑动，墙角处则带动两端和相邻房间。
  let next = proposed
  for (const wall of contents.walls) {
    if (samePoint(previous, wall.start) || samePoint(previous, wall.end)) continue
    if (projectOnWall(wall, previous).distanceCm > EPS) continue
    next = pointOnWall(wall, projectOnWall(wall, proposed).offsetCm)
    break
  }
  moveNode(contents, previous, next)
}

export function pointIssue(path: readonly Point[], next: Point, boundary: readonly Point[]) {
  if (!polygonCoversPoint(boundary, next)) return '请在本层轮廓内落点。'
  if (!path.length) return ''
  const start = path[path.length - 1]
  if (samePoint(start, next)) return '这个点已经添加。请换个位置。'
  if (path.some(point => samePoint(next, point))) return '不能重复经过顶点。回到起点即可闭合。'
  if (!coversSegment(boundary, start, next)) return '这条边会穿出楼层，请沿轮廓添加转角。'
  for (let i = 1; i < path.length - 1; i++) {
    if (segmentsIntersect(start, next, path[i - 1], path[i])) return '新边与已有边相交，请换个位置。'
  }
  return ''
}

export function roomIssue(vertices: Point[], boundary: readonly Point[], rooms: readonly Room[]) {
  if (vertices.length < 3) return '房间至少需要 3 个顶点。'
  if (!isSimplePolygon(vertices)) return '房间轮廓交叉或没有面积，请退回上一步调整。'
  if (!polygonCoversPolygon(boundary, vertices)) return '房间超出本层轮廓，请调整顶点。'
  const collision = rooms.find(room => roomsOverlap(room.vertices, vertices))
  if (collision) return '与“' + collision.name + '”重叠。可以共用边线，房间内部不能重叠。'
  return ''
}
