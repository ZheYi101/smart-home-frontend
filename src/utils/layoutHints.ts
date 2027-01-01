import type { Doorway, FloorContents, ItemType, Wall, WallPosition } from '@/types/layout'
import { itemFootprint, pointOnWall, wallLength } from './geometry'
import { footprintsOverlap, overlappingItem } from './overlap'

export interface PlacementHint {
  id: string
  targetName: string
  relatedId?: string
  message: string
}

/** 门两侧各预留 60 厘米。它是摆放建议，不能阻止旧户型保存。 */
function passage(wall: Wall, door: Doorway) {
  const length = wallLength(wall) || 1
  const center = pointOnWall(wall, door.offsetCm)
  const ux = (wall.end.xCm - wall.start.xCm) / length
  const uy = (wall.end.yCm - wall.start.yCm) / length
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const along = door.widthCm / 2 * a
    const across = (60 + wall.thicknessCm / 2) * b
    return {
      xCm: center.xCm + ux * along - uy * across,
      yCm: center.yCm + uy * along + ux * across,
    }
  })
}

export function placementHints(contents: FloorContents, types: ItemType[] = []): PlacementHint[] {
  const hints: PlacementHint[] = []
  const curtains = new Set(types.filter(t => t.category === 'curtain' || t.deviceTypeId === 'builtin.curtain').map(t => t.id))
  curtains.add('builtin.curtain')
  const paths = contents.doorways.flatMap(door => {
    const wall = contents.walls.find(w => w.id === door.wallId)
    return wall ? [{ door, polygon: passage(wall, door) }] : []
  })
  for (const item of contents.items) {
    const id = item.id
    const targetName = item.name
    const collision = overlappingItem(item, contents.items, contents.rooms, contents.walls)
    if (collision) {
      hints.push({ id, targetName, relatedId: collision.id,
        message: '与「' + collision.name + '」在三维空间重叠，请调整位置或高度。' })
    }
    if (item.anchorType === 'floor' && paths.length) {
      const footprint = itemFootprint(item)
      for (const { door, polygon } of paths) {
        if (!door.roomIds.includes(item.roomId) || !footprintsOverlap(footprint, polygon)) continue
        hints.push({ id, targetName, relatedId: door.id, message: '靠近「' + door.name + '」，建议在门口留出 60 cm 通道。' })
      }
    } else if (item.anchorType === 'wall' && curtains.has(item.itemTypeId)) {
      const center = (item.position as WallPosition).offsetCm
      const matched = contents.windows.some(win => win.wallId === item.wallId &&
        (!win.roomId || win.roomId === item.roomId) &&
        Math.abs(win.offsetCm - center) < (item.dimensions.widthCm + win.widthCm) / 2 - .01)
      if (!matched) hints.push({ id, targetName, message: '下方未找到窗户。如用作隔帘，可保留当前位置。' })
    }
  }
  return hints
}
