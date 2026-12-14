import type { HomeView, Point } from '@/types/layout'
import type { SaveHomeInput } from '@/services/layout'
import { isSimplePolygon, polygonCoversPolygon } from './geometry'

export interface LevelSettings {
  id: string
  name: string
  heightCm: number
  boundary: Point[]
  inherit: boolean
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
    levels: home.floors.map(floor => ({
      id: floor.id, name: floor.name, heightCm: floor.heightCm,
      boundary: floor.boundary.map(point => ({ ...point })),
      inherit: JSON.stringify(floor.boundary) === JSON.stringify(home.boundary),
    })),
  }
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
  const { delta } = distribution(settings)
  if (!settings.name.trim()) throw new Error('请填写房屋名称。')
  if (!validBoundary(settings.boundary)) throw new Error('整屋轮廓需要至少三个顶点，边不能自交。')
  if (!(settings.defaultHeight > 0) || settings.defaultHeight + delta <= 0) throw new Error('调整后的默认层高须为正数。')
  const floors = settings.levels.map((floor, index) => {
    const old = source.floors[index]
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
      const fullHeight = Math.abs(room.floorOffsetCm + room.ceilingHeightCm - old.heightCm) < 1e-6
      return { ...room, ceilingHeightCm: fullHeight ? available : Math.min(available, room.ceilingHeightCm) }
    })
    const walls = (old?.walls ?? []).map(wall => ({
      ...wall, heightCm: wall.heightCm === old.heightCm ? height : Math.min(height, wall.heightCm),
    }))
    return {
      id: floor.id, name: floor.name.trim(), revision: old?.revision, boundary,
      heightCm: floor.heightCm, rooms, walls, doorways: old?.doorways ?? [],
      windows: old?.windows ?? [], items: old?.items ?? [],
    }
  })
  return {
    name: settings.name.trim(), revision: source.revision, boundary: settings.boundary,
    defaultFloorHeightCm: settings.defaultHeight, targetTotalHeightCm: settings.target || undefined, floors,
  }
}
