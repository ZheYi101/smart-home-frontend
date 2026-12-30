import type { DeviceSnapshot } from '@/types/device'
import type { LayoutElement, Opening, Wall } from '@/types/layout'
import { clampValue, wallLength } from './geometry'

interface Block { start: number; end: number; bottom: number; top: number }

export function wallPanels(wall: Wall, openings: Opening[]): Block[] {
  const length = wallLength(wall)
  const spans = openings.map(opening => ({
    start: clampValue(opening.offsetCm - opening.widthCm / 2, 0, length),
    end: clampValue(opening.offsetCm + opening.widthCm / 2, 0, length),
    bottom: clampValue(opening.bottomCm, 0, wall.heightCm),
    top: clampValue(opening.bottomCm + opening.heightCm, 0, wall.heightCm),
  }))
  const cuts = [...new Set([0, length, ...spans.flatMap(span => [span.start, span.end])])].sort((a, b) => a - b)
  const blocks: Block[] = []
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1]
    const end = cuts[i]
    let bottom = 0
    const holes = spans.filter(span => span.start < end && span.end > start).sort((a, b) => a.bottom - b.bottom)
    for (const hole of holes) {
      if (hole.bottom > bottom) blocks.push({ start, end, bottom, top: hole.bottom })
      bottom = Math.max(bottom, hole.top)
    }
    if (bottom < wall.heightCm) blocks.push({ start, end, bottom, top: wall.heightCm })
  }
  return blocks
}

const defaults = { item: '#B7A491', doorway: '#B48863', window: '#A3C7DD' }

/** 按灯具的暖白、自然白到冷白分段配色。 */
function lampColor(kelvin: unknown) {
  if (typeof kelvin !== 'number') return '#F6D99A'
  const stops = [[255, 167, 70], [255, 222, 158], [179, 218, 255]]
  const i = kelvin < 4000 ? 0 : 1
  const t = i ? clampValue((kelvin - 4000) / 2500, 0, 1) : clampValue((kelvin - 2700) / 1300, 0, 1)
  return '#' + stops[i].map((v, j) => Math.round(v + (stops[i + 1][j] - v) * t).toString(16).padStart(2, '0')).join('')
}

export function surface(element: LayoutElement, state?: DeviceSnapshot, colorKey = 'color') {
  const custom = element.properties[colorKey]
  let color = defaults[element.elementKind]
  if (element.itemTypeId === 'builtin.bed') color = '#F6ECD8'
  if (element.itemTypeId === 'builtin.dining-table') color = '#BF936C'
  if (element.itemTypeId === 'builtin.air-conditioner') color = '#D2D9DF'
  if (element.itemTypeId === 'builtin.curtain') color = '#A8C7C4'
  if (typeof custom === 'string' && /^#[0-9a-f]{6}$/i.test(custom)) color = custom
  const key = element.deviceId ? 'device:' + element.deviceId : 'static:' + color
  let glow = 0
  if (state && !state.online) color = '#8B847B'
  else if (state) {
    const { power, brightness, targetTemperature, mode, open, opening, locked } = state.values
    if (power === true) {
      if (typeof brightness === 'number') {
        glow = .85 * clampValue(brightness, 0, 100) / 100
        if (glow > 0) color = lampColor(state.values.colorTemperature)
      } else if (typeof targetTemperature === 'number') {
        color = mode === 'heat' ? '#D77842' : '#4E9FBB'
      } else color = '#5E9D80'
    } else if (open === true || Number(opening) > 0) color = '#62A287'
    else if (locked === true) color = '#946449'
  }
  return { key, color, glow }
}

/** 窗扇在两条轨道内重叠，100% 表示活动扇完全推到固定扇后。 */
export function slidingPanels(percent: number) {
  const amount = clampValue(percent, 0, 100) / 100
  return [{ x: -.232, z: -.19 }, { x: .232 - amount * .464, z: .19 }]
}

/** 对开帘收拢后仍保留两侧布料和固定上轨。 */
export function pleats(percent: number) {
  const width = (1 - .84 * clampValue(percent, 0, 100) / 100) / 16
  return Array.from({ length: 16 }, (_, i) => ({
    width, x: i < 8 ? -.5 + (i + .5) * width : .5 - (15.5 - i) * width,
  }))
}

/** 门扇绕铰链转。角度使用 Babylon 绕 Y 轴的方向，坐标单位是米。 */
export function doorPose(x: number, z: number, width: number, angle: number, side: number, open: boolean) {
  if (!open) return { x, z, angle }
  const rotation = angle - side * 78 * Math.PI / 180
  return {
    x: x + width / 2 * (Math.cos(rotation) - Math.cos(angle)),
    z: z - width / 2 * (Math.sin(rotation) - Math.sin(angle)),
    angle: rotation,
  }
}
