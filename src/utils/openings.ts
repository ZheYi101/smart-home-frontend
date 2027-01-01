export const MIN_OPENING_WIDTH_CM = 40

function roundCm(value: number): number {
  return Math.round(value * 10) / 10
}

/** 在墙上按下并拉伸时，根据起点与当前投影计算居中的门窗中心与宽度。 */
export function openingFromDrag(
  startOffsetCm: number,
  pointerOffsetCm: number,
  wallLengthCm: number,
  minWidthCm = MIN_OPENING_WIDTH_CM,
): { offsetCm: number; widthCm: number } {
  const start = Math.max(0, Math.min(startOffsetCm, wallLengthCm))
  const end = Math.max(0, Math.min(pointerOffsetCm, wallLengthCm))
  const widthCm = wallLengthCm < minWidthCm
    ? wallLengthCm
    : Math.min(wallLengthCm, Math.max(minWidthCm, Math.abs(end - start)))
  const half = widthCm / 2
  const offsetCm = Math.max(half, Math.min((start + end) / 2, wallLengthCm - half))
  return { offsetCm: roundCm(offsetCm), widthCm: roundCm(widthCm) }
}

/** 拖动门窗某一端把手时，固定另一端并沿墙拉伸宽度。 */
export function openingFromResize(
  anchorOffsetCm: number,
  pointerOffsetCm: number,
  side: 'start' | 'end',
  wallLengthCm: number,
  minWidthCm = MIN_OPENING_WIDTH_CM,
): { offsetCm: number; widthCm: number } {
  if (wallLengthCm < minWidthCm) {
    return { offsetCm: roundCm(wallLengthCm / 2), widthCm: roundCm(wallLengthCm) }
  }
  if (side === 'start') {
    const start = Math.max(0, Math.min(pointerOffsetCm, anchorOffsetCm - minWidthCm))
    const widthCm = Math.min(wallLengthCm, anchorOffsetCm - start)
    return { offsetCm: roundCm((start + anchorOffsetCm) / 2), widthCm: roundCm(widthCm) }
  }
  const end = Math.min(wallLengthCm, Math.max(pointerOffsetCm, anchorOffsetCm + minWidthCm))
  const widthCm = Math.min(wallLengthCm, end - anchorOffsetCm)
  return { offsetCm: roundCm((anchorOffsetCm + end) / 2), widthCm: roundCm(widthCm) }
}
