import { pleats, slidingPanels } from '@/utils/sceneGeometry'
import { Matrix } from '@babylonjs/core/Maths/math.vector'
import { CreateBoxVertexData } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { CreateCylinderVertexData } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'

/** 统一中心与单位包围盒。各零件合并成一个可点选网格，同款设备只共享几何。 */
export function modelData(key: string, opening = 0): VertexData {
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
    case 'builtin.chair':
      block(1, .12, 1, 0, -.01, 0)
      block(.96, .12, .88, 0, .067, .042, [1.09, 1.14, 1.24])
      block(.98, .24, .12, 0, .38, -.44)
      for (const x of [-.4, .4]) {
        block(.1, .93, .1, x, -.035, -.425, .73)
        block(.1, .45, .1, x, -.275, .4, .73)
      }
      break
    case 'builtin.tv':
      block(1, .86, .19, 0, .07, 0, [.19, .22, .26])
      block(.956, .79, .02, 0, .078, .101, [.28, .42, .55])
      block(.19, .1, .26, 0, -.41, 0, .29)
      block(.51, .05, 1, 0, -.475, 0, .46)
      break
    case 'builtin.plant':
      add(CreateCylinderVertexData({ diameterBottom: .53, diameterTop: .78, height: .34, tessellation: 20 }),
        [1, .73, .62], 0, -.33, 0)
      cylinder(.68, .68, .025, -.154, .25)
      cylinder(.06, .04, .47, .075, .55)
      for (let i = 0; i < 9; i++) {
        const angle = i * Math.PI * 2 / 9
        const offset = i % 3 === 1 ? .15 : .26
        const leaf = CreateCylinderVertexData({ diameterBottom: .065, diameterTop: .305, height: .37, tessellation: 7 })
        leaf.transform(Matrix.RotationZ(-.62).multiply(Matrix.RotationY(-angle)))
        add(leaf, i % 2 ? [.27, .54, .31] : [.42, .68, .4],
          Math.cos(angle) * offset, .085 + (i % 3) * .095, Math.sin(angle) * offset)
      }
      break
    case 'builtin.coffee-table':
      block(1, .13, 1, 0, .435, 0)
      block(.93, .07, .82, 0, -.27, 0, .81)
      for (const x of [-.42, .42]) for (const z of [-.4, .4]) block(.07, .88, .09, x, -.06, z, .56)
      break
    case 'builtin.fridge':
      block(1, 1, .83, 0, 0, -.085, .82)
      block(1, .64, .12, 0, .18, .39, 1.04)
      block(1, .35, .12, 0, -.325, .39, 1.01)
      for (const offset of [.085, -.28]) block(.037, .17, .055, -.38, offset, .47, .49)
      break
    case 'builtin.toilet': {
      block(.99, .84, .29, 0, .08, -.355)
      const ring = (width: number, depth: number, height: number, y: number, shade: number) => {
        const oval = CreateCylinderVertexData({ diameter: 1, height, tessellation: 18 })
        oval.transform(Matrix.Scaling(width, 1, depth))
        add(oval, shade, 0, y, .14)
      }
      ring(.74, .49, .28, -.36, .84)
      ring(.98, .72, .25, -.105, .94)
      ring(.97, .71, .047, .046, 1.03)
      ring(.7, .49, .015, .071, .78)
      break
    }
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
      pleats(opening).forEach(({ x, width }, i) => block(width, .955, i % 2 ? .98 : .78, x, -.0225, 0, i % 2 ? .84 : 1))
      break
    case 'builtin.doorway':
    case 'builtin.smart-door':
      block(.99, .99, .68, 0, 0, 0, .87)
      for (const side of [-1, 1]) {
        block(.78, .74, .05, 0, .05, side * .343)
        block(.165, .034, .14, .34, -.03, side * .428, 1.46)
      }
      break
    case 'builtin.motorized-window':
      for (const x of [-.482, .482]) block(.036, 1, .98, x, 0, 0, .64)
      for (const y of [-.475, .475]) block(1, .05, 1, 0, y, 0, .71)
      for (const panel of slidingPanels(opening)) {
        block(.444, .85, .075, panel.x, 0, panel.z, 1.16)
        for (const x of [-.218, .218]) block(.028, .9, .32, panel.x + x, 0, panel.z, .57)
        for (const y of [-.436, .436]) block(.464, .028, .32, panel.x, y, panel.z, .64)
      }
      break
    case 'builtin.window':
      block(1, 1, .24, 0, 0, 0, 1.16)
      for (const x of [-.482, 0, .482]) block(.036, 1, .87, x, 0, 0, .62)
      for (const y of [-.475, .475]) block(1, .05, 1, 0, y, 0, .71)
      break
    default:
      block(1, 1, 1)
  }
  return parts[0].merge(parts.slice(1))
}
