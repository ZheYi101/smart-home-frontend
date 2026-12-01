export interface Point {
  xCm: number
  yCm: number
}

export interface Room {
  id: string
  name: string
  boundary: readonly Point[]
}

export interface Wall {
  id: string
  start: Point
  end: Point
  thicknessCm: number
  heightCm: number
}

export interface LayoutItem extends Point {
  id: string
  roomId: string
  name: string
  templateId: string
  widthCm: number
  depthCm: number
  heightCm: number
  rotationDeg: number
  deviceId?: string
}

export interface Layout {
  floorId: string
  revision: number
  rooms: readonly Room[]
  walls: readonly Wall[]
  items: readonly LayoutItem[]
}
