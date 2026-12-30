/** 手机在静止后只补绘静态画面。相机惯性、交互和设备更新会重新唤醒连续绘制。 */
export function renderCadence() {
  let awakeUntil = 0
  let lastDraw = -Infinity
  function wake(now: number) {
    awakeUntil = now + 450
  }
  function shouldDraw(now: number, conserve: boolean, changed: boolean) {
    if (changed) wake(now)
    if (conserve && now > awakeUntil && now - lastDraw < 500) return false
    lastDraw = now
    return true
  }
  return { wake, shouldDraw }
}
