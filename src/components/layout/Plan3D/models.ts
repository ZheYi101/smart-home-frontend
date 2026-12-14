import { Matrix } from '@babylonjs/core/Maths/math.vector'
import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { CreateCylinderVertexData } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'

/** 统一中心与单位包围盒。各零件合并成一个可点选网格，同款设备只共享几何。 */
export function modelData(key: string): VertexData {
  const parts: VertexData[] = []
  function add(data: VertexData, shade: number | [number, number, number], x: number, y: number, z: number) {
    data.transform(Matrix.Translation(x, y, z))
    const colors: number[] = []
    const rgb = typeof shade === 'number' ? [shade, shade, shade] : shade
    for (let i = 0; i < (data.positions?.length ?? 0); i += 3) colors.push(...rgb, 1)
    data.colors = colors
    parts.push(data)
  }
  function block(w: number, h: number, d: number, x = 0, y = 0, z = 0, shade: number | [number, number, number] = 1) {
    add(CreateBoxVertexData({ width: w, height: h, depth: d }), shade, x, y, z)
  }
  function cylinder(base: number, top: number, height: number, y: number, shade = 1) {
    add(CreateCylinderVertexData({ diameterBottom: base, diameterTop: top, height, tessellation: 24 }),
      shade, 0, y, 0)
  }
  switch (key) {
    case 'builtin.lamp':
      cylinder(.84, .72, .04, -.48, .55)
      cylinder(.11, .08, .73, -.1, .52)
      cylinder(1, .66, .24, .38)
      cylinder(1, 1, .018, .253, .74)
      break
    case 'builtin.sofa':
      block(1, .29, 1, 0, -.275, 0, .82)
      block(1, .63, .18, 0, .185, -.41, .94)
      for (const side of [-1, 1]) {
        block(.12, .39, .82, side * .44, .065, .09, .87)
        block(.37, .175, .79, side * .19, -.045, .09)
        block(.353, .49, .18, side * .186, .286, -.245, 1.08)
        block(.15, .31, .159, side * .29, .195, -.078, side === 1 ? [1.2, .8, .6] : [1.1, 1.05, .87])
        for (const end of [-1, 1]) block(.08, .08, .12, side * .435, -.46, end * .4, .46)
      }
      break
    case 'builtin.bed':
      block(1, .34, 1, 0, -.33, 0, .57)
      block(1, .66, .055, 0, .17, -.4725, .72)
      block(.98, .29, .93, 0, -.015, .025)
      block(.99, .1, .59, 0, .18, .2, [.59, .78, .82])
      block(.996, .132, .16, 0, .196, -.015, [.75, .915, .96])
      block(.992, .116, .11, 0, .192, .36, [.93, .69, .5])
      for (const side of [-1, 1]) block(.39, .15, .205, side * .218, .205, -.304, 1.2)
      break
    case 'builtin.dining-table':
      block(1, .12, 1, 0, .44, 0)
      for (const edge of [-1, 1]) for (const side of [-1, 1]) {
        block(.24, .016, .28, edge * .235, .498, side * .258, [1.2, 1.31, 1.44])
      }
      for (const x of [-.43, .43]) for (const z of [-.4, .4]) block(.06, .88, .09, x, -.06, z, .67)
      break
    case 'builtin.air-conditioner':
      block(.99, .82, .96, 0, .09, 0, 1.15)
      block(.96, .18, .79, 0, -.41, 0, .64)
      for (const z of [-.483, .483]) block(.86, .085, .032, 0, -.229, z, .39)
      for (const z of [-.23, -.11, .01]) block(.86, .009, .05, 0, .496, z, .67)
      break
    case 'builtin.curtain':
      block(1, .045, .9, 0, .4775, 0, .5)
      for (let i = 0; i < 16; i++) block(1 / 16, .955, i % 2 ? .98 : .78, (i + .5) / 16 - .5, -.0225, 0, i % 2 ? .84 : 1)
      break
    case 'builtin.doorway':
    case 'builtin.smart-door':
      block(.99, .99, .68, 0, 0, 0, .87)
      for (const side of [-1, 1]) {
        block(.78, .74, .05, 0, .05, side * .343)
        block(.165, .034, .14, .34, -.03, side * .428, 1.46)
      }
      break
    case 'builtin.window':
    case 'builtin.motorized-window':
      block(1, 1, .24, 0, 0, 0, 1.16)
      for (const x of [-.482, 0, .482]) block(.036, 1, .87, x, 0, 0, .62)
      for (const y of [-.475, .475]) block(1, .05, 1, 0, y, 0, .71)
      break
    default:
      block(1, 1, 1)
  }
  return parts[0].merge(parts.slice(1))
}
