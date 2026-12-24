import type { CropRect, PreparedImage } from './model'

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

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('图片预处理失败'))
    }, 'image/png')
  })
}

function drawCropped(image: HTMLImageElement, crop?: CropRect): HTMLCanvasElement {
  const sx = crop ? Math.max(0, Math.round(crop.x)) : 0
  const sy = crop ? Math.max(0, Math.round(crop.y)) : 0
  const sw = crop ? Math.max(1, Math.round(crop.width)) : image.naturalWidth
  const sh = crop ? Math.max(1, Math.round(crop.height)) : image.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  return canvas
}

function upscaleIfSmall(source: HTMLCanvasElement): HTMLCanvasElement {
  const minWidth = 1200
  if (source.width >= minWidth) return source
  const scale = minWidth / source.width
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(source.width * scale)
  canvas.height = Math.round(source.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

function toGrayscale(data: ImageData): Uint8ClampedArray {
  const gray = new Uint8ClampedArray(data.width * data.height)
  for (let i = 0, p = 0; i < data.data.length; i += 4, p += 1) {
    gray[p] = Math.round(data.data[i] * 0.299 + data.data[i + 1] * 0.587 + data.data[i + 2] * 0.114)
  }
  return gray
}

function stretchContrast(gray: Uint8ClampedArray): void {
  let min = 255
  let max = 0
  for (const value of gray) {
    if (value < min) min = value
    if (value > max) max = value
  }
  const range = Math.max(1, max - min)
  if (range > 220) return
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = Math.round(((gray[i] - min) / range) * 255)
  }
}

function projectionScore(gray: Uint8ClampedArray, width: number, height: number, angle: number): number {
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const bins = new Float64Array(height)
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (gray[y * width + x] > 160) continue
      const yy = Math.round(x * sin + y * cos)
      if (yy >= 0 && yy < height) bins[yy] += 1
    }
  }
  let score = 0
  for (let i = 1; i < bins.length; i += 1) {
    const diff = bins[i] - bins[i - 1]
    score += diff * diff
  }
  return score
}

function estimateSkew(gray: Uint8ClampedArray, width: number, height: number): number {
  let bestAngle = 0
  let bestScore = -1
  for (let angle = -5; angle <= 5; angle += 0.5) {
    const score = projectionScore(gray, width, height, angle)
    if (score > bestScore) {
      bestScore = score
      bestAngle = angle
    }
  }
  return bestAngle
}

function rotateCanvas(source: HTMLCanvasElement, angle: number): HTMLCanvasElement {
  if (Math.abs(angle) < 0.3) return source
  const rad = (angle * Math.PI) / 180
  const sin = Math.abs(Math.sin(rad))
  const cos = Math.abs(Math.cos(rad))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(source.width * cos + source.height * sin)
  canvas.height = Math.round(source.width * sin + source.height * cos)
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate(rad)
  ctx.drawImage(source, -source.width / 2, -source.height / 2)
  return canvas
}

function maybeUpright(source: HTMLCanvasElement): HTMLCanvasElement {
  if (source.width <= source.height * 1.15) return source
  const canvas = document.createElement('canvas')
  canvas.width = source.height
  canvas.height = source.width
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.translate(canvas.width, 0)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(source, 0, 0)
  return canvas
}

export async function fileToObjectUrl(file: Blob): Promise<string> {
  return URL.createObjectURL(file)
}

export async function cropBlob(file: Blob, crop: CropRect): Promise<Blob> {
  const image = await loadImage(file)
  const canvas = drawCropped(image, crop)
  return canvasToBlob(canvas)
}

export async function preprocessImage(file: Blob, crop?: CropRect, allowUpright = false): Promise<PreparedImage> {
  const image = await loadImage(file)
  const originalUrl = await fileToObjectUrl(file)
  let canvas = drawCropped(image, crop)
  if (allowUpright && image.naturalWidth > image.naturalHeight * 1.15) canvas = maybeUpright(canvas)
  canvas = upscaleIfSmall(canvas)

  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法读取像素')
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const gray = toGrayscale(pixels)
  stretchContrast(gray)
  const skew = estimateSkew(gray, canvas.width, canvas.height)
  canvas = rotateCanvas(canvas, -skew)

  const outCtx = canvas.getContext('2d')
  if (!outCtx) throw new Error('无法写回预处理结果')
  const out = outCtx.getImageData(0, 0, canvas.width, canvas.height)
  const processed = toGrayscale(out)
  stretchContrast(processed)
  for (let i = 0, p = 0; i < out.data.length; i += 4, p += 1) {
    out.data[i] = processed[p]
    out.data[i + 1] = processed[p]
    out.data[i + 2] = processed[p]
    out.data[i + 3] = 255
  }
  outCtx.putImageData(out, 0, 0)

  const blob = await canvasToBlob(canvas)
  return {
    blob,
    dataUrl: canvas.toDataURL('image/png'),
    width: canvas.width,
    height: canvas.height,
    originalUrl,
  }
}
