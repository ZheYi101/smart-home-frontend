export interface Point {
  xCm: number
  yCm: number
}

export interface Room {
  id: string
  name: string
  boundary: Point[]
}

export interface Wall {
  id: string
  x1Cm: number
  y1Cm: number
  x2Cm: number
  y2Cm: number
  thicknessCm: number
  heightCm: number
}

export interface LayoutItem {
  id: string
  furnitureTypeId: string
  name: string
  xCm: number
  yCm: number
  zCm?: number | null
  rotationDeg: number
  widthCm: number
  depthCm: number
  heightCm: number
  properties?: Record<string, unknown>
  roomId?: string | null
  deviceId?: string | null
}

export interface FloorView {
  id: string
  name: string
  level: number
  revision: number
  homeRevision: number
  boundary: Point[]
  heightCm: number
  rooms: Room[]
  walls: Wall[]
  items: LayoutItem[]
}

export interface HomeView {
  id: string
  name: string
  revision: number
  boundary: Point[]
  defaultFloorHeightCm: number
  widthCm: number
  depthCm: number
  totalHeightCm: number
  floors: FloorView[]
}

export interface ConfigProperty {
  key: string
  label: string
  type: 'string' | 'number' | 'boolean' | 'enum' | 'color'
  default?: unknown
  unit?: string | null
  minimum?: number | null
  maximum?: number | null
  options?: string[] | null
}

export interface ConfigSchema {
  properties: ConfigProperty[]
}

export interface FurnitureType {
  id: string
  name: string
  category: string
  widthCm: number
  depthCm: number
  heightCm: number
  iconRef: string
  imageRef: string
  configSchema: ConfigSchema
  deviceTypeId?: string | null
}

export interface DeviceCapability {
  key: string
  valueType: 'boolean' | 'number' | 'enum'
  writable: boolean
  unit?: string | null
  minimum?: number | null
  maximum?: number | null
  options?: string[] | null
  defaultValue: unknown
}

export interface DeviceType {
  id: string
  name: string
  capabilities: DeviceCapability[]
}

export interface Layout {
  floorId: string
  name: string
  level: number
  revision: number
  homeRevision: number
  boundary: Point[]
  heightCm: number
  rooms: Room[]
  walls: Wall[]
  items: LayoutItem[]
}
