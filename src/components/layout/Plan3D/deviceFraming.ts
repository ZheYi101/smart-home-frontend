import { shallowRef } from 'vue'
import type { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Camera } from '@babylonjs/core/Cameras/camera'
import { Vector2, type Vector3 } from '@babylonjs/core/Maths/math.vector'
import { framingOffset, type SceneAnchor } from '@/utils/sceneControls'

function viewpoint(camera: ArcRotateCamera) {
  const { alpha, beta, radius, target } = camera
  return { alpha, beta, radius, target: target.clone() }
}

function move(camera: ArcRotateCamera, next: ReturnType<typeof viewpoint>) {
  camera.stopInterpolation()
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    camera.inertialAlphaOffset = camera.inertialBetaOffset = camera.inertialRadiusOffset = 0
    camera.setTarget(next.target, false, true, true)
    Object.assign(camera, { alpha: next.alpha, beta: next.beta, radius: next.radius })
    return
  }
  // 手动旋转或滚轮会中断引擎插值。屏幕偏移单独按画幅和半径计算。
  camera.interpolateTo(next.alpha, next.beta, next.radius, next.target, new Vector2(NaN, NaN), .055)
}

export function useDeviceFraming() {
  const previous = shallowRef<ReturnType<typeof viewpoint>>()
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const shift = new Vector2()
  const goal = new Vector2()
  let framing = true

  function reset(camera: ArcRotateCamera) {
    camera.stopInterpolation()
    camera.targetScreenOffset.set(0, 0)
    previous.value = undefined
    shift.set(0, 0)
    goal.set(0, 0)
    framing = true
  }

  function leave(camera: ArcRotateCamera) {
    if (previous.value) move(camera, previous.value)
    previous.value = undefined
    goal.set(0, 0)
    framing = true
  }

  function focus(camera: ArcRotateCamera, target: Vector3) {
    if (previous.value) {
      move(camera, previous.value)
      previous.value = undefined
    } else {
      const pose = viewpoint(camera)
      previous.value = pose
      move(camera, { ...pose, target, radius: Math.min(pose.radius, 4.6) })
    }
  }

  function frame(anchor: SceneAnchor) {
    if (!framing) return
    framing = false
    const offset = framingOffset({ ...anchor, x: anchor.x - shift.x, y: anchor.y - shift.y })
    goal.set(offset.x, offset.y)
  }

  function update(camera: ArcRotateCamera, height: number) {
    if (!height || (!shift.x && !shift.y && !goal.x && !goal.y)) return
    const dt = camera.getEngine().getDeltaTime()
    const t = motion.matches ? 1 : 1 - Math.exp(-dt / 65)
    shift.x = Math.abs(goal.x - shift.x) < .5 ? goal.x : shift.x + (goal.x - shift.x) * t
    shift.y = Math.abs(goal.y - shift.y) < .5 ? goal.y : shift.y + (goal.y - shift.y) * t
    const span = camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? .8 : 2 * Math.tan(camera.fov / 2)
    const ratio = camera.radius * span / height
    camera.targetScreenOffset.set(shift.x * ratio, -shift.y * ratio)
  }

  return { previous, reset, leave, focus, frame, update }
}
