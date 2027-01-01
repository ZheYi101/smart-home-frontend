import type { Doorway, FloorContents, Item, Point, Room, Wall, WallPosition, WindowElement } from '@/types/layout'
import { distance, edges, MIN_WALL_CM, roomsOverlap } from './drawing'
import {
  adjacentRoomIds,
  clampValue,
  itemFootprint,
  pointOnWall,
  polygonArea,
  polygonCenter,
  polygonCoversPolygon,
  polygonCoversPoint,
  projectOnWall,
  wallItemRooms,
  wallLength,
} from './geometry'
import { createId } from './layoutDefaults'
import { simplifyRoomVertices } from './wallMerge'
import { facesFromWalls } from './roomDetection'

const FIT_TOLERANCE_CM = 1
const EPS = 1e-6

function samePoint(a: Point, b: Point, tolerance = EPS): boolean {
  return Math.hypot(a.xCm - b.xCm, a.yCm - b.yCm) <= tolerance
}

function pointOnSegment(point: Point, start: Point, end: Point, tolerance = FIT_TOLERANCE_CM): boolean {
  const length = distance(start, end)
  if (length < EPS) return false
  const dx = (end.xCm - start.xCm) / length
  const dy = (end.yCm - start.yCm) / length
  const cross = Math.abs(dx * (point.yCm - start.yCm) - dy * (point.xCm - start.xCm))
  const projection = (point.xCm - start.xCm) * dx + (point.yCm - start.yCm) * dy
  return cross <= tolerance && projection >= -tolerance && projection <= length + tolerance
}

function lineOverlapsEdge(wall: Wall, start: Point, end: Point, tolerance = FIT_TOLERANCE_CM): boolean {
  const length = distance(start, end)
  if (length < EPS) return false
  const dx = (end.xCm - start.xCm) / length
  const dy = (end.yCm - start.yCm) / length
  const lineDistance = (point: Point) =>
    Math.abs(dx * (point.yCm - start.yCm) - dy * (point.xCm - start.xCm))
  const projection = (point: Point) =>
    (point.xCm - start.xCm) * dx + (point.yCm - start.yCm) * dy
  if (lineDistance(wall.start) > tolerance || lineDistance(wall.end) > tolerance) return false
  const a = projection(wall.start)
  const b = projection(wall.end)
  return Math.min(a, b) <= length + tolerance && Math.max(a, b) >= -tolerance
}

/** 把贴合房间边的墙端点/节点插入顶点序列，只增不减，绝不重新求最小闭环。 */
export function fitRoomVertices(room: Room, walls: readonly Wall[], boundary: readonly Point[]): Point[] {
  if (room.vertices.length < 3) return room.vertices
  const vertices = room.vertices.map(point => ({ ...point }))
  const lines: Wall[] = [
    ...walls,
    ...(boundary.length >= 3 ? edges(boundary).map(({ start, end }) =>
      ({ id: '', start, end, thicknessCm: 0, heightCm: 0 })) : []),
  ]
  for (let edgeIndex = 0; edgeIndex < vertices.length; edgeIndex++) {
    const start = vertices[edgeIndex]
    const end = vertices[(edgeIndex + 1) % vertices.length]
    const dx = (end.xCm - start.xCm) / (distance(start, end) || 1)
    const dy = (end.yCm - start.yCm) / (distance(start, end) || 1)
    const candidates: Point[] = []
    for (const wall of lines) {
      if (!lineOverlapsEdge(wall, start, end)) continue
      for (const point of [wall.start, wall.end]) {
        if (!pointOnSegment(point, start, end)) continue
        if (vertices.some(existing => samePoint(existing, point))) continue
        if (candidates.some(existing => samePoint(existing, point))) continue
        candidates.push({ ...point })
      }
    }
    if (!candidates.length) continue
    candidates.sort((a, b) =>
      ((a.xCm - start.xCm) * dx + (a.yCm - start.yCm) * dy)
      - ((b.xCm - start.xCm) * dx + (b.yCm - start.yCm) * dy))
    vertices.splice(edgeIndex + 1, 0, ...candidates)
    edgeIndex += candidates.length
  }
  return vertices
}

export function fitRoomsToWalls(contents: FloorContents, boundary: readonly Point[]): void {
  for (const room of contents.rooms) {
    room.vertices = fitRoomVertices(room, contents.walls, boundary)
  }
}

function signedArea(vertices: readonly Point[]): number {
  let sum = 0
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i]
    const b = vertices[(i + 1) % vertices.length]
    sum += a.xCm * b.yCm - b.xCm * a.yCm
  }
  return sum / 2
}

function alignRoomVertices(face: Point[], previous: readonly Point[]): Point[] {
  const vertices = face.map(point => ({ ...point }))
  const sameDirection = signedArea(vertices) * signedArea(previous) >= 0
  if (!sameDirection) vertices.reverse()
  if (!previous.length) return vertices
  let best = 0
  let bestDistance = Infinity
  for (let i = 0; i < vertices.length; i++) {
    const d = distance(vertices[i], previous[0])
    if (d < bestDistance) { bestDistance = d; best = i }
  }
  return [...vertices.slice(best), ...vertices.slice(0, best)]
}

/** 房间轮廓由周围墙体节点围出的闭合面决定：墙体节点移动后增减顶点，未闭合区域保留原顶点。 */
export function syncRoomsToWallNodes(contents: FloorContents, boundary: readonly Point[]): void {
  const faces = facesFromWalls(contents.walls)
  if (!faces.length) return
  const used = new Set<number>()
  for (const room of contents.rooms) {
    const center = polygonCenter(room.vertices)
    const covering = faces.map((face, index) => ({ face, index }))
      .filter(entry => polygonCoversPoint(entry.face, center) && !used.has(entry.index))
      .sort((a, b) => polygonArea(a.face) - polygonArea(b.face))
    let match = covering[0]?.index
    if (match === undefined) {
      const overlapping = faces.map((face, index) => ({ face, index }))
        .filter(entry => !used.has(entry.index) && roomsOverlap(room.vertices, entry.face))
        .sort((a, b) => distance(polygonCenter(a.face), center) - distance(polygonCenter(b.face), center))
      match = overlapping[0]?.index
    }
    if (match === undefined) continue
    used.add(match)
    room.vertices = alignRoomVertices(faces[match], room.vertices)
  }
}

function itemHeightValid(item: Item, room: Room, wall?: Wall | null): boolean {
  const half = item.dimensions.heightCm / 2
  if (item.anchorType === 'floor') {
    const position = item.position as { zCm: number }
    return position.zCm - half >= -.01 && position.zCm + half <= room.ceilingHeightCm + .01
  }
  if (item.anchorType === 'ceiling') {
    const position = item.position as { offsetFromCeilingCm: number }
    return position.offsetFromCeilingCm >= half - .01
      && position.offsetFromCeilingCm + half <= room.ceilingHeightCm + .01
  }
  const position = item.position as { zCm: number }
  return position.zCm + half <= room.ceilingHeightCm + .01
    && (!wall || room.floorOffsetCm + position.zCm + half <= wall.heightCm + .01)
}

export function itemValid(item: Item, contents: FloorContents): boolean {
  const room = contents.rooms.find(candidate => candidate.id === item.roomId)
  if (!room) return false
  const wall = item.wallId ? contents.walls.find(candidate => candidate.id === item.wallId) : null
  if (item.anchorType === 'wall') {
    if (!wall) return false
    const { offsetCm } = item.position as { offsetCm: number }
    const half = item.dimensions.widthCm / 2
    const length = wallLength(wall)
    if (offsetCm - half < -.01 || offsetCm + half > length + .01) return false
    if (!wallItemRooms(contents.rooms, wall, offsetCm, item.dimensions.widthCm, item.dimensions.depthCm)
      .some(candidate => candidate.id === room.id)) return false
    return itemHeightValid(item, room, wall)
  }
  return polygonCoversPolygon(room.vertices, itemFootprint(item)) && itemHeightValid(item, room)
}

function findSpotInRoom(item: Item, room: Room, desired: Point): Point | null {
  const halfW = item.dimensions.widthCm / 2
  const halfD = item.dimensions.depthCm / 2
  const turned = item.rotationDeg % 180 !== 0
  const w = turned ? halfD : halfW
  const d = turned ? halfW : halfD
  const xs = room.vertices.map(p => p.xCm)
  const ys = room.vertices.map(p => p.yCm)
  const minX = Math.min(...xs) + w
  const maxX = Math.max(...xs) - w
  const minY = Math.min(...ys) + d
  const maxY = Math.max(...ys) - d
  if (minX > maxX || minY > maxY) return null
  const points: Point[] = [{
    xCm: clampValue(desired.xCm, minX, maxX),
    yCm: clampValue(desired.yCm, minY, maxY),
  }]
  for (let ix = 0; ix <= 8; ix++) for (let iy = 0; iy <= 8; iy++) {
    points.push({ xCm: minX + ix * (maxX - minX) / 8, yCm: minY + iy * (maxY - minY) / 8 })
  }
  points.sort((a, b) => distance(a, desired) - distance(b, desired))
  for (const point of points) {
    const candidate = { ...item, position: { ...item.position, ...point } } as Item
    if (polygonCoversPolygon(room.vertices, itemFootprint(candidate))) return point
  }
  return null
}

function placeWallItem(item: Item, contents: FloorContents, desiredWall: Wall): boolean {
  const { widthCm, depthCm } = item.dimensions
  const desired = item.position as { offsetCm: number; zCm: number }
  const length = wallLength(desiredWall)
  if (length < widthCm) return false
  const center = pointOnWall(desiredWall, clampValue(desired.offsetCm, widthCm / 2, length - widthCm / 2))
  const candidates = contents.walls.map(wall => ({ wall, ...projectOnWall(wall, center) }))
    .sort((a, b) => distance(pointOnWall(a.wall, a.offsetCm), center)
      - distance(pointOnWall(b.wall, b.offsetCm), center))
  const offsets = [0, .1, -.1, .25, -.25, .5, -.5, .75, -.75]
  for (const { wall } of candidates) {
    if (wallLength(wall) < widthCm) continue
    const projected = projectOnWall(wall, center)
    for (const fraction of offsets) {
      const offsetCm = clampValue(projected.offsetCm + fraction * widthCm, widthCm / 2, wallLength(wall) - widthCm / 2)
      const rooms = wallItemRooms(contents.rooms, wall, offsetCm, widthCm, depthCm)
      const room = rooms.find(candidate => candidate.id === item.roomId) ?? rooms[0]
      if (!room) continue
      const candidate: Item = { ...item, roomId: room.id, wallId: wall.id,
        position: { offsetCm, zCm: desired.zCm } }
      if (itemHeightValid(candidate, room, wall)) {
        Object.assign(item, candidate)
        return true
      }
    }
  }
  return false
}

/** 墙体变化后保持物品仍在房间内：优先留在原房间，其次换房/微调位置，实在无解则阻止改动。 */
export function preserveItems(contents: FloorContents, before: FloorContents): string {
  for (const item of contents.items) {
    const previous = before.items.find(entry => entry.id === item.id)
    if (previous && !itemValid(previous, before)) continue
    if (itemValid(item, contents)) continue
    if (item.anchorType === 'wall') {
      const wall = item.wallId ? contents.walls.find(candidate => candidate.id === item.wallId) : null
      if (wall && placeWallItem(item, contents, wall)) continue
      return `墙体调整会使“${item.name}”超出房间，已取消本次修改。`
    }
    const desired = item.position as Point
    const ownRoom = contents.rooms.find(candidate => candidate.id === item.roomId)
    if (ownRoom && itemHeightValid(item, ownRoom)) {
      const spot = findSpotInRoom(item, ownRoom, desired)
      if (spot) {
        Object.assign(item.position, spot)
        if (itemValid(item, contents)) continue
      }
    }
    const other = contents.rooms.find(candidate => polygonCoversPolygon(candidate.vertices, itemFootprint(item))
      && itemHeightValid(item, candidate))
    if (other) {
      item.roomId = other.id
      continue
    }
    return `墙体调整会使“${item.name}”超出房间，已取消本次修改。`
  }
  return ''
}

/** 在墙体上增加可拖动节点：把原墙拆成两段，并保留原门窗与挂件的实际位置和所属侧。 */
export function splitWallAtPoint(
  contents: FloorContents,
  wallId: string,
  point: Point,
  boundary: readonly Point[],
): { node?: Point; wallId?: string; error?: string } {
  const wall = contents.walls.find(candidate => candidate.id === wallId)
  if (!wall) return { error: '墙体不存在。' }
  const length = wallLength(wall)
  const projection = projectOnWall(wall, point)
  if (projection.distanceCm > Math.max(14, wall.thicknessCm)) return { error: '请点击墙体分割。' }
  const offsetCm = projection.offsetCm
  if (offsetCm < MIN_WALL_CM || length - offsetCm < MIN_WALL_CM) {
    return { error: '节点距离墙端至少 10 cm。' }
  }
  const node = pointOnWall(wall, offsetCm)
  const first: Wall = { ...wall, end: { ...node } }
  const second: Wall = { ...wall, id: createId('wall'), start: { ...node } }
  const index = contents.walls.findIndex(candidate => candidate.id === wallId)
  contents.walls.splice(index, 1, first, second)
  const remap = (entry: Doorway | WindowElement | Item) => {
    if (entry.wallId !== wallId) return true
    const isItem = entry.elementKind === 'item'
    const widthCm = isItem ? entry.dimensions.widthCm : entry.widthCm
    const rawOffset = isItem ? (entry.position as WallPosition).offsetCm : entry.offsetCm
    const center = pointOnWall(wall, rawOffset)
    const options = [first, second].map(candidate => ({
      wall: candidate,
      ...projectOnWall(candidate, center),
      length: wallLength(candidate),
    })).filter(candidate => candidate.offsetCm - widthCm / 2 >= -.01
      && candidate.offsetCm + widthCm / 2 <= candidate.length + .01)
      .sort((a, b) => a.distanceCm - b.distanceCm)
    for (const option of options) {
      const offset = clampValue(option.offsetCm, widthCm / 2, option.length - widthCm / 2)
      if (entry.elementKind === 'doorway') {
        const { positive, negative } = adjacentRoomIds(contents.rooms, option.wall, offset, widthCm)
        if (!positive || !negative || positive === negative
          || !entry.roomIds.includes(positive) || !entry.roomIds.includes(negative)) continue
      } else if (isItem && entry.roomId
        && !wallItemRooms(contents.rooms, option.wall, offset,
          widthCm, entry.dimensions.depthCm).some(room => room.id === entry.roomId)) {
        continue
      }
      entry.wallId = option.wall.id
      if (isItem) (entry.position as WallPosition).offsetCm = offset
      else entry.offsetCm = offset
      return true
    }
    return false
  }
  for (const opening of [...contents.doorways, ...contents.windows]) {
    if (!remap(opening)) return { error: '节点会切断门窗，请换个位置添加节点。' }
  }
  for (const item of contents.items) {
    if (item.anchorType !== 'wall') continue
    if (!remap(item)) return { error: `节点会切断“${item.name}”，请换个位置添加节点。` }
    if (!itemValid(item, contents)) return { error: `节点会使“${item.name}”超出房间，请换个位置。` }
  }
  fitRoomsToWalls(contents, boundary)
  return { node, wallId: second.id }
}
