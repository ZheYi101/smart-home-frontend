import type { DeviceCapability } from '@/types/layout'
import { clampValue } from './geometry'

/** 设备的屏幕位置与可用画布，单位均为 CSS 像素。 */
export interface SceneAnchor {
  x: number
  y: number
  width: number
  height: number
}

export type Side = 'left' | 'right' | 'top' | 'bottom'

export function visibleAnchor(point: { x: number; y: number; z: number }, width: number, height: number) {
  const { x, y, z } = point
  if (width <= 0 || height <= 0 || !(z >= 0 && z <= 1 && x >= 0 && x <= width && y >= 0 && y <= height)) return null
  return { x, y, width, height }
}

export const CARD_WIDTH = 280

/** 矮屏给控制卡横向留位。竖屏给上方留位，底部仍能看到选中的设备。 */
export function framingOffset({ x, y, width, height }: SceneAnchor) {
  if (width < 600 && height > width * .8) {
    const desired = Math.max(0, 326 - y, Math.min(110, height * .17))
    return { x: 0, y: Math.max(0, Math.min(desired, height - y - 64)) }
  }
  if (width < 640) {
    const gap = Math.min(CARD_WIDTH + 36, width - 58)
    return { x: x < width / 2 ? Math.min(0, width - gap - x) : Math.max(0, gap - x), y: 0 }
  }
  return { x: 0, y: 0 }
}

/** 控件主体按 52px 行高排版。短屏或自定义能力较多时分页，保留手指操作空间。 */
export function controlRows(height: number, count: number) {
  if (count <= 2 || (count <= 3 && height >= 288) || (count === 4 && height >= 400)) return count
  if (height < 254) return 1
  if (height < 380) return 2
  return height < 550 ? 3 : 4
}

/** 横屏优先向房屋外侧展开，窄屏沿竖向排布。已有方向放得下时保持，避免转动镜头时左右跳动。 */
export function placeControls(anchor: SceneAnchor, cardHeight: number, panorama: boolean, hasFloors: boolean, last?: Side, compact?: boolean) {
  const { x, y, width, height } = anchor
  const mobile = compact ?? (width <= 720 || height < 360)
  const portrait = width < 600 && height > width * .8
  const left = panorama && hasFloors && width > 840 && height >= 410 ? 138 : 10
  const right = width - (panorama && !mobile ? Math.min(106, width * .027 + 62) : 10)
  const top = panorama ? mobile ? 10 : 72 : height < 420 ? 10 : 54
  const bottom = height - 10
  const fitX = (Math.max(x - left, right - x) - 20) / CARD_WIDTH
  const fitY = (Math.max(y - top, bottom - y) - 20) / cardHeight
  const scale = Math.max(.1, Math.min(1, (right - left) / CARD_WIDTH, (bottom - top) / cardHeight, Math.max(fitX, fitY)))
  const w = CARD_WIDTH * scale
  const h = cardHeight * scale
  const space = { left: x - left - w, right: right - x - w, top: y - top - h, bottom: bottom - y - h }
  const nearSide = x < width / 2 ? 'left' : 'right'
  const farSide = nearSide === 'left' ? 'right' : 'left'
  const order: Side[] = portrait ? ['top', 'bottom', nearSide, farSide] : [nearSide, farSide, 'top', 'bottom']
  const keep = last && space[last] >= 24 && (portrait ? last === 'top' : last === 'left' || last === 'right')
  const side = keep ? last : order.find(d => space[d] >= 19)
    ?? order.reduce((a, b) => space[a] > space[b] ? a : b)
  const gap = Math.min(portrait ? 118 : 56, Math.max(16, space[side]))
  const horizontal = side === 'left' || side === 'right'
  const cx = side === 'left' ? x - w - gap : side === 'right' ? x + gap : x - w / 2
  const cy = side === 'top' ? y - h - gap : side === 'bottom' ? y + gap : y - h * .68
  const px = clampValue(cx, left, right - w)
  const py = clampValue(cy, top, bottom - h)
  const tx = horizontal ? (side === 'left' ? px + w : px) : clampValue(x, px + 22, px + w - 22)
  const ty = horizontal ? clampValue(y - 22, py + 24, py + h - 24) : (side === 'top' ? py + h : py)
  const mx = (x + tx) / 2
  const my = (y + ty) / 2
  const curve = horizontal ? [mx, y, mx, ty] : [x, my, tx, my]
  return { x: px, y: py, scale, side, path: 'M ' + x + ' ' + y + ' C ' + [...curve, tx, ty].join(' ') }
}

export function sliderValue(cap: DeviceCapability, ratio: number) {
  const min = cap.minimum ?? 0
  const max = cap.maximum ?? 100
  const step = cap.key === 'colorTemperature' ? 50 : 1
  return clampValue(min + Math.round(clampValue(ratio, 0, 1) * (max - min) / step) * step, min, max)
}

export function interlock(key: string, values: Record<string, unknown>) {
  if ((key === 'open' || key === 'opening') && values.locked === true) return '请先解锁'
  if (key === 'locked' && values.locked !== true && (values.open === true || Number(values.opening) > 0)) return '关好后可上锁'
  return ''
}
