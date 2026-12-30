import type { Point } from '@/types/layout'

/** 用相邻顶点的横坐标切成梯形。每一带里按奇偶规则填充，凹角和内缩处不铺地板。 */
export function slabGeometry(points: Point[], bottomCm: number, topCm: number) {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const edges = points.map((a, i) => ({ a, b: points[(i + 1) % points.length] }))
  const xs = [...new Set(points.map(p => p.xCm))].sort((a, b) => a - b)
  const vertex = (x: number, h: number, y: number, nx: number, nh: number, ny: number) => {
    positions.push(x / 100, h / 100, y / 100)
    normals.push(nx, nh, ny)
  }
  for (let i = 1; i < xs.length; i++) {
    const x0 = xs[i - 1]
    const x1 = xs[i]
    const mid = (x0 + x1) / 2
    const slices = edges.filter(({ a, b }) => (a.xCm < mid) !== (b.xCm < mid))
      .map(({ a, b }) => (x: number) => a.yCm + (b.yCm - a.yCm) * (x - a.xCm) / (b.xCm - a.xCm))
      .sort((a, b) => a(mid) - b(mid))
    for (let j = 1; j < slices.length; j += 2) {
      const near = slices[j - 1]
      const far = slices[j]
      const k = positions.length / 3
      vertex(x0, topCm, near(x0), 0, 1, 0)
      vertex(x0, topCm, far(x0), 0, 1, 0)
      vertex(x1, topCm, far(x1), 0, 1, 0)
      vertex(x1, topCm, near(x1), 0, 1, 0)
      if (far(x0) > near(x0)) indices.push(k, k + 1, k + 2)
      if (far(x1) > near(x1)) indices.push(k, k + 2, k + 3)
    }
  }
  const winding = Math.sign(edges.reduce((area, { a, b }) => area + a.xCm * b.yCm - b.xCm * a.yCm, 0))
  for (const { a, b } of edges) {
    const dx = b.xCm - a.xCm
    const dy = b.yCm - a.yCm
    const length = Math.hypot(dx, dy)
    if (length < 0.001 || topCm <= bottomCm) continue
    const nx = winding * dy / length
    const ny = -winding * dx / length
    const k = positions.length / 3
    vertex(a.xCm, topCm, a.yCm, nx, 0, ny)
    vertex(b.xCm, topCm, b.yCm, nx, 0, ny)
    vertex(b.xCm, bottomCm, b.yCm, nx, 0, ny)
    vertex(a.xCm, bottomCm, a.yCm, nx, 0, ny)
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3)
  }
  return { positions, indices, normals }
}

/** 标注向上让出模型本体，靠近顶部时改向下，碰撞时就近换行。 */
export function placeTags<T extends { x: number; y: number; label: string }>(
  targets: T[], width: number, height: number, compact = false, lift = 0,
) {
  const placed: { x: number; y: number; half: number }[] = []
  const directions = compact ? [[0, 1], [0, -1], [1, 0], [-1, 0]] : [[0, 1], [0, -1]]
  const limit = compact ? Math.max(width, height) : height
  return targets.map(target => {
    const textWidth = compact ? 0 : Array.from(target.label).reduce((total, char) =>
      total + (/[^\x00-\xff]/.test(char) ? 12 : 7), 0)
    const touch = lift >= 40
    const half = compact ? (touch ? 17 : 14) : Math.min(176, textWidth + 36, Math.max(1, width - 10)) / 2
    const left = half + 5
    const right = width - left
    const origin = Math.max(left, Math.min(right, target.x))
    const minY = compact || origin + half > width - 220 ? 64 : 18
    const maxY = Math.max(minY, height - 50)
    const home = Math.min(maxY, Math.max(minY, target.y - lift < minY ? target.y + lift : target.y - lift))
    let x = origin
    let y = home
    // 给可点的模型本体也留空间，防止门锁图标挡住邻近的灯或空调。
    const spacing = touch ? 46 : 35
    const clearance = touch ? 28 : 21
    let fallback: { x: number; y: number } | undefined
    search: for (let offset = 0; offset <= limit; offset += spacing) {
      for (const [dx, dy] of offset === 0 ? [[0, 0]] : directions) {
        const cx = origin + offset * dx
        const cy = home + offset * dy
        if (cx < left || cx > right || cy < minY || cy > maxY) continue
        if (placed.some(p => Math.abs(p.x - cx) < Math.max(p.half + half + 5, spacing - 1) && Math.abs(p.y - cy) < spacing - 1)) continue
        if (lift > 0 && targets.some(other => Math.abs(other.x - cx) < Math.max(half + 7, clearance) &&
          Math.abs(other.y - cy) < clearance)) {
          fallback ??= { x: cx, y: cy }
          continue
        }
        x = cx
        y = cy
        fallback = undefined
        break search
      }
    }
    if (fallback) ({ x, y } = fallback)
    placed.push({ x, y, half })
    return { ...target, anchorX: target.x, anchorY: target.y, x, y }
  })
}
