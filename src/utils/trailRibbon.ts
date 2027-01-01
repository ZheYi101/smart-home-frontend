import type { TrailPoint } from '@/types/robot'

export interface RibbonGeometry {
  positions: number[]
  normals: number[]
  indices: number[]
}

/** 平面内向量（x, z）。 */
type Vec = [number, number]

function norm(x: number, z: number): Vec {
  const length = Math.hypot(x, z)
  return length < 1e-9 ? [0, 0] : [x / length, z / length]
}

/**
 * 把轨迹点串铺成贴地的带状网格：每个点向行进方向的两侧各扩半宽，相邻两对左右点组成一个四边形。
 * 不用 WebGL 的线图元画轨迹——部分环境（远程桌面、软件渲染）会吞掉线图元，而且一条像素宽的线在全景里也看不清。
 * 拐角处左右顶点取前后两段法向的角平分线并按夹角放大会宽，急转弯也不会翻面或断开。
 * 单位是米；高度由调用方给出，法线朝上。
 */
export function trailRibbon(points: readonly TrailPoint[], width: number, height: number): RibbonGeometry {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  if (points.length < 2 || width <= 0) return { positions, normals, indices }
  const half = width / 2
  const xs = points.map(point => point.xCm / 100)
  const zs = points.map(point => point.yCm / 100)
  // 先去掉连续重复点：它们没有方向，留在点串里只会让拐角的角平分线算错。
  const kept: number[] = []
  for (let i = 0; i < points.length; i++) {
    const last = kept[kept.length - 1]
    if (last === undefined || Math.hypot(xs[i] - xs[last], zs[i] - zs[last]) > 1e-6) kept.push(i)
  }
  if (kept.length < 2) return { positions, normals, indices }
  // segs[k] 是点 k 到点 k+1 的单位方向。
  const segs: Vec[] = []
  for (let k = 0; k < kept.length - 1; k++) segs.push(norm(xs[kept[k + 1]] - xs[kept[k]], zs[kept[k + 1]] - zs[kept[k]]))
  for (let k = 0; k < kept.length; k++) {
    // 左法向 (-dz, dx)。端点直接用相邻段的法向；中间点取前后两段法向的角平分线，并除以 cos(θ/2) 保持带宽不变。
    const before = segs[Math.max(0, k - 1)]
    const after = segs[Math.min(segs.length - 1, k)]
    let nx = -before[1] - after[1]
    let nz = before[0] + after[0]
    const length = Math.hypot(nx, nz)
    if (length < 1e-9) {
      // 180° 掉头：法向相互抵消，退化为后一段的法向。
      nx = -after[1]; nz = after[0]
    } else {
      // 两段法向夹角为 θ，length = 2cos(θ/2)；除以它得到单位角平分线，再乘回 1/cos(θ/2) 放大会宽。
      const scale = 2 / Math.max(.5, length)
      nx = nx / length * scale; nz = nz / length * scale
    }
    positions.push(xs[kept[k]] + nx * half, height, zs[kept[k]] + nz * half)
    positions.push(xs[kept[k]] - nx * half, height, zs[kept[k]] - nz * half)
    normals.push(0, 1, 0, 0, 1, 0)
  }
  for (let k = 0; k < kept.length - 1; k++) {
    const a = k * 2, b = a + 1, c = a + 2, d = a + 3
    // 绕序按 Babylon 左手系从上方看的正面给定（实测：反过来会被背面剔除成零星碎片）。
    indices.push(a, b, c, b, d, c)
  }
  return { positions, normals, indices }
}
