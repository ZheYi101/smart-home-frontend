import type { Point } from '@/types/layout'
import { clampValue } from '@/utils/geometry'

type Finger = Pick<PointerEvent, 'clientX' | 'clientY'>
export interface ViewBox { x: number; y: number; width: number; height: number }

function pair([a, b]: Finger[]) {
  return {
    clientX: (a.clientX + b.clientX) / 2,
    clientY: (a.clientY + b.clientY) / 2,
    distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
  }
}

/** 第一个触点仍可正常画图。第二个触点取消未完成的按压，直到全部离开都不再落笔。 */
export function touchViewport(
  box: { value: ViewBox },
  toWorld: (position: Finger) => Point,
  cmPerPixel: () => number,
  interrupt: () => void,
) {
  const fingers = new Map<number, Finger>()
  let multiple = false
  let first: Finger | undefined
  let start: { center: ReturnType<typeof pair>; anchor: Point; box: ViewBox; units: number } | undefined
  function rebase() {
    start = undefined
    if (fingers.size !== 2) return
    const center = pair([...fingers.values()])
    start = { center, anchor: toWorld(center), box: box.value, units: cmPerPixel() }
  }
  function down(event: PointerEvent) {
    if (event.pointerType !== 'touch') return false
    if (!fingers.size) first = event
    fingers.set(event.pointerId, event)
    if (fingers.size === 2 && !multiple) {
      multiple = true
      interrupt()
    }
    rebase()
    return multiple
  }
  function move(event: PointerEvent) {
    if (!fingers.has(event.pointerId)) return false
    fingers.set(event.pointerId, event)
    if (!multiple) {
      if (first && Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) < 6) return true
      first = undefined
      return false
    }
    if (!start) return true
    // 始终以双指开始时的世界点为锚，避免逐次换算累积漂移。
    const current = pair([...fingers.values()])
    const { anchor, center, box: before, units } = start
    const width = clampValue(before.width * center.distance / current.distance, 200, 12000)
    const ratio = width / before.width
    box.value = {
      x: anchor.xCm - (anchor.xCm - before.x + (current.clientX - center.clientX) * units) * ratio,
      y: anchor.yCm - (anchor.yCm - before.y + (current.clientY - center.clientY) * units) * ratio,
      width, height: before.height * ratio,
    }
    return true
  }
  function up(event: PointerEvent) {
    if (event.pointerType !== 'touch') return false
    if (!fingers.delete(event.pointerId)) return true
    const consumed = multiple || event.type !== 'pointerup'
    if (!multiple && consumed) interrupt()
    if (!fingers.size) {
      first = undefined
      multiple = false
    }
    rebase()
    return consumed
  }
  return { down, move, up }
}
