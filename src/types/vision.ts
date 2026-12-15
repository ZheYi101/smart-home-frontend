export type SourceMode = 'floorplan' | 'photo'
export type RelativePoint = [number, number]

export interface SeenItem {
  name: string
  kind: 'sofa' | 'bed' | 'table' | 'lamp' | 'ac' | 'curtain' | 'chair' | 'tv' | 'plant' | 'coffee-table' | 'fridge' | 'toilet' | 'other'
  center: RelativePoint
  rotation: number
  confidence: number
}

export interface SeenRoom {
  name: string
  roomType: string
  outline: RelativePoint[]
  confidence: number
  furniture: SeenItem[]
}

export interface VisionResult {
  rooms: SeenRoom[]
  skipped: number
}

export interface ReviewItem extends SeenItem {
  enabled: boolean
  excluded?: boolean
  typeId: string
}

export interface ReviewRoom extends Omit<SeenRoom, 'furniture'> {
  enabled: boolean
  targetId: string
  updateDetails: boolean
  furniture: ReviewItem[]
}

export interface Frame {
  xCm: number
  yCm: number
  widthCm: number
  depthCm: number
}

export interface Trace extends Frame {
  image: string
  opacity: number
}

export interface Provider {
  name: string
  baseUrl: string
  model: string
  requiresKey: boolean
}
