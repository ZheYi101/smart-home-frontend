import type { LayoutItem, Point } from '@/types/layout'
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

export function itemsOverlap(left: LayoutItem, right: LayoutItem): boolean {
  if (left.id === right.id) return false
  const leftCorners = itemFootprint(left)
  const rightCorners = itemFootprint(right)
  return [...axes(leftCorners), ...axes(rightCorners)]
    .every(axis => !separated(leftCorners, rightCorners, axis))
}

export function findOverlappingItemIds(items: readonly LayoutItem[]): string[] {
  const ids = new Set<string>()
  for (let left = 0; left < items.length; left++) {
    for (let right = left + 1; right < items.length; right++) {
      if (itemsOverlap(items[left], items[right])) {
        ids.add(items[left].id)
        ids.add(items[right].id)
      }
    }
  }
  return [...ids]
}
