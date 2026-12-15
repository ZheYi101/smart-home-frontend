import { detectLinePlan } from './linePlan'

const MAX_EDGE = 1600
const MAX_SIZE = 16 * 1024 * 1024

function surface(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法处理图片。')
  context.fillStyle = 'white'
  context.fillRect(0, 0, w, h)
  return { canvas, context }
}

export async function prepareImage(file: File, turns: number) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('请选择 JPG、PNG 或 WebP 图片。')
  if (file.size > MAX_SIZE) throw new Error('原图超过 16 MB，请裁剪或压缩后再试。')
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => {
    throw new Error('无法读取这张图片，请换一张清晰的静态照片。')
  })
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale)
    if (Math.min(w, h) < 32) throw new Error('图片太小或过长，请裁剪到一间房或一套户型。')
    const { canvas, context } = surface(turns % 2 ? h : w, turns % 2 ? w : h)
    context.translate(canvas.width / 2, canvas.height / 2)
    context.rotate(turns * Math.PI / 2)
    context.drawImage(bitmap, -w / 2, -h / 2, w, h)
    let url = canvas.toDataURL('image/jpeg', .91)
    if (url.length > 3_450_000) url = canvas.toDataURL('image/jpeg', .76)
    if (url.length > 3_450_000) throw new Error('图中细节过多，请裁剪后再试。')
    return { url, canvas }
  } finally {
    bitmap.close()
  }
}

export function scanCanvas(source: HTMLCanvasElement, threshold: number, gap: number) {
  const scale = Math.min(1, 800 / Math.max(source.width, source.height))
  const { canvas, context } = surface(Math.round(source.width * scale), Math.round(source.height * scale))
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  return detectLinePlan(context.getImageData(0, 0, canvas.width, canvas.height), threshold, gap)
}
