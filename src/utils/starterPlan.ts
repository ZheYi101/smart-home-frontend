import type { FloorView, Item, Room, Wall } from '@/types/layout'

export const STARTER = { widthCm: 940, depthCm: 740, heightCm: 280 }

const point = (xCm: number, yCm: number) => ({ xCm, yCm })
const box = (x: number, y: number, w: number, d: number) =>
  [point(x, y), point(x + w, y), point(x + w, y + d), point(x, y + d)]

/** 新账号的参考户型。没有设备标识，只有用户主动保存后才由系统分配设备。 */
export function starterPlan(): FloorView {
  const { widthCm: width, depthCm: depth, heightCm } = STARTER
  const room = (id: string, name: string, roomType: string, vertices: Room['vertices']): Room =>
    ({ id, name, roomType, vertices, floorOffsetCm: 0, ceilingHeightCm: heightCm })
  const wall = (id: string, x1: number, y1: number, x2: number, y2: number): Wall =>
    ({ id, start: point(x1, y1), end: point(x2, y2), thicknessCm: 12, heightCm })
  function furniture(id: string, key: string, name: string, roomId: string,
      w: number, d: number, h: number, x: number, y: number, rotationDeg = 0): Item {
    return {
      id, elementKind: 'item', itemTypeId: 'builtin.' + key, name, roomId, anchorType: 'floor',
      properties: key === 'lamp' ? { mount: '落地灯' } : {},
      dimensions: { widthCm: w, depthCm: d, heightCm: h },
      rotationDeg, position: { ...point(x, y), zCm: h / 2 },
    }
  }
  const lamp = (id: string, name: string, room: string, x: number, y: number) =>
    furniture(id, 'lamp', name, room, 30, 30, 140, x, y)

  return {
    id: 'preview', name: '参考户型', level: 0, revision: 0, homeRevision: 0,
    heightCm, elevationCm: 0, boundary: box(0, 0, width, depth),
    rooms: [
      room('living', '客厅', 'living', box(0, 0, 540, depth)),
      room('bedroom', '卧室', 'bedroom', box(540, 0, 400, 370)),
      room('study', '书房', 'study', box(540, 370, 400, 370)),
    ],
    walls: [
      wall('north', 0, 0, width, 0), wall('east', width, 0, width, depth),
      wall('south', 0, depth, width, depth), wall('west', 0, 0, 0, depth),
      wall('hall', 540, 0, 540, depth), wall('partition', 540, 370, width, 370),
    ],
    items: [
      furniture('sofa', 'sofa', '沙发', 'living', 160, 80, 75, 240, 94),
      furniture('seat', 'sofa', '双人沙发', 'living', 160, 80, 75, 82, 236, 90),
      furniture('dining', 'dining-table', '餐桌', 'living', 140, 80, 75, 274, 506),
      lamp('floor-lamp', '落地灯', 'living', 74, 72),
      furniture('bed', 'bed', '双人床', 'bedroom', 160, 200, 50, 762, 134),
      lamp('bed-lamp', '床头灯', 'bedroom', 878, 66),
      furniture('desk', 'dining-table', '书桌', 'study', 140, 80, 75, 758, 486),
      lamp('study-lamp', '阅读灯', 'study', 874, 484),
      furniture('robot', 'robot-vacuum', '扫地机器人', 'living', 34, 34, 9, 110, 640),
      {
        id: 'ac', name: '客厅空调', itemTypeId: 'builtin.air-conditioner', elementKind: 'item',
        anchorType: 'wall', roomId: 'living', wallId: 'north', rotationDeg: 0,
        dimensions: { widthCm: 90, depthCm: 28, heightCm: 28 },
        position: { offsetCm: 390, zCm: 218 }, properties: {},
      },
    ],
    doorways: [
      { id: 'bed-door', name: '卧室门', elementKind: 'doorway', itemTypeId: 'builtin.smart-door',
        properties: {}, wallId: 'hall', roomIds: ['living', 'bedroom'], offsetCm: 260,
        widthCm: 90, bottomCm: 0, heightCm: 210 },
      { id: 'study-door', name: '书房门洞', elementKind: 'doorway', itemTypeId: 'builtin.doorway',
        properties: {}, wallId: 'hall', roomIds: ['living', 'study'], offsetCm: 594,
        widthCm: 90, bottomCm: 0, heightCm: 210 },
    ],
    windows: [
      { id: 'living-window', name: '客厅电动窗', elementKind: 'window', itemTypeId: 'builtin.motorized-window',
        properties: {}, wallId: 'south', roomId: 'living', offsetCm: 268, widthCm: 180, bottomCm: 90, heightCm: 120 },
      { id: 'study-window', name: '书房窗户', elementKind: 'window', itemTypeId: 'builtin.window',
        properties: {}, wallId: 'east', roomId: 'study', offsetCm: 580, widthCm: 180, bottomCm: 90, heightCm: 120 },
    ],
  }
}
