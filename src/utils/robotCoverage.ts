import type { Point } from '@/types/layout'
import type { TrailPoint } from '@/types/robot'

/**
 * 已扫区域覆盖图：把机器人轨迹换算成栅格上盖住的格子。
 * 轨迹每个 tick 只追加几个点，按数组引用缓存已算出的格子；
 * 新数组与上次缓存的前缀（点对象逐一相同）一致时接着算，否则全量重算。
 */
export interface GridOrigin {
  xCm: number
  yCm: number
}

interface CoverageCache {
  cells: Set<string>
  processed: number
}

const coverageCache = new WeakMap<readonly TrailPoint[], CoverageCache>()
// 上一次算到的轨迹与其缓存：后端追加轨迹给的是新数组，靠它接上旧前缀的进度。
let lastTrail: readonly TrailPoint[] | null = null
let lastCache: CoverageCache | null = null

const sharesPrefix = (a: readonly TrailPoint[], b: readonly TrailPoint[], count: number): boolean => {
  for (let index = 0; index < count; index++) if (a[index] !== b[index]) return false
  return true
}

/** 标记与采样点距离不超过 halfCm 的格子：先框出候选行列，再按格心距离筛选。 */
function markPoint(
  cells: Set<string>, xCm: number, yCm: number, cellCm: number, halfCm: number, origin: GridOrigin,
): void {
  const minCol = Math.floor((xCm - halfCm - origin.xCm) / cellCm)
  const maxCol = Math.floor((xCm + halfCm - origin.xCm) / cellCm)
  const minRow = Math.floor((yCm - halfCm - origin.yCm) / cellCm)
  const maxRow = Math.floor((yCm + halfCm - origin.yCm) / cellCm)
  for (let col = minCol; col <= maxCol; col++) {
    for (let row = minRow; row <= maxRow; row++) {
      const dx = origin.xCm + (col + 0.5) * cellCm - xCm
      const dy = origin.yCm + (row + 0.5) * cellCm - yCm
      if (dx * dx + dy * dy <= halfCm * halfCm) cells.add(`${col},${row}`)
    }
  }
}

function markSegment(
  cells: Set<string>, a: TrailPoint, b: TrailPoint, cellCm: number, halfCm: number, origin: GridOrigin,
): void {
  const dx = b.xCm - a.xCm
  const dy = b.yCm - a.yCm
  // 采样步长不超过半格：格心到线段的距离用最近采样点近似，误差小于半格。
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (cellCm / 2)))
  for (let index = 0; index <= steps; index++) {
    const t = index / steps
    markPoint(cells, a.xCm + dx * t, a.yCm + dy * t, cellCm, halfCm, origin)
  }
}

/** 轨迹盖住的格子（"col,row"）：起点单独标一次，每段按半格步长采样向外扩 halfWidthCm。 */
export function coveredCells(
  trail: readonly TrailPoint[] | null | undefined,
  cellCm = 25, halfWidthCm = 14, origin: GridOrigin = { xCm: 0, yCm: 0 },
): Set<string> {
  if (!trail?.length) return new Set()
  const cached = coverageCache.get(trail)
  if (cached && cached.processed === trail.length) return cached.cells
  let cells: Set<string>
  let from: number
  if (lastCache && lastTrail && trail.length > lastCache.processed
    && sharesPrefix(trail, lastTrail, lastCache.processed)) {
    cells = lastCache.cells
    from = lastCache.processed
  } else {
    cells = new Set()
    from = 0
  }
  if (from === 0) markPoint(cells, trail[0].xCm, trail[0].yCm, cellCm, halfWidthCm, origin)
  for (let index = Math.max(from, 1); index < trail.length; index++) {
    markSegment(cells, trail[index - 1], trail[index], cellCm, halfWidthCm, origin)
  }
  const entry: CoverageCache = { cells, processed: trail.length }
  coverageCache.set(trail, entry)
  lastTrail = trail
  lastCache = entry
  return cells
}

const round2 = (value: number) => Math.round(value * 100) / 100

/** 格子拼成一条 SVG path（每格左上角对齐栅格），图层只渲染一个 <path>。 */
export function cellsToPath(cells: Set<string>, cellCm = 25, origin: GridOrigin = { xCm: 0, yCm: 0 }): string {
  if (!cells?.size) return ''
  let d = ''
  for (const cell of cells) {
    const [col, row] = cell.split(',').map(Number)
    const x = round2(origin.xCm + col * cellCm)
    const y = round2(origin.yCm + row * cellCm)
    d += `M${x} ${y}h${cellCm}v${cellCm}h${-cellCm}z`
  }
  return d
}

/** 栅格原点取楼层房间顶点的最小值；没有房间时退回 (0,0)。 */
export function gridOrigin(rooms: readonly { vertices: readonly Point[] }[]): GridOrigin {
  let xCm = Number.POSITIVE_INFINITY
  let yCm = Number.POSITIVE_INFINITY
  for (const room of rooms ?? []) {
    for (const vertex of room.vertices) {
      xCm = Math.min(xCm, vertex.xCm)
      yCm = Math.min(yCm, vertex.yCm)
    }
  }
  return Number.isFinite(xCm) ? { xCm, yCm } : { xCm: 0, yCm: 0 }
}
