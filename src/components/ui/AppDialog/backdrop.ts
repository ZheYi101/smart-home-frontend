type Position = Pick<MouseEvent, 'clientX' | 'clientY' | 'target'>
type Press = Position & Pick<PointerEvent, 'isPrimary' | 'button'>

// 原生 dialog 会把遮罩事件派发给自身，边框和正文内的空白仍属于弹窗。
function outside(dialog: HTMLDialogElement | null, event: Position) {
  if (!dialog || event.target !== dialog) return false
  const { left, top, right, bottom } = dialog.getBoundingClientRect()
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom
}

export function backdropTap() {
  let press: { x: number; y: number } | undefined
  function cancel() { press = undefined }
  function start(dialog: HTMLDialogElement | null, event: Press, busy: boolean) {
    press = !busy && event.isPrimary && event.button === 0 && outside(dialog, event)
      ? { x: event.clientX, y: event.clientY }
      : undefined
  }
  function move(event: Position) {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancel()
  }
  function finish(dialog: HTMLDialogElement | null, event: Position) {
    move(event)
    const accepted = !!press && outside(dialog, event)
    cancel()
    return accepted
  }
  return { start, move, finish, cancel }
}
