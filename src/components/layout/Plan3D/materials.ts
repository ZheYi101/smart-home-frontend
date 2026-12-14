import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { Scene } from '@babylonjs/core/scene'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Room } from '@/types/layout'

export function floorFinish(room: Room) {
  if (['kitchen', 'bathroom', 'balcony'].includes(room.roomType)) return { color: '#CFD9D5', tile: true }
  if (room.roomType === 'bedroom') return { color: '#E8D4BD', tile: false }
  return { color: room.floorOffsetCm ? '#E9D8C2' : '#F3E4CD', tile: false }
}

/** 同一房屋的水平面共享两张程序化材质。纹理坐标来自房屋的米制投影。 */
export function floorTexture(scene: Scene, tile: boolean) {
  const size = 512
  const texture = new DynamicTexture(tile ? 'stone' : 'oak', size, scene, true)
  texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE
  const ctx = texture.getContext()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, size, size)
  const step = tile ? 128 : 32
  for (let row = 0; row < size / step; row++) {
    const h = row * step
    const length = tile ? 128 : 256
    for (let x = tile ? 0 : -(row * 93 % 256); x < size; x += length) {
      ctx.fillStyle = 'rgba(115,88,62,' + (tile ? .02 : (.04 + .024 * ((row + Math.floor(x / 256) + 3) % 4))) + ')'
      ctx.fillRect(x, h, length, step)
      ctx.fillStyle = 'rgba(94,72,53,.16)'
      ctx.fillRect(x, h, length, 1.4)
      ctx.fillRect(x, h, 1.4, step)
      if (!tile) {
        ctx.fillStyle = 'rgba(153,108,82,.08)'
        for (let n = 0; n < 8; n++) ctx.fillRect(x + 12 * (n % 4), h + 3.6 * n, length * .64, .8)
      }
    }
  }
  texture.update(false)
  return texture
}

/** 沿投影平面逐圈减弱接触阴影，不依赖额外阴影贴图和外部光照资源。 */
export function softPatch() {
  const positions: number[] = []
  const colors: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const steps = 36
  const radii = [0, .15, .265, .335, .4, .5]
  const opacity = [.83, .77, .6, .34, .10, 0]
  radii.forEach((radius, ring) => {
    for (let j = 0; j < steps; j++) {
      const angle = j / steps * Math.PI * 2
      positions.push(Math.cos(angle) * radius, 0, Math.sin(angle) * radius)
      normals.push(0, 1, 0)
      colors.push(1, 1, 1, opacity[ring])
      const p = ring * steps + j
      const q = ring * steps + (j + 1) % steps
      if (ring) indices.push(p, q, q - steps, p, q - steps, p - steps)
    }
  })
  const data = new VertexData()
  Object.assign(data, { positions, indices, normals, colors })
  return data
}
