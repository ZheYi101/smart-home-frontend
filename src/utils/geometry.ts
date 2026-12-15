import type { Doorway, FloorContents, Item, Point, Room, Wall } from '@/types/layout'

const GEOMETRY_EPSILON = 1e-7
export const DOORWAY_CLEARANCE_CM = 60

export function spansOverlap(aOffset: number, aWidth: number, bOffset: number, bWidth: number): boolean {
  return Math.min(aOffset + aWidth / 2, bOffset + bWidth / 2)
    - Math.max(aOffset - aWidth / 2, bOffset - bWidth / 2) > GEOMETRY_EPSILON
}

/** 门口沿墙全宽、向两侧各留出通行深度，用于禁止家具堵门。 */
export function doorwayClearance(wall: Wall, doorway: Doorway): Point[] {
  const length = wallLength(wall) || 1
  const ux = (wall.end.xCm - wall.start.xCm) / length
  const uy = (wall.end.yCm - wall.start.yCm) / length
  const nx = -uy
  const ny = ux
  const center = pointOnWall(wall, doorway.offsetCm)
  const half = doorway.widthCm / 2
  const depth = wall.thicknessCm / 2 + DOORWAY_CLEARANCE_CM
  return [
    { xCm: center.xCm - ux * half - nx * depth, yCm: center.yCm - uy * half - ny * depth },
    { xCm: center.xCm + ux * half - nx * depth, yCm: center.yCm + uy * half - ny * depth },
    { xCm: center.xCm + ux * half + nx * depth, yCm: center.yCm + uy * half + ny * depth },
    { xCm: center.xCm - ux * half + nx * depth, yCm: center.yCm - uy * half + ny * depth },
  ]
}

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
      best = { wall, offsetCm: roundCm(projection.offsetCm), distanceCm: projection.distanceCm }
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

function offsetPoint(wall: Wall, offset: number, distance: number): Point {
  const point = pointOnWall(wall, offset)
  const vector = wallVector(wall)
  const scale = distance / (wallLength(wall) || 1)
  return { xCm: point.xCm - vector.yCm * scale, yCm: point.yCm + vector.xCm * scale }
}

// 与后端共用相同的内侧探测顺序，位置始终从墙中线向房间内部偏移。
export function wallItemCenter(wall: Wall, offset: number, depth: number, room?: Room): Point {
  for (const sign of [1, -1]) {
    if (room && polygonCoversPoint(room.vertices, offsetPoint(wall, offset, sign * (wall.thicknessCm / 2 + 1)))) {
      return offsetPoint(wall, offset, sign * (wall.thicknessCm + depth) / 2)
    }
  }
  return pointOnWall(wall, offset)
}

export function wallItemRooms(rooms: readonly Room[], wall: Wall, offset: number, width: number, depth: number) {
  return rooms.filter(room => {
    const center = wallItemCenter(wall, offset, depth, room)
    const mid = pointOnWall(wall, offset)
    if (center.xCm === mid.xCm && center.yCm === mid.yCm) return false
    return polygonCoversPolygon(room.vertices, boxFootprint(center, width, depth, wallAngleDeg(wall)))
  })
}

/** 共用同一墙段的顶点按原有距离比例跟随。门窗和挂件保留沿墙的局部坐标。 */
export function reshapeWall(contents: FloorContents, wallId: string, changes: Partial<Wall>) {
  const wall = contents.walls.find(entry => entry.id === wallId)
  if (!wall) return
  const next = { ...wall, ...changes }
  if ((changes.start || changes.end) && wallLength(wall) > GEOMETRY_EPSILON) {
    function follow(point: Point) {
      if (!pointOnSegment(point, wall!.start, wall!.end)) return point
      const fraction = projectOnWall(wall!, point).offsetCm / wallLength(wall!)
      return {
        xCm: next.start.xCm + fraction * (next.end.xCm - next.start.xCm),
        yCm: next.start.yCm + fraction * (next.end.yCm - next.start.yCm),
      }
    }
    for (const room of contents.rooms) room.vertices = room.vertices.map(follow)
    for (const edge of contents.walls) {
      if (edge.id === wallId) continue
      edge.start = follow(edge.start)
      edge.end = follow(edge.end)
    }
  }
  Object.assign(wall, next)
}

/** 2D 平面投影：地面与吊顶物品以中心点旋转，墙面物品沿墙摆放。 */
export function itemFootprint(item: Item, wall?: Wall | null, room?: Room): Point[] {
  if (item.anchorType === 'wall') {
    if (!wall) return []
    return boxFootprint(itemCenter(item, wall, room), item.dimensions.widthCm, item.dimensions.depthCm,
      wallAngleDeg(wall))
  }
  const position = item.position as Point
  return boxFootprint(position, item.dimensions.widthCm, item.dimensions.depthCm, item.rotationDeg)
}

export function itemCenter(item: Item, wall?: Wall | null, room?: Room): Point {
  if (item.anchorType === 'wall' && wall) {
    const position = item.position as { offsetCm: number }
    return wallItemCenter(wall, position.offsetCm, item.dimensions.depthCm, room)
  }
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

export function segmentsIntersect(start: Point, end: Point, otherStart: Point, otherEnd: Point): boolean {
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

// 边界上的点也属于房间。严格相交意味着越界，经过多边形顶点的情况分段检查。
export function coversSegment(outer: readonly Point[], start: Point, end: Point) {
  if (!polygonCoversPoint(outer, start) || !polygonCoversPoint(outer, end)
    || outer.some((point, edge) => segmentsCross(start, end, point, outer[(edge + 1) % outer.length]))) {
    return false
  }
  const axis = Math.abs(end.xCm - start.xCm) >= Math.abs(end.yCm - start.yCm) ? 'xCm' : 'yCm'
  const checkpoints = [start, end, ...outer.filter(point => pointOnSegment(point, start, end))]
    .sort((left, right) => left[axis] - right[axis])
  return checkpoints.slice(1).every((point, index) => polygonCoversPoint(outer, {
    xCm: (point.xCm + checkpoints[index].xCm) / 2,
    yCm: (point.yCm + checkpoints[index].yCm) / 2,
  }))
}

export function polygonCoversPolygon(outer: readonly Point[], inner: readonly Point[]): boolean {
  return !!inner.length && inner.every((start, index) =>
    coversSegment(outer, start, inner[(index + 1) % inner.length]))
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
    const { offsetCm } = item.position as { offsetCm: number }
    const available = wallItemRooms(rooms, wall, offsetCm, item.dimensions.widthCm, item.dimensions.depthCm)
    return available.find(room => room.id === item.roomId) ?? available[0]
  }
  const footprint = itemFootprint(item)
  const matching = rooms.filter(room => polygonCoversPolygon(room.vertices, footprint))
  if (matching.length === 1) return matching[0]
  return matching.find(room => room.id === item.roomId)
}

function sideIsCovered(room: Room, wall: Wall, offsetCm: number, widthCm: number, sign: number): boolean {
  const scale = sign * wall.thicknessCm / 2
  return coversSegment(room.vertices,
    offsetPoint(wall, offsetCm - widthCm / 2, scale),
    offsetPoint(wall, offsetCm + widthCm / 2, scale))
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
