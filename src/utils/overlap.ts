import type { LayoutItem } from '@/types/layout'

interface Vec {
  x: number
  y: number
}

const EPSILON = 0.01

function corners(item: LayoutItem): Vec[] {
  const radians = item.rotationDeg * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const halfWidth = item.widthCm / 2
  const halfDepth = item.depthCm / 2
  return [
    { x: -halfWidth, y: -halfDepth },
    { x: halfWidth, y: -halfDepth },
    { x: halfWidth, y: halfDepth },
    { x: -halfWidth, y: halfDepth },
  ].map(point => ({
    x: item.xCm + point.x * cos - point.y * sin,
    y: item.yCm + point.x * sin + point.y * cos,
  }))
}

function axes(points: Vec[]): Vec[] {
  return points.map((point, index) => {
    const next = points[(index + 1) % points.length]
    const edgeX = next.x - point.x
    const edgeY = next.y - point.y
    const length = Math.hypot(edgeX, edgeY) || 1
    return { x: -edgeY / length, y: edgeX / length }
  })
}

function project(points: Vec[], axis: Vec): { min: number; max: number } {
  const values = points.map(point => point.x * axis.x + point.y * axis.y)
  return { min: Math.min(...values), max: Math.max(...values) }
}

function separated(left: Vec[], right: Vec[], axis: Vec): boolean {
  const a = project(left, axis)
  const b = project(right, axis)
  return a.max <= b.min + EPSILON || b.max <= a.min + EPSILON
}

export function itemsOverlap(left: LayoutItem, right: LayoutItem): boolean {
  if (left.id === right.id) return false
  const leftCorners = corners(left)
  const rightCorners = corners(right)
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
