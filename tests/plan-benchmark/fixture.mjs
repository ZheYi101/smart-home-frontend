// 一间 12 × 8 米的活动室。留足行间距，第一把椅子的移动范围完全落在房间内。
const point = (xCm, yCm) => ({ xCm, yCm })

export function createFloor() {
  const boundary = [point(0, 0), point(1200, 0), point(1200, 800), point(0, 800)]
  const walls = boundary.map((start, i) => ({
    id: 'w' + i, start, end: boundary[(i + 1) % 4], thicknessCm: 12, heightCm: 280,
  }))
  const rooms = [{
    id: 'r', name: '活动室', roomType: 'living', vertices: boundary, floorOffsetCm: 0, ceilingHeightCm: 280,
  }]
  const items = Array.from({ length: 50 }, (_, i) => ({
    id: 'chair' + i, elementKind: 'item', itemTypeId: 'builtin.chair', name: '椅子 ' + (i + 1),
    roomId: 'r', anchorType: 'floor', properties: {},
    dimensions: { widthCm: 55, depthCm: 56, heightCm: 86 }, rotationDeg: 90 * (i % 4),
    position: { ...point(60 + (i % 10) * 120, 74 + Math.floor(i / 10) * 158), zCm: 43 },
  }))
  const contents = { rooms, walls, items, windows: [], doorways: [] }
  const floor = {
    id: 'stage', name: '1 层', boundary, revision: 0, homeRevision: 0,
    heightCm: 280, level: 0, elevationCm: 0, ...contents,
  }
  return { floor, contents }
}

export function position(t) {
  return { ...point(60 + 22 * Math.sin(t / 280), 74 + 24 * Math.sin(t / 180)), zCm: 43 }
}

export function p95(values) {
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
}
