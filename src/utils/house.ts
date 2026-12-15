import { createId } from './layoutDefaults'
import type { FloorContents, FloorView, HomeView, Point } from '@/types/layout'
import type { HomeFloorInput, SaveHomeInput } from '@/services/layout'
import { isSimplePolygon, polygonCoversPolygon } from './geometry'

export interface LevelSettings {
  id: string
  name: string
  heightCm: number
  boundary: Point[]
  inherit: boolean
  followsLevel?: boolean
}

export interface HouseSettings {
  name: string
  boundary: Point[]
  defaultHeight: number
  target?: number | ''
  levels: LevelSettings[]
}

export function settingsFor(home: HomeView): HouseSettings {
  return {
    name: home.name,
    boundary: home.boundary.map(point => ({ ...point })),
    defaultHeight: home.defaultFloorHeightCm,
    levels: home.floors.map((floor, index) => ({
      followsLevel: floor.name === `${index + 1} 层`,
      id: floor.id, name: floor.name, heightCm: floor.heightCm,
      boundary: floor.boundary.map(point => ({ ...point })),
      inherit: JSON.stringify(floor.boundary) === JSON.stringify(home.boundary),
    })),
  }
}

export function renumber(levels: LevelSettings[]) {
  levels.forEach((level, index) => {
    if (level.followsLevel) level.name = (index + 1) + ' 层'
  })
}

export function moveLevel(levels: LevelSettings[], from: number, to: number) {
  if (from < 0 || to < 0 || from >= levels.length || to >= levels.length) return
  const [moved] = levels.splice(from, 1)
  levels.splice(to, 0, moved)
  renumber(levels)
}

export function distribution(settings: HouseSettings) {
  const total = settings.levels.reduce((sum, level) => sum + Number(level.heightCm), 0)
  const target = settings.target === '' || settings.target == null ? total : settings.target
  return { total, target, delta: (target - total) / settings.levels.length }
}

function validBoundary(points: Point[]) {
  return points.every(p => Number.isFinite(p.xCm) && Number.isFinite(p.yCm)) && isSimplePolygon(points)
}

export function houseInput(source: HomeView, settings: HouseSettings): SaveHomeInput {
  const existing = new Map(source.floors.map(f => [f.id, f]))
  const active = new Set(settings.levels.map(l => l.id))
  if (active.size !== settings.levels.length) throw new Error('楼层标识重复，请重新打开楼层设置。')
  const removedFloorIds = source.floors.filter(f => !active.has(f.id)).map(f => f.id)
  if (removedFloorIds.length === source.floors.length) throw new Error('请至少保留一个已保存的楼层。')
  const { delta } = distribution(settings)
  if (!settings.name.trim()) throw new Error('请填写房屋名称。')
  if (!validBoundary(settings.boundary)) throw new Error('整屋轮廓需要至少三个顶点，边不能自交。')
  if (!(settings.defaultHeight > 0) || settings.defaultHeight + delta <= 0) throw new Error('调整后的默认层高须为正数。')
  const floors = settings.levels.map((floor, index) => {
    const old = existing.get(floor.id)
    const height = floor.heightCm + delta
    const label = '第 ' + (index + 1) + ' 层'
    if (!floor.name.trim() || !(floor.heightCm > 0) || !(height > 0)) throw new Error(label + '的名称或高度无效。')
    const boundary = floor.inherit ? settings.boundary : floor.boundary
    if (!validBoundary(boundary) || !polygonCoversPolygon(settings.boundary, boundary)) {
      throw new Error(label + '轮廓须闭合、无自交且位于整屋轮廓内。')
    }
    const rooms = (old?.rooms ?? []).map(room => {
      if (!polygonCoversPolygon(boundary, room.vertices)) throw new Error(label + '的“' + room.name + '”超出楼层范围。')
      const available = height - room.floorOffsetCm
      if (available <= 0) throw new Error(label + '的层高低于“' + room.name + '”地面。')
      const fullHeight = Math.abs(room.floorOffsetCm + room.ceilingHeightCm - old!.heightCm) < 1e-6
      return { ...room, ceilingHeightCm: fullHeight ? available : Math.min(available, room.ceilingHeightCm) }
    })
    const walls = (old?.walls ?? []).map(wall => ({
      ...wall, heightCm: wall.heightCm === old!.heightCm ? height : Math.min(height, wall.heightCm),
    }))
    return {
      id: floor.id, name: floor.name.trim(), revision: old?.revision, boundary,
      heightCm: floor.heightCm, rooms, walls, doorways: old?.doorways ?? [],
      windows: old?.windows ?? [], items: old?.items ?? [],
    }
  })
  return {
    ...(removedFloorIds.length ? { removedFloorIds } : {}),
    name: settings.name.trim(), revision: source.revision, boundary: settings.boundary,
    defaultFloorHeightCm: settings.defaultHeight, targetTotalHeightCm: settings.target || undefined, floors,
  }
}

/** 已归档的实体只能留作历史。副本修复内部引用，不沿用设备 ID 和场景配置。 */
export function copyDraft(floor: FloorView, draft: FloorContents): HomeFloorInput {
  const rooms = new Map(draft.rooms.map(room => [room.id, createId('room')]))
  const walls = new Map(draft.walls.map(wall => [wall.id, createId('wall')]))
  const roomId = (id: string) => rooms.get(id) ?? id
  const wallId = (id: string) => walls.get(id) ?? id
  return {
    id: createId('floor'), name: floor.name.slice(0, 116) + ' · 草稿副本',
    heightCm: floor.heightCm, boundary: floor.boundary,
    rooms: draft.rooms.map(r => ({ ...r, id: roomId(r.id) })),
    walls: draft.walls.map(w => ({ ...w, id: wallId(w.id) })),
    items: draft.items.map(i => ({ ...i, id: createId('item'), deviceId: null, roomId: roomId(i.roomId),
      wallId: i.wallId && wallId(i.wallId) })),
    doorways: draft.doorways.map(d => ({ ...d, id: createId('doorway'), deviceId: null, wallId: wallId(d.wallId),
      roomIds: d.roomIds.map(roomId),
      swing: d.swing ? { ...d.swing, roomId: d.swing.roomId ? roomId(d.swing.roomId) : null } : d.swing })),
    windows: draft.windows.map(w => ({ ...w, id: createId('window'), deviceId: null, wallId: wallId(w.wallId),
      roomId: w.roomId && roomId(w.roomId) })),
  }
}
