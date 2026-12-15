export interface Point {
  xCm: number
  yCm: number
}

export type ElementKind = 'item' | 'doorway' | 'window'
export type AnchorType = 'floor' | 'wall' | 'ceiling'

export interface FloorPosition extends Point {
  zCm: number
}

export interface WallPosition {
  offsetCm: number
  zCm: number
}

export interface CeilingPosition extends Point {
  offsetFromCeilingCm: number
}

export type ItemPosition = FloorPosition | WallPosition | CeilingPosition

export interface Room {
  id: string
  name: string
  roomType: string
  floorOffsetCm: number
  ceilingHeightCm: number
  vertices: Point[]
}

export interface Wall {
  id: string
  start: Point
  end: Point
  thicknessCm: number
  heightCm: number
}

export interface Dimensions {
  widthCm: number
  depthCm: number
  heightCm: number
}

export interface Item {
  id: string
  elementKind: 'item'
  itemTypeId: string
  name: string
  properties: Record<string, unknown>
  anchorType: AnchorType
  roomId: string
  wallId?: string | null
  dimensions: Dimensions
  position: ItemPosition
  rotationDeg: number
  deviceId?: string | null
}

/** 门扇开启方向：开向哪个房间，铰链在门洞的哪一端。 */
export interface DoorSwing {
  roomId?: string | null
  hinge: 'start' | 'end'
}

export interface Doorway {
  id: string
  elementKind: 'doorway'
  itemTypeId: string
  name: string
  properties: Record<string, unknown>
  wallId: string
  roomIds: string[]
  offsetCm: number
  widthCm: number
  bottomCm: number
  heightCm: number
  swing?: DoorSwing | null
  deviceId?: string | null
}

export interface WindowElement {
  id: string
  elementKind: 'window'
  itemTypeId: string
  name: string
  properties: Record<string, unknown>
  wallId: string
  roomId?: string | null
  offsetCm: number
  widthCm: number
  bottomCm: number
  heightCm: number
  deviceId?: string | null
}

export type Opening = Doorway | WindowElement
export type LayoutElement = Item | Opening

export interface FloorView {
  id: string
  name: string
  level: number
  elevationCm: number
  heightCm: number
  revision: number
  homeRevision: number
  boundary: Point[]
  rooms: Room[]
  walls: Wall[]
  doorways: Doorway[]
  windows: WindowElement[]
  items: Item[]
}

export interface HomeView {
  id: string
  name: string
  revision: number
  schemaVersion: number
  coordinateSystemVersion: number
  unit: string
  boundary: Point[]
  defaultFloorHeightCm: number
  floors: FloorView[]
  widthCm: number
  depthCm: number
  totalHeightCm: number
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

export interface ItemType {
  id: string
  elementKind: ElementKind
  name: string
  category: string
  widthCm: number
  depthCm: number
  heightCm: number
  iconRef: string
  imageRef: string
  defaultAnchorType: AnchorType
  configSchema: ConfigSchema
  renderKey: string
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

export interface FloorContents {
  rooms: Room[]
  walls: Wall[]
  doorways: Doorway[]
  windows: WindowElement[]
  items: Item[]
}

export interface Selection {
  kind: 'room' | 'wall' | 'item' | 'doorway' | 'window'
  id: string
}
