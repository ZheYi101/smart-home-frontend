import { shallowRef } from 'vue'
import type { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Camera } from '@babylonjs/core/Cameras/camera'
import { Vector2, type Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { SceneAnchor } from '@/utils/sceneControls'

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
  let shift = 0
  let goal = 0
  let framing = true

  function reset(camera: ArcRotateCamera) {
    camera.stopInterpolation()
    camera.targetScreenOffset.set(0, 0)
    previous.value = undefined
    shift = goal = 0
    framing = true
  }

  function leave(camera: ArcRotateCamera) {
    if (previous.value) move(camera, previous.value)
    previous.value = undefined
    goal = 0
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

  // 竖屏和分屏只在点选时给上方留出操作空间。设备靠近底部时不再往下移。
  function frame(anchor: SceneAnchor) {
    if (!framing) return
    framing = false
    if (anchor.width < 600 && anchor.height > anchor.width * .8) {
      goal = Math.max(0, Math.min(110, anchor.height * .17, anchor.height - anchor.y + shift - 90))
    }
  }

  function update(camera: ArcRotateCamera, height: number) {
    if (!height || (!shift && !goal)) return
    const dt = camera.getEngine().getDeltaTime()
    shift = motion.matches || Math.abs(goal - shift) < .5 ? goal : shift + (goal - shift) * (1 - Math.exp(-dt / 65))
    const span = camera.mode === Camera.ORTHOGRAPHIC_CAMERA ? .8 : 2 * Math.tan(camera.fov / 2)
    camera.targetScreenOffset.y = -shift * camera.radius * span / height
  }

  return { previous, reset, leave, focus, frame, update }
}
