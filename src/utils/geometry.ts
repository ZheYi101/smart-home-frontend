import type { LayoutItem, Point, Room } from '@/types/layout'

const GEOMETRY_EPSILON = 1e-7
type ItemPlacement = Point & Pick<LayoutItem, 'widthCm' | 'depthCm' | 'rotationDeg'>

export function itemFootprint(item: ItemPlacement): Point[] {
  const radians = item.rotationDeg * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const width = item.widthCm / 2
  const depth = item.depthCm / 2
  return [[-width, -depth], [width, -depth], [width, depth], [-width, depth]].map(([x, y]) => ({
    xCm: item.xCm + (x * cos - y * sin),
    yCm: item.yCm + (x * sin + y * cos),
  }))
}

export function findItemRoom(rooms: readonly Room[], item: ItemPlacement): Room | undefined {
  const footprint = itemFootprint(item)
  const matching = rooms.filter(room => polygonCoversPolygon(room.boundary, footprint))
  return matching.length === 1 ? matching[0] : undefined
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

function polygonTouchesPoint(polygon: readonly Point[], point: Point): boolean {
  return polygon.some((start, index) => pointOnSegment(point, start, polygon[(index + 1) % polygon.length]))
}

export function polygonCoversPoint(polygon: readonly Point[], point: Point): boolean {
  return polygonTouchesPoint(polygon, point) || pointInPolygon(point, polygon)
}

export function polygonCoversPolygon(outer: readonly Point[], inner: readonly Point[]): boolean {
  return inner.every((start, index) => {
    const end = inner[(index + 1) % inner.length]
    if (!polygonCoversPoint(outer, start)
      || outer.some((point, edge) => segmentsCross(start, end, point, outer[(edge + 1) % outer.length]))) {
      return false
    }
    // Split at boundary vertices to catch a segment leaving and reentering through corners.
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
  if (polygonArea(polygon) <= GEOMETRY_EPSILON) return false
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

function sharesInteriorSide(start: Point, end: Point, otherStart: Point, otherEnd: Point, sameWinding: boolean): boolean {
  if (Math.abs(orientation(start, end, otherStart)) > GEOMETRY_EPSILON
    || Math.abs(orientation(start, end, otherEnd)) > GEOMETRY_EPSILON) return false
  const axis = Math.abs(end.xCm - start.xCm) >= Math.abs(end.yCm - start.yCm) ? 'xCm' : 'yCm'
  const sameDirection = (end[axis] > start[axis]) === (otherEnd[axis] > otherStart[axis])
  if (sameDirection !== sameWinding) return false
  const lower = Math.max(Math.min(start[axis], end[axis]), Math.min(otherStart[axis], otherEnd[axis]))
  const upper = Math.min(Math.max(start[axis], end[axis]), Math.max(otherStart[axis], otherEnd[axis]))
  return upper - lower > GEOMETRY_EPSILON
}

function hasInteriorPoint(polygon: readonly Point[], outer: readonly Point[]): boolean {
  const inside = (point: Point) => pointInPolygon(point, outer) && !polygonTouchesPoint(outer, point)
  return polygon.some((point, index) => {
    const next = polygon[(index + 1) % polygon.length]
    return inside(point) || inside({ xCm: (point.xCm + next.xCm) / 2, yCm: (point.yCm + next.yCm) / 2 })
  })
}

export function polygonInteriorsOverlap(left: readonly Point[], right: readonly Point[]): boolean {
  if (hasInteriorPoint(left, right) || hasInteriorPoint(right, left)) return true
  const sameWinding = (signedPolygonArea(left) > 0) === (signedPolygonArea(right) > 0)
  return left.some((start, index) => {
    const end = left[(index + 1) % left.length]
    return right.some((otherStart, otherIndex) => {
      const otherEnd = right[(otherIndex + 1) % right.length]
      return segmentsCross(start, end, otherStart, otherEnd)
        || sharesInteriorSide(start, end, otherStart, otherEnd, sameWinding)
    })
  })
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
  if (twiceArea === 0) {
    const total = polygon.reduce((sum, point) => ({
      xCm: sum.xCm + point.xCm,
      yCm: sum.yCm + point.yCm,
    }), { xCm: 0, yCm: 0 })
    return { xCm: total.xCm / polygon.length, yCm: total.yCm / polygon.length }
  }
  return { xCm: x / (3 * twiceArea), yCm: y / (3 * twiceArea) }
}

export function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function normalizeAngle(degrees: number): number {
  return ((degrees % 360) + 360) % 360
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
