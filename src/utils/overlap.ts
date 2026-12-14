import type { Item, Point } from '@/types/layout'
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

export function findOverlappingItemIds(items: readonly Item[]): string[] {
  const floorItems = items.filter(item => item.anchorType === 'floor')
  const ids = new Set<string>()
  for (let left = 0; left < floorItems.length; left++) {
    for (let right = left + 1; right < floorItems.length; right++) {
      const a = itemFootprint(floorItems[left])
      const b = itemFootprint(floorItems[right])
      if (footprintsOverlap(a, b)) {
        ids.add(floorItems[left].id)
        ids.add(floorItems[right].id)
      }
    }
  }
  return [...ids]
}
