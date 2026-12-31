import type { CropRect } from './model'

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('无法读取图片'))
    }
    image.src = url
  })
}

interface RowStat {
  ink: number
  sat: number
  bright: number
}

function analyzeRows(image: HTMLImageElement): { rows: RowStat[]; width: number; height: number; scale: number } {
  const maxW = 420
  const scale = Math.min(1, maxW / image.naturalWidth)
  const width = Math.max(1, Math.round(image.naturalWidth * scale))
  const height = Math.max(1, Math.round(image.naturalHeight * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法分析图片')
  ctx.drawImage(image, 0, 0, width, height)
  const pixels = ctx.getImageData(0, 0, width, height).data
  const rows: RowStat[] = []
  for (let y = 0; y < height; y += 1) {
    let ink = 0
    let sat = 0
    let bright = 0
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const r = pixels[i]
      const g = pixels[i + 1]
      const b = pixels[i + 2]
      const max = Math.max(r, g, b)
      const min = Math.min(r, g, b)
      const luma = 0.299 * r + 0.587 * g + 0.114 * b
      bright += luma
      sat += max === 0 ? 0 : (max - min) / max
      if (luma < 168) ink += 1
    }
    rows.push({
      ink: ink / width,
      sat: sat / width,
      bright: bright / width,
    })
  }
  return { rows, width, height, scale }
}

function bandMean(rows: RowStat[], from: number, to: number, key: keyof RowStat): number {
  const start = Math.max(0, from)
  const end = Math.min(rows.length, to)
  if (end <= start) return 0
  let sum = 0
  for (let i = start; i < end; i += 1) sum += rows[i][key]
  return sum / (end - start)
}

function looksLikePhone(image: HTMLImageElement, rows: RowStat[]): boolean {
  const aspect = image.naturalHeight / Math.max(1, image.naturalWidth)
  if (aspect < 1.45) return false
  const topBright = bandMean(rows, 0, Math.round(rows.length * 0.06), 'bright')
  const midBright = bandMean(rows, Math.round(rows.length * 0.35), Math.round(rows.length * 0.55), 'bright')
  return topBright > 40 && midBright > 150 && topBright + 20 < midBright
}

function skipColorBand(rows: RowStat[], start: number, limit: number): number {
  let y = start
  while (y < limit && rows[y].sat < 0.18) y += 1
  if (y >= limit) return start
  let end = y
  while (end < limit && (rows[end].sat >= 0.14 || rows[end].ink > 0.08)) end += 1
  return end > y + 4 ? end : start
}

export function detectQuestionRegionFromImage(image: HTMLImageElement): CropRect {
  const { rows, height, scale } = analyzeRows(image)
  const phone = looksLikePhone(image, rows)
  let y0 = 0
  let y1 = height

  if (phone) {
    y0 = Math.round(height * 0.055)
    const navEnd = Math.round(height * 0.12)
    y0 = Math.max(y0, Math.round(height * 0.1))
    y0 = Math.max(y0, skipColorBand(rows, y0, Math.round(height * 0.42)))
    if (y0 < navEnd) y0 = navEnd
    y1 = Math.round(height * 0.9)
    const promoStart = skipColorBand(rows, Math.round(height * 0.72), Math.round(height * 0.92))
    if (promoStart > Math.round(height * 0.72) && promoStart < y1) {
      y1 = Math.min(y1, Math.round(height * 0.78))
    }
    while (y1 > y0 + height * 0.2 && bandMean(rows, y1 - 3, y1, 'ink') < 0.01) y1 -= 1
  } else {
    while (y0 < height - 2 && rows[y0].ink < 0.008) y0 += 1
    while (y1 > y0 + 2 && rows[y1 - 1].ink < 0.008) y1 -= 1
    y0 = Math.max(0, y0 - 4)
    y1 = Math.min(height, y1 + 4)
  }

  const contentTop = rows.findIndex((row, index) => index >= y0 && index < y1 && row.ink > 0.012)
  const contentBottom = [...rows.keys()].reverse().find((index) => index >= y0 && index < y1 && rows[index].ink > 0.012)
  if (contentTop >= 0) y0 = Math.max(y0, contentTop - 3)
  if (contentBottom !== undefined) y1 = Math.min(y1, contentBottom + 4)
  if (y1 - y0 < height * 0.18) {
    y0 = phone ? Math.round(height * 0.16) : 0
    y1 = phone ? Math.round(height * 0.82) : height
  }

  const x = Math.round(image.naturalWidth * (phone ? 0.03 : 0.01))
  const width = Math.round(image.naturalWidth * (phone ? 0.94 : 0.98))
  return {
    x,
    y: Math.round(y0 / scale),
    width,
    height: Math.max(1, Math.round((y1 - y0) / scale)),
  }
}

export async function detectQuestionRegion(file: Blob): Promise<CropRect> {
  const image = await loadImage(file)
  return detectQuestionRegionFromImage(image)
}

export function clampCrop(crop: CropRect, width: number, height: number): CropRect {
  const x = Math.max(0, Math.min(width - 1, crop.x))
  const y = Math.max(0, Math.min(height - 1, crop.y))
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, crop.width)),
    height: Math.max(1, Math.min(height - y, crop.height)),
  }
}
