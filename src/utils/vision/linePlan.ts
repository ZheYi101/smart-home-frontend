import type { Point, Wall } from '@/types/layout'
import type { RelativePoint, VisionResult } from '@/types/vision'
import { detectClosedRooms } from '@/utils/roomDetection'
import { polygonArea } from '@/utils/geometry'
import { roomsOverlap } from '@/utils/drawing'

interface Stroke { low: number; high: number; from: number; to: number }
interface Line { at: number; from: number; to: number }
interface Pixels { width: number; height: number; data: Uint8ClampedArray }

export interface Crop { left: number; top: number; width: number; height: number }
export const FULL: Crop = { left: 0, top: 0, width: 1, height: 1 }

/** 提取足够长的深色直线，合并同一堵墙的多行像素，避开大部分文字和短纹理。 */
function scan(image: Pixels, vertical: boolean, threshold: number, gap: number): Line[] {
  const { width, height, data } = image
  const rows = vertical ? width : height
  const cols = vertical ? height : width
  const min = Math.max(10, Math.round(Math.min(width, height) * .115))
  const bands: Stroke[] = []
  for (let row = 0; row < rows; row++) {
    let start = -1, last = -1, count = 0
    for (let col = 0; col <= cols; col++) {
      const p = 4 * (vertical ? col * width + row : row * width + col)
      if (col < cols && data[p + 3] > 128 && (data[p] * 3 + data[p + 1] * 6 + data[p + 2]) < threshold * 10) {
        if (start === -1) start = col
        last = col
        count++
      }
      if (start === -1 || (col < cols && col - last <= gap)) continue
      const span = last - start + 1
      if (span >= min && count >= span * .68) {
        const band = bands.find(b => row - b.high <= 2 &&
          Math.min(b.to, last) - Math.max(b.from, start) >= Math.min(span, b.to - b.from) * .6)
        if (band) {
          band.high = row
          band.from = Math.min(band.from, start)
          band.to = Math.max(band.to, last)
        } else bands.push({ low: row, high: row, from: start, to: last })
        if (bands.length > 300) throw new Error('图中线条较密。请提高对比度，或改用 AI 识别或底图描绘。')
      }
      start = last = -1
      count = 0
    }
  }
  return bands.filter(b => b.high - b.low < rows * .09)
    .map(b => ({ at: (b.low + b.high) / 2, from: b.from, to: b.to }))
}

function extend(lines: Line[], crosses: Line[], tolerance: number) {
  for (const line of lines) {
    for (const other of crosses) {
      if (line.at < other.from - tolerance || line.at > other.to + tolerance) continue
      if (Math.abs(line.from - other.at) <= tolerance) line.from = Math.min(line.from, other.at)
      if (Math.abs(line.to - other.at) <= tolerance) line.to = Math.max(line.to, other.at)
    }
  }
}

export function detectLinePlan(image: Pixels, threshold = 140, gapPercent = 3): { result: VisionResult; crop: Crop } {
  const { width, height } = image
  const gap = Math.round(Math.min(width, height) * gapPercent / 100)
  const horizontal = scan(image, false, threshold, gap)
  const vertical = scan(image, true, threshold, gap)
  if (horizontal.length + vertical.length > 100) throw new Error('墙线太多，请裁去图框和标注，或改用 AI 识别。')
  extend(horizontal, vertical, gap)
  extend(vertical, horizontal, gap)

  // 统一缩放后复用画墙时的闭环检测；只保留有足够面积的外层面，过滤内部家具线框。
  const walls: Wall[] = []
  const point = (x: number, y: number): Point => ({ xCm: x * 1000 / width, yCm: y * 1000 / height })
  function add(start: Point, end: Point) {
    walls.push({ id: String(walls.length), start, end, heightCm: 280, thicknessCm: 12 })
  }
  for (const line of horizontal) add(point(line.from, line.at), point(line.to, line.at))
  for (const line of vertical) add(point(line.at, line.from), point(line.at, line.to))
  const rooms: Point[][] = []
  for (const polygon of detectClosedRooms(walls)) {
    if (polygon.length > 32 || polygonArea(polygon) < 7200 || rooms.some(r => roomsOverlap(polygon, r))) continue
    rooms.push(polygon)
    if (rooms.length >= 32) break
  }
  if (!rooms.length) throw new Error('没有找到闭合房间。可调整墙线深浅、补齐断线，或把图片铺在画布下描绘。')
  const xs = rooms.flat().map(p => p.xCm)
  const ys = rooms.flat().map(p => p.yCm)
  const x = Math.min(...xs), y = Math.min(...ys)
  const w = Math.max(...xs) - x, h = Math.max(...ys) - y
  return {
    crop: { left: x / 1000, top: y / 1000, width: w / 1000, height: h / 1000 },
    result: {
      skipped: 0,
      rooms: rooms.map((polygon, i) => ({
        name: '房间 ' + (i + 1), roomType: 'other', confidence: 1, furniture: [],
        outline: polygon.map((p): RelativePoint => [(p.xCm - x) * 1000 / w, (p.yCm - y) * 1000 / h]),
      })),
    },
  }
}
