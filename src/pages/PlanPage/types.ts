export type EditorTool = 'select' | 'wall' | 'room' | 'structure'
export type ViewMode = '2d' | 'split' | '3d'

export interface StructureSelection {
  kind: 'wall' | 'room'
  id: string
}
