import type { Layout, Point } from '@/types/layout'

const corners: Point[] = [
  { xCm: 0, yCm: 0 }, { xCm: 580, yCm: 0 },
  { xCm: 580, yCm: 420 }, { xCm: 0, yCm: 420 },
]
const roomId = 'demo-living-room'

// Local, read-only fixture for checking both renderers against the same layout.
export const sampleLayout: Layout = {
  floorId: 'demo-floor',
  revision: 0,
  rooms: [{ id: roomId, name: '客厅', boundary: corners }],
  walls: corners.map((start, index) => ({
    id: `wall-${index + 1}`,
    start,
    end: corners[(index + 1) % corners.length],
    thicknessCm: 14,
    heightCm: 245,
  })),
  items: [
    { id: 'sofa-1', roomId, name: '布艺沙发', templateId: 'sofa', xCm: 210, yCm: 89, widthCm: 232, depthCm: 91, heightCm: 83, rotationDeg: 0 },
    { id: 'table-1', roomId, name: '茶几', templateId: 'table', xCm: 210, yCm: 213, widthCm: 125, depthCm: 61, heightCm: 43, rotationDeg: 0 },
    { id: 'chair-1', roomId, name: '休闲椅', templateId: 'chair', xCm: 439, yCm: 239, widthCm: 81, depthCm: 86, heightCm: 86, rotationDeg: 28 },
    { id: 'lamp-1', roomId, name: '客厅灯', templateId: 'lamp', xCm: 470, yCm: 78, widthCm: 36, depthCm: 36, heightCm: 152, rotationDeg: 0, deviceId: 'demo-lamp' },
  ],
}
