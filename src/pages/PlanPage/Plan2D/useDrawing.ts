import { computed, ref, watch } from 'vue'
import { useLayoutStore } from '@/stores/layout'
import type { Point } from '@/types/layout'
import { distance, drawingSnap, pointIssue, rectangle, roomIssue, samePoint, wallIssue } from '@/utils/drawing'
import { polygonArea } from '@/utils/geometry'
import type { EditorTool } from '../types'

interface Press {
  pointerId: number
  x: number
  y: number
  start: Point
  tap: Point
  dragging: boolean
}

export function useDrawing(
  props: { tool: EditorTool; snapEnabled: boolean; withWalls: boolean; autoRooms?: boolean },
  units: () => number,
  status: (label: string) => void,
  finish: () => void,
) {
  const layout = useLayoutStore()
  const path = ref<Point[]>([])
  const future = ref<Point[]>([])
  const hover = ref<Point | null>(null)
  const press = ref<Press | null>(null)
  const shift = ref(false)
  const free = ref(false)
  const warning = ref('')
  let previousClick = -Infinity
  let justClosed: { at: number; end: Point } | null = null
  const room = computed(() => props.tool === 'room')
  const active = computed(() => props.tool === 'wall' || props.tool === 'room')
  const unfinished = computed(() => room.value && path.value.length > 0)
  const draggingWall = computed(() => !room.value && !!press.value?.dragging)
  const start = computed(() => draggingWall.value ? press.value!.start :
    path.value.at(-1) ?? (press.value?.dragging ? press.value.start : undefined))
  const draggingBox = computed(() => room.value && !path.value.length && !!press.value?.dragging)
  const snap = (raw: Point, origin?: Point, independent = false) => drawingSnap(raw, {
    walls: layout.walls, rooms: layout.rooms, boundary: layout.boundary,
    origin, first: !independent && !draggingWall.value && path.value.length >= 3 ? path.value[0] : undefined,
    tolerance: 11 * units(), grid: props.snapEnabled,
    lockAxis: shift.value && !draggingBox.value, free: free.value,
  })
  const tip = computed(() => hover.value && snap(hover.value, start.value))
  const point = computed(() => tip.value?.point)
  const closed = computed(() => !draggingWall.value && !!point.value && path.value.length >= 3 && samePoint(path.value[0], point.value))
  const sketch = computed(() => {
    if (draggingWall.value && start.value && point.value) return [start.value, point.value]
    if (draggingBox.value && start.value && point.value) return rectangle(start.value, point.value)
    if (start.value && point.value && !samePoint(start.value, point.value)) {
      return [...(path.value.length ? path.value : [start.value]), point.value]
    }
    return path.value
  })
  const previewIssue = computed(() => {
    if (!active.value || !point.value) return ''
    if (start.value && samePoint(start.value, point.value)) return ''
    if (!room.value) return start.value
      ? wallIssue(start.value, point.value, layout.boundary, layout.walls)
      : pointIssue([], point.value, layout.boundary)
    if (closed.value || draggingBox.value) {
      return roomIssue(closed.value ? path.value : sketch.value, layout.boundary, layout.rooms)
    }
    return pointIssue(path.value, point.value, layout.boundary)
  })
  const measure = computed(() => {
    if (!start.value || !point.value) return ''
    const cm = (value: number) => +Math.abs(value).toFixed(1)
    const same = samePoint(start.value, point.value)
    if (same && path.value.length < 2) return ''
    const label = same ? '上段 ' + cm(distance(path.value.at(-2)!, start.value)) + ' cm' : draggingBox.value
      ? cm(point.value.xCm - start.value.xCm) + ' × ' + cm(point.value.yCm - start.value.yCm) + ' cm'
      : cm(distance(start.value, point.value)) + ' cm'
    const area = room.value && sketch.value.length >= 3 ? polygonArea(sketch.value) / 10000 : 0
    return label + (area > 0 ? '  ·  ' + area.toFixed(2) + ' m²' : '')
  })

  function reset() {
    path.value = []
    future.value = []
    justClosed = null
    previousClick = -Infinity
    press.value = null
    warning.value = ''
    hover.value = null
  }

  function cancel() {
    const hadPoints = path.value.length > 0
    reset()
    if (!hadPoints) finish()
    status(hadPoints ? (room.value ? '已取消本次轮廓。' : '墙段已保留，点击新起点可继续绘制。') : '')
  }

  function reject(message: string) {
    warning.value = message
    status('')
  }

  function closeRoom(vertices = path.value) {
    const issue = roomIssue(vertices, layout.boundary, layout.rooms)
    if (issue) return reject(issue)
    const added = layout.addRoom(vertices, undefined, props.withWalls)
    if (!added) return reject('暂时无法添加房间，请稍后再试。')
    layout.select('room', added.id)
    reset()
    status(added.name + ' · ' + (polygonArea(vertices) / 10000).toFixed(2) + ' m²，已加入草稿。')
  }

  function recognizeStroke(start: Point, end: Point): string {
    if (props.autoRooms === false || layout.walls.length < 3) return ''
    const result = layout.detectRooms({ start, end })
    if (!result) return ''
    const split = result.divided.length ? '已分隔' + result.divided.join('、') + '。' : ''
    const added = result.added ? '自动新增 ' + result.added + ' 个房间。' : ''
    return split + added + result.blocked.join(' ')
  }

  function put(next: Point) {
    const previous = path.value.at(-1)
    const closes = path.value.length >= 3 && samePoint(path.value[0], next)
    if (room.value && closes) return closeRoom()
    const issue = !room.value && previous
      ? wallIssue(previous, next, layout.boundary, layout.walls)
      : pointIssue(room.value ? path.value : [], next, layout.boundary)
    if (issue) return reject(issue)
    let message = ''
    if (!room.value && previous) {
      const added = layout.addWall(previous, next)
      if (!added) return reject('墙体无法添加，请重新选择终点。')
      layout.select('wall', added.id)
      message = recognizeStroke(previous, next)
      if (closes) {
        reset()
        status(message || '墙体已闭合。可继续画隔墙或手动识别房间。')
        return
      }
    } else if (!previous) layout.clearSelection()
    path.value = [...path.value, next]
    future.value = []
    warning.value = ''
    status(message)
  }

  function move(event: PointerEvent, world: Point) {
    shift.value = event.shiftKey
    free.value = event.altKey
    hover.value = world
    if (press.value?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - press.value.x, event.clientY - press.value.y) >= 6) {
      press.value.dragging = true
    }
    if (warning.value) warning.value = ''
  }

  function begin(event: PointerEvent, world: Point) {
    if (press.value || !event.isPrimary || layout.loading) return
    move(event, world)
    press.value = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false,
      start: snap(world, undefined, true).point, tap: snap(world, start.value).point,
    }
  }

  function release(event: PointerEvent, world: Point) {
    layout.commitStroke(() => finishStroke(event, world))
  }

  function finishStroke(event: PointerEvent, world: Point) {
    const down = press.value
    if (!down || down.pointerId !== event.pointerId) return
    if (event.type !== 'pointerup') { press.value = null; return }
    move(event, world)
    const end = down.dragging && point.value ? point.value : down.tap
    const box = draggingBox.value
    press.value = null
    if (box) return closeRoom(rectangle(down.start, end))
    if (down.dragging && !room.value) {
      // 一次拖动是一道独立的墙。只有单击时才延用上一段的终点。
      reset()
      const issue = wallIssue(down.start, end, layout.boundary, layout.walls)
      if (issue) return reject(issue)
      const added = layout.addWall(down.start, end)
      if (!added) return reject('墙体无法添加，请重新选择终点。')
      layout.select('wall', added.id)
      status(recognizeStroke(down.start, end) || '已建墙，可继续拖出新的墙段。')
      return
    }
    if (justClosed && event.timeStamp - justClosed.at < 420 && samePoint(justClosed.end, end)) return
    justClosed = null
    // 双击最后一点闭合，连点起点也不会误开第二个房间。
    const double = event.timeStamp - previousClick < 420
    previousClick = event.timeStamp
    const atEnd = room.value && double && path.value.length >= 3 && samePoint(path.value.at(-1)!, end)
    const closes = path.value.length >= 3 && (atEnd || samePoint(path.value[0], end))
    if (atEnd) closeRoom()
    else put(end)
    if (closes && !path.value.length) justClosed = { at: event.timeStamp, end }
  }

  function back() {
    if (!path.value.length) return
    if (!room.value && path.value.length > 1) layout.undo()
    future.value.unshift(path.value.pop()!)
    warning.value = ''
    status('')
  }
  function forward() {
    if (!future.value.length) return
    if (!room.value && path.value.length > 0) layout.redo()
    path.value.push(future.value.shift()!)
    warning.value = ''
    status('')
  }
  function done() {
    if (room.value) closeRoom()
    else { reset(); status('已结束当前墙段。点击画布可另起一段。') }
  }
  function handleKey(event: KeyboardEvent) {
    if (!active.value) return false
    const key = event.key.toLowerCase()
    const mod = event.ctrlKey || event.metaKey
    if (key === 'escape') cancel()
    else if (key === 'enter' && path.value.length) done()
    else if (key === 'backspace' || key === 'delete') back()
    else if (mod && key === 'z' && !event.shiftKey && path.value.length) back()
    else if (mod && (key === 'y' || (key === 'z' && event.shiftKey)) && future.value.length) forward()
    else if (key === 'r' || key.startsWith('arrow')) return true
    else return false
    event.preventDefault()
    return true
  }
  watch([() => props.tool, () => layout.floor?.id], reset)
  watch(() => layout.saving, busy => { if (busy && !room.value) reset() })
  return { path, future, active, unfinished, start, point, tip, sketch, draggingBox, warning, closed,
    draggingWall, measure, previewIssue, begin, move, release, reset, cancel, back, forward, done, handleKey,
    interrupt: () => { press.value = null; hover.value = null },
    leave: () => { if (!press.value) hover.value = null } }
}
