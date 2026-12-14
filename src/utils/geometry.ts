import type { Item, Point, Room, Wall } from '@/types/layout'

const GEOMETRY_EPSILON = 1e-7

export function wallVector(wall: Wall): Point {
  return { xCm: wall.end.xCm - wall.start.xCm, yCm: wall.end.yCm - wall.start.yCm }
}

export function wallLength(wall: Wall): number {
  const { xCm, yCm } = wallVector(wall)
  return Math.hypot(xCm, yCm)
}

export function wallAngleDeg(wall: Wall): number {
  const { xCm, yCm } = wallVector(wall)
  return Math.atan2(yCm, xCm) * 180 / Math.PI
}

export function pointOnWall(wall: Wall, offsetCm: number): Point {
  const length = wallLength(wall) || 1
  const { xCm, yCm } = wallVector(wall)
  return {
    xCm: wall.start.xCm + (xCm / length) * offsetCm,
    yCm: wall.start.yCm + (yCm / length) * offsetCm,
  }
}

export function projectOnWall(wall: Wall, point: Point): { offsetCm: number; distanceCm: number } {
  const length = wallLength(wall) || 1
  const { xCm, yCm } = wallVector(wall)
  const raw = ((point.xCm - wall.start.xCm) * xCm + (point.yCm - wall.start.yCm) * yCm) / length
  const offsetCm = clampValue(raw, 0, length)
  const projected = pointOnWall(wall, offsetCm)
  return {
    offsetCm,
    distanceCm: Math.hypot(point.xCm - projected.xCm, point.yCm - projected.yCm),
  }
}

export function nearestWall(
  walls: readonly Wall[],
  point: Point,
  toleranceCm: number,
): { wall: Wall; offsetCm: number } | null {
  let best: { wall: Wall; offsetCm: number; distanceCm: number } | null = null
  for (const wall of walls) {
    const projection = projectOnWall(wall, point)
    if (projection.distanceCm > toleranceCm) continue
    if (!best || projection.distanceCm < best.distanceCm) {
      best = { wall, offsetCm: projection.offsetCm, distanceCm: projection.distanceCm }
    }
  }
  return best ? { wall: best.wall, offsetCm: best.offsetCm } : null
}

export function rotatePoint(point: Point, origin: Point, degrees: number): Point {
  const radians = degrees * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const dx = point.xCm - origin.xCm
  const dy = point.yCm - origin.yCm
  return {
    xCm: origin.xCm + dx * cos - dy * sin,
    yCm: origin.yCm + dx * sin + dy * cos,
  }
}

export function boxFootprint(center: Point, widthCm: number, depthCm: number, rotationDeg: number): Point[] {
  const halfWidth = widthCm / 2
  const halfDepth = depthCm / 2
  return [
    { xCm: center.xCm - halfWidth, yCm: center.yCm - halfDepth },
    { xCm: center.xCm + halfWidth, yCm: center.yCm - halfDepth },
    { xCm: center.xCm + halfWidth, yCm: center.yCm + halfDepth },
    { xCm: center.xCm - halfWidth, yCm: center.yCm + halfDepth },
  ].map(corner => rotatePoint(corner, center, rotationDeg))
}

function wallItemCenter(item: Item, wall: Wall): Point {
  return pointOnWall(wall, (item.position as { offsetCm: number }).offsetCm)
}

/** 2D 平面投影：地面与吊顶物品以中心点旋转，墙面物品沿墙摆放。 */
export function itemFootprint(item: Item, wall?: Wall | null): Point[] {
  if (item.anchorType === 'wall') {
    if (!wall) return []
    return boxFootprint(wallItemCenter(item, wall), item.dimensions.widthCm, item.dimensions.depthCm,
      wallAngleDeg(wall))
  }
  const position = item.position as Point
  return boxFootprint(position, item.dimensions.widthCm, item.dimensions.depthCm, item.rotationDeg)
}

export function itemCenter(item: Item, wall?: Wall | null): Point {
  if (item.anchorType === 'wall' && wall) return wallItemCenter(item, wall)
  const position = item.position as Point
  return { xCm: position.xCm, yCm: position.yCm }
}

function orientation(start: Point, end: Point, point: Point): number {
  return (end.xCm - start.xCm) * (point.yCm - start.yCm)
    - (end.yCm - start.yCm) * (point.xCm - start.xCm)
}

function pointOnSegment(point: Point, start: Point, end: Point): boolean {
  return Math.abs(orientation(start, end, point)) <= GEOMETRY_EPSILON
    && point.xCm >= Math.min(start.xCm, end.xCm) - GEOMETRY_EPSILON
    && point.xCm <= Math.max(start.xCm, end.xCm) + GEOMETRY_EPSILON
    && point.yCm >= Math.min(start.yCm, end.yCm) - GEOMETRY_EPSILON
    && point.yCm <= Math.max(start.yCm, end.yCm) + GEOMETRY_EPSILON
}

function segmentsCross(start: Point, end: Point, otherStart: Point, otherEnd: Point): boolean {
  return orientation(start, end, otherStart) * orientation(start, end, otherEnd) < 0
    && orientation(otherStart, otherEnd, start) * orientation(otherStart, otherEnd, end) < 0
}

function segmentsIntersect(start: Point, end: Point, otherStart: Point, otherEnd: Point): boolean {
  return pointOnSegment(otherStart, start, end) || pointOnSegment(otherEnd, start, end)
    || pointOnSegment(start, otherStart, otherEnd) || pointOnSegment(end, otherStart, otherEnd)
    || segmentsCross(start, end, otherStart, otherEnd)
}

export function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const currentPoint = polygon[index]
    const previousPoint = polygon[previous]
    const crosses = (currentPoint.yCm > point.yCm) !== (previousPoint.yCm > point.yCm)
      && point.xCm < ((previousPoint.xCm - currentPoint.xCm) * (point.yCm - currentPoint.yCm))
        / (previousPoint.yCm - currentPoint.yCm) + currentPoint.xCm
    if (crosses) inside = !inside
  }
  return inside
}

export function polygonTouchesPoint(polygon: readonly Point[], point: Point): boolean {
  return polygon.some((start, index) => pointOnSegment(point, start, polygon[(index + 1) % polygon.length]))
}

export function polygonCoversPoint(polygon: readonly Point[], point: Point): boolean {
  return polygonTouchesPoint(polygon, point) || pointInPolygon(point, polygon)
}

export function polygonCoversPolygon(outer: readonly Point[], inner: readonly Point[]): boolean {
  if (inner.length === 0) return false
  return inner.every((start, index) => {
    const end = inner[(index + 1) % inner.length]
    if (!polygonCoversPoint(outer, start)
      || outer.some((point, edge) => segmentsCross(start, end, point, outer[(edge + 1) % outer.length]))) {
      return false
    }
    const axis = Math.abs(end.xCm - start.xCm) >= Math.abs(end.yCm - start.yCm) ? 'xCm' : 'yCm'
    const checkpoints = [start, end, ...outer.filter(point => pointOnSegment(point, start, end))]
      .sort((left, right) => left[axis] - right[axis])
    return checkpoints.slice(1).every((point, part) => polygonCoversPoint(outer, {
      xCm: (point.xCm + checkpoints[part].xCm) / 2,
      yCm: (point.yCm + checkpoints[part].yCm) / 2,
    }))
  })
}

export function isSimplePolygon(polygon: readonly Point[]): boolean {
  if (polygon.length < 3 || polygonArea(polygon) <= GEOMETRY_EPSILON) return false
  for (let index = 0; index < polygon.length; index++) {
    const start = polygon[index]
    const end = polygon[(index + 1) % polygon.length]
    const next = polygon[(index + 2) % polygon.length]
    if (pointOnSegment(next, start, end) || pointOnSegment(start, end, next)) return false
    for (let other = index + 2; other < polygon.length; other++) {
      if (index === 0 && other === polygon.length - 1) continue
      if (segmentsIntersect(start, end, polygon[other], polygon[(other + 1) % polygon.length])) return false
    }
  }
  return true
}

function signedPolygonArea(polygon: readonly Point[]): number {
  if (polygon.length < 3) return 0
  let twiceArea = 0
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index]
    const next = polygon[(index + 1) % polygon.length]
    twiceArea += current.xCm * next.yCm - next.xCm * current.yCm
  }
  return twiceArea / 2
}

export function polygonArea(polygon: readonly Point[]): number {
  return Math.abs(signedPolygonArea(polygon))
}

export function polygonCenter(polygon: readonly Point[]): Point {
  if (polygon.length === 0) return { xCm: 0, yCm: 0 }
  let twiceArea = 0
  let x = 0
  let y = 0
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index]
    const next = polygon[(index + 1) % polygon.length]
    const cross = current.xCm * next.yCm - next.xCm * current.yCm
    twiceArea += cross
    x += (current.xCm + next.xCm) * cross
    y += (current.yCm + next.yCm) * cross
  }
  if (Math.abs(twiceArea) < GEOMETRY_EPSILON) {
    const total = polygon.reduce((sum, point) => ({
      xCm: sum.xCm + point.xCm,
      yCm: sum.yCm + point.yCm,
    }), { xCm: 0, yCm: 0 })
    return { xCm: total.xCm / polygon.length, yCm: total.yCm / polygon.length }
  }
  return { xCm: x / (3 * twiceArea), yCm: y / (3 * twiceArea) }
}

export function pointInRooms(rooms: readonly Room[], point: Point): Room | undefined {
  return rooms.find(room => pointInPolygon(point, room.vertices))
}

/** 地面与吊顶物品要求整块占地落在同一房间内。 */
export function findItemRoom(rooms: readonly Room[], item: Item, wall?: Wall | null): Room | undefined {
  if (item.anchorType === 'wall') {
    if (!wall) return undefined
    const center = wallItemCenter(item, wall)
    return rooms.find(room => item.roomId === room.id)
      ?? pointInRooms(rooms, center)
  }
  const footprint = itemFootprint(item)
  const matching = rooms.filter(room => polygonCoversPolygon(room.vertices, footprint))
  if (matching.length === 1) return matching[0]
  return matching.find(room => room.id === item.roomId)
}

function sideIsCovered(room: Room, wall: Wall, offsetCm: number, widthCm: number, sign: number): boolean {
  const length = wallLength(wall) || 1
  const { xCm, yCm } = wallVector(wall)
  const scale = sign * (wall.thicknessCm / 2 + 0.5)
  const probes = [offsetCm - widthCm / 2, offsetCm, offsetCm + widthCm / 2].map(offset => {
    const base = pointOnWall(wall, offset)
    return {
      xCm: base.xCm - (yCm / length) * scale,
      yCm: base.yCm + (xCm / length) * scale,
    }
  })
  return probes.every(probe => polygonCoversPoint(room.vertices, probe))
}

export function adjacentRoomIds(
  rooms: readonly Room[],
  wall: Wall,
  offsetCm: number,
  widthCm: number,
): { positive: string | null; negative: string | null } {
  let positive: string | null = null
  let negative: string | null = null
  for (const room of rooms) {
    if (!positive && sideIsCovered(room, wall, offsetCm, widthCm, 1)) positive = room.id
    if (!negative && sideIsCovered(room, wall, offsetCm, widthCm, -1)) negative = room.id
  }
  return { positive, negative }
}

export function doorwayRoomPair(
  rooms: readonly Room[],
  wall: Wall,
  offsetCm: number,
  widthCm: number,
): [string, string] | null {
  const { positive, negative } = adjacentRoomIds(rooms, wall, offsetCm, widthCm)
  if (!positive || !negative || positive === negative) return null
  return [positive, negative]
}

export function openingRoomId(
  rooms: readonly Room[],
  wall: Wall,
  offsetCm: number,
  widthCm: number,
): string | null {
  const { positive, negative } = adjacentRoomIds(rooms, wall, offsetCm, widthCm)
  return positive ?? negative
}

export function clampValue(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function normalizeAngle(degrees: number): number {
  return ((degrees % 360) + 360) % 360
}

export function roundCm(value: number): number {
  return Math.round(value * 10) / 10
}
