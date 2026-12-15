import type { Point, Room } from '@/types/layout'
import type { Frame, ReviewRoom } from '@/types/vision'
import { rectangle, roomIssue } from '@/utils/drawing'
import { bounds } from './matching'

/** 单张照片没有整屋坐标。先试与现有边线对齐，所有候选仍按手绘房间规则校验。 */
export function freeFrames(boundary: Point[], rooms: Room[], widthCm: number, depthCm: number): Frame[] {
  const full = bounds(boundary)
  if (!Number.isFinite(widthCm) || !Number.isFinite(depthCm) || widthCm < 10 || depthCm < 10
    || widthCm > full.widthCm || depthCm > full.depthCm) return []
  const anchors = [...boundary, ...rooms.flatMap(r => r.vertices)]
  function starts(axis: keyof Point, size: number, length: number) {
    const start = full[axis]
    return [...new Set(anchors.flatMap(p => [p[axis], p[axis] - size]))]
      .filter(x => x >= start && x + size <= start + length)
      .sort((a, b) => a - b)
  }
  const xs = starts('xCm', widthCm, full.widthCm)
  const ys = starts('yCm', depthCm, full.depthCm)
  const options: Frame[] = []
  let checked = 0
  for (const yCm of ys) for (const xCm of xs) {
    if (checked++ >= 256 || options.length >= 16) return options
    const vertices = rectangle({ xCm, yCm }, { xCm: xCm + widthCm, yCm: yCm + depthCm })
    if (!roomIssue(vertices, boundary, rooms)) options.push({ xCm, yCm, widthCm, depthCm })
  }
  return options
}

export function suggestPhotoRoom(boundary: Point[], rooms: Room[]): Frame {
  const full = bounds(boundary)
  const widthCm = Math.min(400, full.widthCm), depthCm = Math.min(300, full.depthCm)
  for (const [w, d] of [[widthCm, depthCm], [300, 400], [300, 300], [250, 300], [300, 250], [240, 240]]) {
    const available = freeFrames(boundary, rooms, w, d)
    if (available.length) return available[0]
  }
  // 没有合适的空地时保留尺寸，交由预览提示换房间或调整，不能改动已有轮廓。
  return { ...full, widthCm, depthCm }
}

export function turnFurniture(rooms: ReviewRoom[]) {
  for (const room of rooms) for (const item of room.furniture) {
    const [x, y] = item.center
    item.center = [1000 - y, x]
    item.rotation = (item.rotation + 90) % 360
  }
}
