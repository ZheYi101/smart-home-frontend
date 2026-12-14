import type { Point, Room, Wall } from '../types/layout'
import { pointInPolygon, polygonCenter } from './geometry'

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

export function detectClosedRooms(walls: readonly Wall[]): Point[][] {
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
      if (signedArea(boundary) <= MIN_ROOM_AREA_CM2) continue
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

export function filterNewRooms(candidates: readonly Point[][], existing: readonly Room[]): Point[][] {
  return candidates.filter((candidate, index) => {
    const center = polygonCenter(candidate)
    const containsOtherCandidate = candidates.some((other, otherIndex) =>
      otherIndex !== index && pointInPolygon(polygonCenter(other), candidate))
    if (containsOtherCandidate) return false
    return !existing.some(room => {
      const roomCenter = polygonCenter(room.vertices)
      return pointInPolygon(center, room.vertices) || pointInPolygon(roomCenter, candidate)
    })
  })
}
