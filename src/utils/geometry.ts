import type { Point } from '@/types/layout'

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

export function polygonArea(polygon: readonly Point[]): number {
  if (polygon.length < 3) return 0
  let twiceArea = 0
  for (let index = 0; index < polygon.length; index++) {
    const current = polygon[index]
    const next = polygon[(index + 1) % polygon.length]
    twiceArea += current.xCm * next.yCm - next.xCm * current.yCm
  }
  return Math.abs(twiceArea) / 2
}
