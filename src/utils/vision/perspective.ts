/** 仅用于平面纸张。顺时针框选四角，以投影逆采样恢复矩形，实景照片不做尺寸推断。 */
export type Corner = { x: number; y: number }
export type Quad = [Corner, Corner, Corner, Corner]
interface Pixels { width: number; height: number; data: Uint8ClampedArray }

export function cornersIssue(quad: Quad, width: number, height: number) {
  let twiceArea = 0
  for (let i = 0; i < 4; i++) {
    const a = quad[i], b = quad[(i + 1) % 4], c = quad[(i + 2) % 4]
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y) || a.x < 0 || a.x >= width || a.y < 0 || a.y >= height) {
      return '请把四个角放在图片内。'
    }
    if (Math.hypot(a.x - b.x, a.y - b.y) < 24) return '选区太小，请拉开四角。'
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 1) {
      return '角点不能交叉或凹进。请从左上角开始，沿顺时针排列。'
    }
    twiceArea += a.x * b.y - a.y * b.x
  }
  return twiceArea < Math.max(2048, width * height * .01) ? '选区太小，请框选整张图纸。' : ''
}

export function rectifyPixels(source: Pixels, quad: Quad): Pixels {
  const error = cornersIssue(quad, source.width, source.height)
  if (error) throw new Error(error)
  const [p, q, r, s] = quad
  const length = (a: Corner, b: Corner) => Math.hypot(b.x - a.x, b.y - a.y)
  const w = Math.max(length(p, q), length(s, r)), h = Math.max(length(p, s), length(q, r))
  const scale = Math.min(1, 1599 / Math.max(w, h))
  const width = Math.round(w * scale) + 1, height = Math.round(h * scale) + 1
  const data = new Uint8ClampedArray(width * height * 4)

  // 单位正方形到四边形的单应矩阵，右下角系数归一为 1。
  const dx = q.x - r.x, dy = q.y - r.y, ex = s.x - r.x, ey = s.y - r.y
  const sx = p.x - q.x + r.x - s.x, sy = p.y - q.y + r.y - s.y
  const det = dx * ey - ex * dy
  const g = (sx * ey - ex * sy) / det, k = (dx * sy - sx * dy) / det
  const ax = q.x * (1 + g) - p.x, bx = s.x * (1 + k) - p.x
  const ay = q.y * (1 + g) - p.y, by = s.y * (1 + k) - p.y
  const stride = source.width * 4, pixels = source.data
  for (let j = 0; j < height; j++) {
    const v = j / (height - 1)
    for (let i = 0; i < width; i++) {
      const u = i / (width - 1), divisor = 1 + g * u + k * v
      const x = Math.min(source.width - 1, Math.max(0, (ax * u + bx * v + p.x) / divisor))
      const y = Math.min(source.height - 1, Math.max(0, (ay * u + by * v + p.y) / divisor))
      const left = Math.min(source.width - 2, Math.floor(x)), top = Math.min(source.height - 2, Math.floor(y))
      const fx = x - left, fy = y - top
      const to = (j * width + i) * 4
      for (let channel = 0; channel < 3; channel++) {
        const from = top * stride + left * 4 + channel
        const upper = pixels[from] * (1 - fx) + pixels[from + 4] * fx
        const lower = pixels[from + stride] * (1 - fx) + pixels[from + stride + 4] * fx
        data[to + channel] = upper * (1 - fy) + lower * fy
      }
      data[to + 3] = 255
    }
  }
  return { data, width, height }
}
