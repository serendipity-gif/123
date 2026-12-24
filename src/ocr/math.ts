import { PSM, type Worker } from 'tesseract.js'
import type { OcrLine, OcrWord } from './model'
import { refineStemMath } from './stemMath'

interface MathWorkers {
  chi: Worker
  eng: Worker
}

interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

interface Reading {
  text: string
  confidence: number
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('选项区域截图失败'))), 'image/png')
  })
}

async function blobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  const image = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    image.close()
    throw new Error('无法读取题目图像')
  }
  ctx.drawImage(image, 0, 0)
  image.close()
  return canvas
}

function grayAt(data: Uint8ClampedArray, width: number, x: number, y: number): number {
  const i = (y * width + x) * 4
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
}

function cropCanvas(source: HTMLCanvasElement, box: Box): HTMLCanvasElement {
  const x = Math.max(0, Math.floor(box.x0))
  const y = Math.max(0, Math.floor(box.y0))
  const w = Math.max(1, Math.min(source.width - x, Math.ceil(box.x1) - x))
  const h = Math.max(1, Math.min(source.height - y, Math.ceil(box.y1) - y))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(source, x, y, w, h, 0, 0, w, h)
  return canvas
}

function zoomPad(source: HTMLCanvasElement, zoom: number, pad = 28, binary = false): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * zoom) + pad * 2)
  canvas.height = Math.max(1, Math.round(source.height * zoom) + pad * 2)
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, pad, pad, source.width * zoom, source.height * zoom)
  if (binary) {
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const dark = 0.299 * pixels.data[i] + 0.587 * pixels.data[i + 1] + 0.114 * pixels.data[i + 2] < 180
      const value = dark ? 0 : 255
      pixels.data[i] = value
      pixels.data[i + 1] = value
      pixels.data[i + 2] = value
    }
    ctx.putImageData(pixels, 0, 0)
  }
  return canvas
}

function inkBox(canvas: HTMLCanvasElement, thresh = 170): Box | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let x0 = width
  let y0 = height
  let x1 = 0
  let y1 = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grayAt(data, width, x, y) >= thresh) continue
      if (x < x0) x0 = x
      if (y < y0) y0 = y
      if (x > x1) x1 = x
      if (y > y1) y1 = y
    }
  }
  if (x1 < x0 || y1 < y0) return null
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

function longestDarkRun(data: Uint8ClampedArray, width: number, y: number, x0: number, x1: number): { start: number; end: number; length: number } {
  let best = { start: x0, end: x0, length: 0 }
  let runStart = -1
  for (let x = x0; x <= x1; x += 1) {
    const dark = x < x1 && grayAt(data, width, x, y) < 160
    if (dark && runStart < 0) runStart = x
    if (!dark && runStart >= 0) {
      const length = x - runStart
      if (length > best.length) best = { start: runStart, end: x - 1, length }
      runStart = -1
    }
  }
  return best
}

function findStackedSplit(canvas: HTMLCanvasElement): { y: number; x0: number; x1: number } | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const rows: number[] = []
  for (let y = 0; y < height; y += 1) {
    let dark = 0
    for (let x = Math.round(width * 0.18); x < Math.round(width * 0.9); x += 1) {
      if (grayAt(data, width, x, y) < 160) dark += 1
    }
    rows.push(dark)
  }
  let bestY = -1
  let bestScore = 0
  for (let y = Math.round(height * 0.28); y < Math.round(height * 0.72); y += 1) {
    const above = rows.slice(Math.max(0, y - 16), y).reduce((sum, value) => sum + value, 0)
    const below = rows.slice(y + 1, Math.min(height, y + 17)).reduce((sum, value) => sum + value, 0)
    if (above < 8 || below < 8) continue
    const score = above + below - rows[y] * 4
    if (score > bestScore) {
      bestScore = score
      bestY = y
    }
  }
  if (bestY < 0) return null
  const ink = inkBox(canvas)
  if (!ink) return null
  return { y: bestY, x0: Math.max(ink.x0, width * 0.22), x1: Math.min(ink.x1, width * 0.86) }
}

function findFractionBar(canvas: HTMLCanvasElement, region?: Box): { y: number; x0: number; x1: number } | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const left = Math.max(0, Math.floor(region?.x0 ?? 0))
  const right = Math.min(width, Math.ceil(region?.x1 ?? width))
  const top = Math.max(1, Math.floor(region?.y0 ?? 1))
  const bottom = Math.min(height - 2, Math.ceil(region?.y1 ?? height - 2))
  let best: { y: number; x0: number; x1: number; score: number } | null = null
  for (let y = top; y <= bottom; y += 1) {
    const run = longestDarkRun(data, width, y, left, right)
    if (run.length < 12 || run.length > Math.max(18, (right - left) * 0.42)) continue
    let above = 0
    let below = 0
    const look = Math.max(16, Math.round(run.length * 1.1))
    for (let yy = Math.max(0, y - look); yy < y - 1; yy += 1) {
      for (let x = run.start; x <= run.end; x += 1) {
        if (grayAt(data, width, x, yy) < 160) above += 1
      }
    }
    for (let yy = y + 2; yy <= Math.min(height - 1, y + look); yy += 1) {
      for (let x = run.start; x <= run.end; x += 1) {
        if (grayAt(data, width, x, yy) < 160) below += 1
      }
    }
    if (above < 4 || below < 4) continue
    const score = run.length * 3 + Math.min(above, 20) + Math.min(below, 20)
    if (!best || score > best.score) best = { y, x0: run.start, x1: run.end, score }
  }
  return best
}

function normalizeRecognizedMath(text: string): string {
  return text
    .replace(/\\\//g, '√')
    .replace(/\\sqrt\s*/gi, '√')
    .replace(/\\(?=\d)/g, '√')
    .replace(/[—–]/g, '-')
}

function cleanReading(text: string): string {
  return normalizeRecognizedMath(text)
    .replace(/\s+/g, ' ')
    .replace(/[|]/g, '')
    .replace(/^[.\s]+/, '')
    .replace(/^(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）:：]?\s*/, '')
    .trim()
}

function mathScore(text: string, confidence: number): number {
  const compact = text.replace(/\s+/g, '')
  if (!compact) return -1
  if (/^[=+\-−_~.|“”"'’<>]+$/.test(compact)) return -1
  let score = confidence
  if (/\d/.test(compact)) score += 20
  if (/i/.test(compact)) score += 16
  if (/√/.test(compact)) score += 22
  if (/[vV]/.test(compact)) score += 8
  if (/\+/.test(compact)) score += 10
  if (/^\{.+\}$/.test(compact)) score += 16
  if (/^\d+\.\d+$/.test(compact)) score += 10
  if (/^[+\-−]?\d/.test(compact)) score += 6
  if (/[\u4e00-\u9fff]/.test(compact) && !/[{}]/.test(compact)) score -= 20
  if (compact.length > 18) score -= 12
  if (/[A-Za-z]{3,}/.test(compact) && !/sin|cos|tan/i.test(compact)) score -= 10
  return score
}

interface GlyphBox extends Box {
  n: number
}

function connectedGlyphs(canvas: HTMLCanvasElement, thresh = 160): GlyphBox[] {
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const seen = new Uint8Array(width * height)
  const glyphs: GlyphBox[] = []
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = y * width + x
      if (seen[start] || grayAt(data, width, x, y) >= thresh) continue
      const stack = [start]
      seen[start] = 1
      let x0 = x
      let y0 = y
      let x1 = x
      let y1 = y
      let n = 0
      while (stack.length) {
        const index = stack.pop() as number
        const cx = index % width
        const cy = Math.floor(index / width)
        n += 1
        if (cx < x0) x0 = cx
        if (cy < y0) y0 = cy
        if (cx > x1) x1 = cx
        if (cy > y1) y1 = cy
        const neighbors = [index - 1, index + 1, index - width, index + width]
        for (const next of neighbors) {
          if (next < 0 || next >= seen.length || seen[next]) continue
          const nx = next % width
          const ny = Math.floor(next / width)
          if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue
          if (grayAt(data, width, nx, ny) >= thresh) continue
          seen[next] = 1
          stack.push(next)
        }
      }
      if (n >= 8) glyphs.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, n })
    }
  }
  return glyphs
}

function mergeDottedGlyphs(glyphs: GlyphBox[]): GlyphBox[] {
  const ordered = [...glyphs].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)
  const used = ordered.map(() => false)
  const merged: GlyphBox[] = []
  for (let i = 0; i < ordered.length; i += 1) {
    if (used[i]) continue
    let box = { ...ordered[i] }
    for (let j = 0; j < ordered.length; j += 1) {
      if (i === j || used[j]) continue
      const other = ordered[j]
      const smaller = box.n <= other.n ? box : other
      const larger = box.n <= other.n ? other : box
      if (smaller.n > larger.n * 0.4) continue
      const gap = larger.y0 - smaller.y1
      if (gap < -2 || gap > Math.max(10, (larger.y1 - larger.y0) * 0.7)) continue
      const smallMid = (smaller.x0 + smaller.x1) / 2
      const largeMid = (larger.x0 + larger.x1) / 2
      if (Math.abs(smallMid - largeMid) > Math.max(12, larger.x1 - larger.x0)) continue
      box = {
        x0: Math.min(box.x0, other.x0),
        y0: Math.min(box.y0, other.y0),
        x1: Math.max(box.x1, other.x1),
        y1: Math.max(box.y1, other.y1),
        n: box.n + other.n,
      }
      used[j] = true
    }
    used[i] = true
    merged.push(box)
  }
  return merged.sort((a, b) => a.x0 - b.x0)
}

function mergeBrokenGlyphs(glyphs: GlyphBox[]): GlyphBox[] {
  const ordered = [...glyphs].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)
  const used = ordered.map(() => false)
  const merged: GlyphBox[] = []
  for (let i = 0; i < ordered.length; i += 1) {
    if (used[i]) continue
    let box = { ...ordered[i] }
    for (let j = 0; j < ordered.length; j += 1) {
      if (i === j || used[j]) continue
      const other = ordered[j]
      const smaller = box.n <= other.n ? box : other
      const larger = box.n <= other.n ? other : box
      if (smaller.n > larger.n * 0.28) continue
      const overlap = Math.min(box.x1, other.x1) - Math.max(box.x0, other.x0)
      const smallerW = Math.max(1, smaller.x1 - smaller.x0)
      if (overlap < smallerW * 0.45) continue
      const smallerMid = (smaller.y0 + smaller.y1) / 2
      const largerMid = (larger.y0 + larger.y1) / 2
      if (Math.abs(smallerMid - largerMid) < 4) continue
      const gap = smallerMid > largerMid ? smaller.y0 - larger.y1 : larger.y0 - smaller.y1
      if (gap < -Math.max(12, (larger.y1 - larger.y0) * 0.25) || gap > Math.max(10, (larger.y1 - larger.y0) * 0.18)) continue
      box = {
        x0: Math.min(box.x0, other.x0),
        y0: Math.min(box.y0, other.y0),
        x1: Math.max(box.x1, other.x1),
        y1: Math.max(box.y1, other.y1),
        n: box.n + other.n,
      }
      used[j] = true
    }
    used[i] = true
    merged.push(box)
  }
  return merged.sort((a, b) => a.x0 - b.x0)
}

function findRadicalVinculum(canvas: HTMLCanvasElement): { y: number; x0: number; x1: number } | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const ink = inkBox(canvas)
  if (!ink) return null
  const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const top = ink.y0
  const bottom = Math.min(ink.y1 - 4, ink.y0 + Math.round((ink.y1 - ink.y0) * 0.45))
  let best: { y: number; x0: number; x1: number; length: number } | null = null
  for (let y = top; y <= bottom; y += 1) {
    const run = longestDarkRun(data, width, y, ink.x0, ink.x1)
    if (run.length < 10 || run.length > Math.max(18, (ink.x1 - ink.x0) * 0.85)) continue
    let below = 0
    for (let yy = y + 2; yy <= Math.min(canvas.height - 1, y + Math.round(run.length * 0.9)); yy += 1) {
      for (let x = run.start; x <= run.end; x += 1) {
        if (grayAt(data, width, x, yy) < 160) below += 1
      }
    }
    if (below < 8) continue
    let checkInk = 0
    for (let x = Math.max(ink.x0, run.start - 16); x < run.start; x += 1) {
      for (let yy = y + 1; yy <= Math.min(canvas.height - 1, y + 14); yy += 1) {
        if (grayAt(data, width, x, yy) < 160) checkInk += 1
      }
    }
    if (checkInk < 8) continue
    if (!best || run.length > best.length) best = { y, x0: run.start, x1: run.end, length: run.length }
  }
  return best
}

function recognizedGlyph(text: string): string {
  const compact = normalizeRecognizedMath(text).replace(/\s+/g, '')
  if (!compact) return ''
  if (/^[+\-−_]$/.test(compact) || compact === '—' || compact === '–' || compact === '十' || compact === '＋') {
    return compact === '_' ? '-' : compact.replace('−', '-').replace(/[十＋]/g, '+')
  }
  if (/^[0-9]$/.test(compact)) return compact
  if (/^[iIl|]$/.test(compact)) return compact === 'i' ? 'i' : compact
  if (/^[.]$/.test(compact)) return '.'
  if (compact === '+') return '+'
  if (/^√$/.test(compact)) return '√'
  if (/^[0-9iI+\-−.]+$/.test(compact) && compact.length <= 4) return compact.replace(/−/g, '-')
  return ''
}

function glyphHasDot(raw: GlyphBox[], box: GlyphBox): boolean {
  const parts = raw.filter(
    (glyph) => glyph.x0 >= box.x0 - 1 && glyph.x1 <= box.x1 + 1 && glyph.y0 >= box.y0 - 1 && glyph.y1 <= box.y1 + 1,
  )
  if (parts.length < 2) return false
  const ordered = [...parts].sort((a, b) => a.y0 - b.y0 || a.n - b.n)
  const top = ordered[0]
  const body = ordered.slice(1).reduce(
    (acc, glyph) => ({
      x0: Math.min(acc.x0, glyph.x0),
      y0: Math.min(acc.y0, glyph.y0),
      x1: Math.max(acc.x1, glyph.x1),
      y1: Math.max(acc.y1, glyph.y1),
      n: acc.n + glyph.n,
    }),
    { ...ordered[1] },
  )
  return top.n <= body.n * 0.45 && top.y1 <= body.y0 + 6 && top.y1 - top.y0 <= Math.max(10, (body.y1 - body.y0) * 0.45)
}

function hasLeadingMinus(
  canvas: HTMLCanvasElement,
  bar: { y: number; x0: number; x1: number },
  contentLeft: number,
): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const y0 = Math.max(0, bar.y - 8)
  const y1 = Math.min(height - 1, bar.y + 8)
  const xStart = Math.max(contentLeft, bar.x0 - 40)
  let gap = 0
  let stroke = 0
  let seenGap = false
  for (let x = bar.x0 - 2; x >= xStart; x -= 1) {
    let dark = 0
    let top = height
    let bottom = 0
    for (let y = y0; y <= y1; y += 1) {
      if (grayAt(data, width, x, y) < 160) {
        dark += 1
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
    const shortStroke = dark >= 1 && dark <= 5 && bottom - top <= 5
    if (!seenGap) {
      if (dark === 0 || shortStroke) {
        if (dark === 0) gap += 1
        if (gap >= 1 && shortStroke) {
          seenGap = true
          stroke = 1
        }
      } else if (dark >= 6) {
        return false
      }
      continue
    }
    if (shortStroke) {
      stroke += 1
      continue
    }
    if (dark === 0) return stroke >= 4 && stroke <= 22
    if (dark >= 6) return stroke >= 4 && stroke <= 22
  }
  return stroke >= 4 && stroke <= 22
}

function trimTallEdgeGlyphs(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const glyphs = connectedGlyphs(canvas).filter((glyph) => glyph.n >= 24 && glyph.y1 - glyph.y0 >= 6)
  if (glyphs.length < 2) return canvas
  const heights = glyphs.map((glyph) => glyph.y1 - glyph.y0).sort((a, b) => a - b)
  const typical = heights[Math.floor((heights.length - 1) / 2)] || 1
  const kept = glyphs.filter((glyph) => glyph.y1 - glyph.y0 <= typical * 1.45)
  if (kept.length < 1 || kept.length === glyphs.length) return canvas
  const x0 = Math.min(...kept.map((glyph) => glyph.x0))
  const x1 = Math.max(...kept.map((glyph) => glyph.x1))
  const y0 = Math.min(...kept.map((glyph) => glyph.y0))
  const y1 = Math.max(...kept.map((glyph) => glyph.y1))
  return cropCanvas(canvas, {
    x0: Math.max(0, x0 - 3),
    y0: Math.max(0, y0 - 3),
    x1: Math.min(canvas.width, x1 + 3),
    y1: Math.min(canvas.height, y1 + 3),
  })
}

function stripWrapParens(text: string): string {
  return text.replace(/^[（(]+/, '').replace(/[）)]+$/, '').trim()
}

function skipOptionLetter(column: HTMLCanvasElement): number {
  const ctx = column.getContext('2d')
  if (!ctx) return 0
  const { data, width, height } = ctx.getImageData(0, 0, column.width, column.height)
  const inkAt = (x: number) => {
    let dark = 0
    for (let y = 0; y < height; y += 1) {
      if (grayAt(data, width, x, y) < 160) dark += 1
    }
    return dark
  }
  let x = 0
  while (x < width && inkAt(x) === 0) x += 1
  let seen = false
  let gap = 0
  const limit = Math.round(width * 0.42)
  for (; x < limit; x += 1) {
    if (inkAt(x) > 0) {
      seen = true
      gap = 0
    } else if (seen) {
      gap += 1
      if (gap >= 6) return x - gap + 1
    }
  }
  return 0
}

async function recognizeCanvas(
  worker: Worker,
  canvas: HTMLCanvasElement,
  psm: PSM,
): Promise<Reading> {
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: psm,
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: '',
      user_defined_dpi: '300',
    })
    const result = await worker.recognize(await canvasToPng(canvas), {}, { text: true, blocks: true })
    return {
      text: cleanReading(result.data.text || ''),
      confidence: result.data.confidence ?? 0,
    }
  } finally {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: '',
      user_defined_dpi: '70',
    })
  }
}

async function readGlyphSequence(workers: MathWorkers, source: HTMLCanvasElement): Promise<Reading> {
  const zoomed = zoomPad(source, 8, 32)
  const rawGlyphs = connectedGlyphs(zoomed)
  const glyphs = mergeBrokenGlyphs(mergeDottedGlyphs(rawGlyphs)).filter((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    if (w > zoomed.width * 0.72 && h < Math.max(10, zoomed.height * 0.12)) return false
    return true
  })
  if (glyphs.length < 1 || glyphs.length > 8) return { text: '', confidence: 0 }
  const parts: string[] = []
  let confidence = 0
  let kept = 0
  const heights = [...glyphs].map((glyph) => glyph.y1 - glyph.y0).sort((a, b) => a - b)
  const masses = [...glyphs].map((glyph) => glyph.n).sort((a, b) => a - b)
  const medianH = heights[Math.floor(heights.length / 2)] || 1
  const medianN = masses[Math.floor(masses.length / 2)] || 1
  for (const glyph of glyphs) {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    const minusLike = w >= h * 1.7 && w >= medianH * 0.28 && h <= medianH * 0.4 && glyph.n >= Math.max(180, medianN * 0.1)
    const borderSpeck =
      glyph.n < Math.max(220, medianN * 0.16) &&
      (glyph.x0 <= 36 || glyph.y0 <= 36 || glyph.x1 >= zoomed.width - 36 || glyph.y1 >= zoomed.height - 36)
    if (borderSpeck && !minusLike) continue
    if (!minusLike && (h < medianH * 0.45 || glyph.n < Math.max(120, medianN * 0.18))) continue
    const crop = cropCanvas(zoomed, {
      x0: Math.max(0, glyph.x0 - 28),
      y0: Math.max(0, glyph.y0 - 28),
      x1: Math.min(zoomed.width, glyph.x1 + 28),
      y1: Math.min(zoomed.height, glyph.y1 + 28),
    })
    const word = await recognizeCanvas(workers.eng, crop, PSM.SINGLE_WORD)
    const line = await recognizeCanvas(workers.eng, crop, PSM.SINGLE_LINE)
    const char = await recognizeCanvas(workers.eng, crop, PSM.SINGLE_CHAR)
    const chi = await recognizeCanvas(workers.chi, crop, PSM.SINGLE_CHAR)
    const binary = await recognizeCanvas(workers.eng, zoomPad(crop, 1, 12, true), PSM.SINGLE_CHAR)
    const candidates = [word, line, char, chi, binary]
      .map((reading) => ({ text: recognizedGlyph(reading.text), confidence: reading.confidence }))
      .filter((reading) => reading.text)
    const narrow = w / Math.max(1, h) < 0.62
    const recognizedI = candidates.find((reading) => reading.text === 'i' && reading.confidence >= 30)
    candidates.sort((a, b) => {
      const score = (item: { text: string; confidence: number }) =>
        item.confidence + (item.text === 'i' && narrow ? 20 : 0) + (item.text === '+' ? 12 : 0) + (/^\d$/.test(item.text) ? 8 : 0)
      return score(b) - score(a)
    })
    let chosen = (narrow ? recognizedI : undefined) ?? candidates[0]
    const dotted = glyphHasDot(rawGlyphs, glyph)
    if (dotted && (!chosen || /^[1lI|i]$/.test(chosen.text))) {
      chosen = { text: 'i', confidence: Math.max(chosen?.confidence ?? 0, 70) }
    }
    if (chosen && chosen.confidence < 12 && chosen.text !== '+' && !minusLike) continue
    if (!chosen) {
      const small =
        glyph.y1 - glyph.y0 < medianH * 0.55 ||
        glyph.n < 400 ||
        glyph.x0 <= 4 ||
        glyph.y0 <= 4 ||
        glyph.x1 >= zoomed.width - 4 ||
        glyph.y1 >= zoomed.height - 4
      if (small) continue
      return { text: '', confidence: 0 }
    }
    parts.push(chosen.text === '_' ? '-' : chosen.text)
    confidence += chosen.confidence
    kept += 1
  }
  if (!kept) return { text: '', confidence: 0 }
  return { text: parts.join(''), confidence: confidence / kept }
}

async function readRadicalFragment(workers: MathWorkers, source: HTMLCanvasElement): Promise<Reading> {
  const vinculum = findRadicalVinculum(source)
  if (!vinculum) return { text: '', confidence: 0 }
  const ink = inkBox(source)
  if (!ink) return { text: '', confidence: 0 }
  const radicandCanvas = cropCanvas(source, {
    x0: Math.max(0, vinculum.x0 - 2),
    y0: Math.min(source.height - 1, vinculum.y + 2),
    x1: Math.min(source.width, vinculum.x1 + 4),
    y1: Math.min(source.height, ink.y1 + 2),
  })
  const radicand = await readMathFragment(workers, radicandCanvas, false)
  const radicandText = radicand.text.replace(/[^\d]/g, '')
  if (!radicandText) return { text: '', confidence: 0 }
  let coeff = ''
  let coeffConfidence = 80
  const ctx = source.getContext('2d')
  let checkX0 = vinculum.x0
  if (ctx) {
    const pixels = ctx.getImageData(0, 0, source.width, source.height)
    let seenCheck = false
    for (let x = vinculum.x0 - 1; x >= ink.x0; x -= 1) {
      let dark = 0
      for (let y = vinculum.y; y < ink.y1; y += 1) {
        if (grayAt(pixels.data, source.width, x, y) < 160) dark += 1
      }
      if (dark > 0) {
        seenCheck = true
        checkX0 = x
      } else if (seenCheck) {
        break
      }
    }
  }
  if (checkX0 - ink.x0 > 6) {
    const coeffCanvas = cropCanvas(source, {
      x0: ink.x0,
      y0: ink.y0,
      x1: Math.max(ink.x0 + 1, checkX0 - 1),
      y1: ink.y1,
    })
    const coeffReading = await readMathFragment(workers, coeffCanvas, false)
    const digits = coeffReading.text.replace(/[^\d]/g, '')
    if (digits && digits.length <= 2) {
      coeff = digits
      coeffConfidence = coeffReading.confidence
    }
  }
  return {
    text: `${coeff}√${radicandText}`,
    confidence: Math.min(radicand.confidence || 70, coeffConfidence),
  }
}

async function readMathFragment(workers: MathWorkers, source: HTMLCanvasElement, allowRadical = true): Promise<Reading> {
  const ink = inkBox(source)
  const tight = ink
    ? cropCanvas(source, {
        x0: Math.max(0, ink.x0 - 3),
        y0: Math.max(0, ink.y0 - 3),
        x1: Math.min(source.width, ink.x1 + 3),
        y1: Math.min(source.height, ink.y1 + 3),
      })
    : source
  const readings: Reading[] = []
  if (allowRadical) {
    const radical = await readRadicalFragment(workers, tight)
    if (radical.text) readings.push(radical)
  }
  const glyphs = await readGlyphSequence(workers, tight)
  if (glyphs.text) readings.push(glyphs)
  readings.push(await recognizeCanvas(workers.eng, tight, PSM.SINGLE_LINE))
  readings.push(await recognizeCanvas(workers.eng, zoomPad(tight, 2, 20), PSM.SINGLE_LINE))
  readings.push(await recognizeCanvas(workers.eng, zoomPad(tight, 4), PSM.SINGLE_BLOCK))
  readings.push(await recognizeCanvas(workers.eng, zoomPad(tight, 5), PSM.SINGLE_LINE))
  readings.push(await recognizeCanvas(workers.chi, zoomPad(tight, 6), PSM.SPARSE_TEXT))
  readings.push(await recognizeCanvas(workers.chi, zoomPad(tight, 8), PSM.SPARSE_TEXT))
  readings.push(await recognizeCanvas(workers.eng, zoomPad(tight, 6), PSM.SPARSE_TEXT))
  readings.push(await recognizeCanvas(workers.chi, zoomPad(tight, 8, 40, true), PSM.SINGLE_WORD))
  let best: Reading = { text: '', confidence: 0 }
  let bestScore = -1
  for (const reading of readings) {
    const text = normalizeRecognizedMath(reading.text)
    const score = mathScore(text, reading.confidence)
    if (score > bestScore) {
      best = { text, confidence: reading.confidence }
      bestScore = score
    }
  }
  return best
}

async function readPlainOption(workers: MathWorkers, column: HTMLCanvasElement): Promise<Reading> {
  const zoomed = zoomPad(column, column.width < 280 ? 3 : 2, 20)
  const readings = [
    await recognizeCanvas(workers.chi, zoomed, PSM.SINGLE_BLOCK),
    await recognizeCanvas(workers.eng, zoomed, PSM.SINGLE_BLOCK),
    await recognizeCanvas(workers.chi, zoomed, PSM.SINGLE_LINE),
    await recognizeCanvas(workers.chi, zoomPad(column, 4, 24), PSM.SPARSE_TEXT),
    await recognizeCanvas(workers.eng, zoomPad(column, 4, 24), PSM.SPARSE_TEXT),
    await recognizeCanvas(workers.eng, zoomPad(column, 6, 28), PSM.SPARSE_TEXT),
    await recognizeCanvas(workers.chi, zoomPad(column, 6, 28), PSM.SINGLE_BLOCK),
    await recognizeCanvas(workers.eng, zoomPad(cropCanvas(column, { x0: column.width * 0.16, y0: 0, x1: column.width, y1: column.height }), 6, 28), PSM.SPARSE_TEXT),
    await recognizeCanvas(workers.eng, zoomPad(cropCanvas(column, { x0: column.width * 0.18, y0: column.height * 0.1, x1: column.width * 0.82, y1: column.height * 0.9 }), 8, 36), PSM.SPARSE_TEXT),
  ]
  const radical = await readRadicalFragment(workers, column)
  if (radical.text) readings.push(radical)
  let best: Reading = { text: '', confidence: 0 }
  let bestScore = -1
  for (const reading of readings) {
    const text = normalizeRecognizedMath(reading.text).replace(/\s+/g, ' ').trim()
    let score = reading.confidence
    if (/\{.+\}/.test(text)) score += 24
    if (/\d/.test(text)) score += 8
    if (/√/.test(text)) score += 36
    if (/[√vV]/.test(text)) score += 20
    if (/\d*√\d+/.test(text.replace(/\s+/g, ''))) score += 24
    if (/\d*[√vV]\d+/.test(text.replace(/\s+/g, ''))) score += 12
    if (/[\[\]|]/.test(text)) score -= 16
    if (readings.some((item) => /[√vV]/.test(item.text) && item.text.replace(/\D/g, '') === text.replace(/\D/g, '') && !/[√vV]/.test(text))) score -= 40
    if (/[\u4e00-\u9fff]{4,}/.test(text)) score += 10
    if (/^(?:[A-D][.、．])/.test(text)) score -= 8
    if (score > bestScore && text) {
      best = { text, confidence: reading.confidence }
      bestScore = score
    }
  }
  return best
}

function optionLetterWord(text: string): boolean {
  return /^(?:[A-Da-d]|[Pp]|Cc)(?:\s*[.、．,，)）])?$/.test(text.trim())
}

function letterKey(text: string): string | null {
  const cleaned = text.trim()
  if (/^(?:A|a)(?:\s*[.、．,，)）])?$/.test(cleaned)) return 'A'
  if (/^(?:B|b)(?:\s*[.、．,，)）])?$/.test(cleaned) || /^8\s*[.、．,，)）]$/.test(cleaned)) return 'B'
  if (/^(?:C|c|Cc)(?:\s*[.、．,，)）])?$/.test(cleaned)) return 'C'
  if (/^(?:D|d)(?:\s*[.、．,，)）])?$/.test(cleaned) || /^[Pp]\s*[.、．,，)）]$/.test(cleaned)) return 'D'
  return null
}

function uniqueLetters(words: OcrWord[], width: number): OcrWord[] {
  const found = new Map<string, OcrWord>()
  for (const word of [...words].sort((a, b) => a.bbox.x0 - b.bbox.x0)) {
    const key = letterKey(word.text)
    if (!key || found.has(key)) continue
    found.set(key, word)
  }
  const ordered = ['A', 'B', 'C', 'D'].map((key) => found.get(key)).filter((word): word is OcrWord => Boolean(word))
  if (ordered.length >= 2) {
    const xs = ordered.map((word) => word.bbox.x0)
    const gaps = xs.slice(1).map((x, index) => x - xs[index])
    const gap = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] || width * 0.22
    for (const key of ['A', 'B', 'C', 'D'] as const) {
      if (found.has(key)) continue
      const index = key.charCodeAt(0) - 65
      const neighbor = found.get(String.fromCharCode(65 + index - 1)) || found.get(String.fromCharCode(65 + index + 1))
      if (!neighbor) continue
      const x0 = neighbor.bbox.x0 + (found.has(String.fromCharCode(65 + index - 1)) ? gap : -gap)
      if (x0 < 0 || x0 > width * 0.96) continue
      found.set(key, {
        text: `${key}.`,
        confidence: 40,
        bbox: { x0, y0: neighbor.bbox.y0, x1: x0 + 16, y1: neighbor.bbox.y1 },
      })
    }
  }
  const marks = [...found.values()].sort((a, b) => a.bbox.x0 - b.bbox.x0)
  const clustered: OcrWord[] = []
  for (const word of marks) {
    if (!clustered.some((item) => Math.abs(item.bbox.x0 - word.bbox.x0) < width * 0.08)) clustered.push(word)
  }
  if (clustered.length >= 2) {
    const gaps = clustered.slice(1).map((word, index) => word.bbox.x0 - clustered[index].bbox.x0)
    let gap = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] || width * 0.2
    if (gap > width * 0.32) gap /= 2
    const start = clustered[0].bbox.x0
    const index0 = Math.max(0, Math.round(start / Math.max(gap, 1)) - 0)
    const origin = start - Math.min(index0, 3) * gap
    const placed: OcrWord[] = []
    for (let i = 0; i < 4; i += 1) {
      const x0 = origin + i * gap
      const hit = clustered.find((word) => Math.abs(word.bbox.x0 - x0) < gap * 0.35)
      placed.push(
        hit ?? {
          text: `${String.fromCharCode(65 + i)}.`,
          confidence: 40,
          bbox: { x0, y0: clustered[0].bbox.y0, x1: x0 + 16, y1: clustered[0].bbox.y1 },
        },
      )
    }
    return placed
  }
  return ['A', 'B', 'C', 'D'].map((key) => found.get(key)).filter((word): word is OcrWord => Boolean(word))
}

function looksLikePrintedMath(lines: OcrLine[], words: OcrWord[], canvas: HTMLCanvasElement): boolean {
  const optionText = lines
    .map((line) => line.text)
    .join(' ')
  const shortMath = (optionText.match(/(?:^|\s)[A-D]\s*[.、．]\s*[+\-−{\d√vV]/g) || []).length
  if (shortMath >= 3) return true
  if ((optionText.match(/\/\s*\d/g) || []).length >= 2) return true
  if (words.filter((word) => /^\{/.test(word.text) || /\}$/.test(word.text)).length >= 2) return true
  if (
    lines.some((line) => {
      const tokens = line.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
      return tokens.length >= 3 && tokens.length <= 6 && tokens.every((token) => /^[+\-−]?[\dA-Za-z]{1,4}$/.test(token))
    })
  ) {
    return true
  }
  const lowerDigits = words.filter((word) => /^[0-9]{1,2}$/.test(word.text.trim()) && word.bbox.y0 > canvas.height * 0.42)
  if (lowerDigits.length >= 3) {
    const ys = lowerDigits.map((word) => (word.bbox.y0 + word.bbox.y1) / 2).sort((a, b) => a - b)
    if (ys[ys.length - 1] - ys[0] < canvas.height * 0.12) return true
  }
  const bandTop = Math.round(canvas.height * 0.45)
  const band = cropCanvas(canvas, { x0: 0, y0: bandTop, x1: canvas.width, y1: canvas.height })
  let bars = 0
  const colW = Math.round(band.width / 4)
  for (let i = 0; i < 4; i += 1) {
    const col = cropCanvas(band, { x0: i * colW, y0: 0, x1: i === 3 ? band.width : (i + 1) * colW, y1: band.height })
    if (findFractionBar(col)) bars += 1
  }
  return bars >= 3
}

function optionBand(lines: OcrLine[], words: OcrWord[], height: number, stacked = false): { top: number; bottom: number } {
  const letters = words.filter((word) => optionLetterWord(word.text) && word.bbox.y0 > height * 0.28)
  if (letters.length >= 2) {
    const letterTop = Math.min(...letters.map((word) => word.bbox.y0))
    const letterBottom = Math.max(...letters.map((word) => word.bbox.y1))
    return {
      top: Math.max(0, letterTop - height * (stacked ? 0.24 : 0.08)),
      bottom: Math.min(height, letterBottom + height * (stacked ? 0.2 : 0.16)),
    }
  }
  const optionLines = lines.filter((line) => /(?:^|\s)(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]/.test(line.text))
  if (optionLines.length) {
    return {
      top: Math.max(0, Math.min(...optionLines.map((line) => line.bbox.y0)) - height * 0.06),
      bottom: Math.min(height, Math.max(...optionLines.map((line) => line.bbox.y1)) + height * 0.18),
    }
  }
  return { top: height * 0.48, bottom: height }
}

async function recognizeFractionColumn(
  workers: MathWorkers,
  column: HTMLCanvasElement,
  bar: { y: number; x0: number; x1: number },
): Promise<Reading> {
  const padX = Math.max(10, Math.round((bar.x1 - bar.x0) * 0.45))
  const contentLeft = skipOptionLetter(column)
  let leftPad = Math.min(Math.max(padX, 22), Math.max(padX, bar.x0 - contentLeft - 2))
  const ctx = column.getContext('2d')
  if (ctx) {
    const pixels = ctx.getImageData(0, 0, column.width, column.height)
    let minusStart = -1
    let gap = 0
    for (let x = bar.x0 - 3; x >= Math.max(contentLeft, bar.x0 - 28); x -= 1) {
      let dark = 0
      let top = column.height
      let bottom = 0
      for (let y = Math.max(0, bar.y - 10); y <= Math.min(column.height - 1, bar.y + 2); y += 1) {
        if (grayAt(pixels.data, column.width, x, y) < 160) {
          dark += 1
          if (y < top) top = y
          if (y > bottom) bottom = y
        }
      }
      if (dark >= 2 && bottom - top <= 8) {
        minusStart = x
        gap = 0
      } else if (minusStart >= 0) {
        gap += 1
        if (gap >= 2) break
      }
    }
    if (minusStart >= 0) leftPad = Math.max(leftPad, bar.x0 - minusStart + 4)
  }
  const cropLeft = Math.max(contentLeft, Math.max(0, bar.x0 - leftPad))
  const numCanvas = cropCanvas(column, {
    x0: cropLeft,
    y0: 0,
    x1: Math.min(column.width, bar.x1 + padX),
    y1: Math.max(1, bar.y - 1),
  })
  const denCanvas = cropCanvas(column, {
    x0: Math.max(contentLeft, bar.x0 - Math.round(padX * 0.7)),
    y0: Math.min(column.height - 1, bar.y + 2),
    x1: Math.min(column.width, bar.x1 + Math.round(padX * 0.7)),
    y1: column.height,
  })
  let numerator = await readMathFragment(workers, numCanvas)
  const denominator = await readMathFragment(workers, denCanvas)
  if (numerator.confidence < 70 || /^[4lI|]$/.test(numerator.text)) {
    const retry = await recognizeCanvas(workers.chi, zoomPad(numCanvas, 8, 40, true), PSM.SINGLE_WORD)
    if (/^\d$/.test(retry.text)) numerator = retry
  }
  if (!numerator.text && !denominator.text) return { text: '', confidence: 0 }
  const numeratorText = numerator.text.replace(/^_+/, '')
  const minusFromOcr = /^[\-−_]/.test(numerator.text)
  const minusFromInk = hasLeadingMinus(column, bar, contentLeft)
  const signedNumerator = /^[\-−]/.test(numerator.text) ? numerator.text : numeratorText
  const body = `${(minusFromOcr || minusFromInk) && !/^[\-−]/.test(signedNumerator) ? '-' : ''}${signedNumerator}${denominator.text ? `/${denominator.text}` : ''}`
  return {
    text: body.replace(/\s+/g, ''),
    confidence: (numerator.confidence + denominator.confidence) / 2,
  }
}

export async function refinePrintedMath(
  workers: MathWorkers,
  crop: Blob,
  lines: OcrLine[],
  words: OcrWord[],
  width: number,
  height: number,
): Promise<{ lines: OcrLine[]; used: boolean }> {
  const canvas = await blobToCanvas(crop)
  const scaleX = canvas.width / Math.max(1, width)
  const scaleY = canvas.height / Math.max(1, height)
  await workers.chi.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    preserve_interword_spaces: '1',
    tessedit_char_whitelist: '',
    user_defined_dpi: '70',
  })
  await workers.eng.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    preserve_interword_spaces: '1',
    tessedit_char_whitelist: '',
    user_defined_dpi: '70',
  })
  const mathLike = looksLikePrintedMath(lines, words, canvas)
  if (!mathLike) return { lines, used: false }

  const stacked =
    lines.some((line) => {
      const tokens = line.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
      return tokens.length >= 3 && tokens.every((token) => /^[+\-−]?[\dA-Za-z]{1,4}$/.test(token))
    }) || words.filter((word) => /^[0-9]$/.test(word.text.trim()) && word.bbox.y0 > height * 0.45).length >= 3
  const band = optionBand(lines, words, height, stacked)
  const bandCanvas = cropCanvas(canvas, {
    x0: 0,
    y0: band.top * scaleY,
    x1: canvas.width,
    y1: band.bottom * scaleY,
  })
  const bandWords: OcrWord[] = []
  try {
    await workers.chi.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: '1' })
    const sparse = await workers.chi.recognize(await canvasToPng(zoomPad(bandCanvas, 2, 12)), {}, { text: true, blocks: true })
    for (const word of sparse.data.words ?? []) {
      bandWords.push({
        text: word.text,
        confidence: word.confidence,
        bbox: {
          x0: (word.bbox.x0 - 12) / 2 / scaleX,
          y0: (word.bbox.y0 - 12) / 2 / scaleY + band.top,
          x1: (word.bbox.x1 - 12) / 2 / scaleX,
          y1: (word.bbox.y1 - 12) / 2 / scaleY + band.top,
        },
      })
    }
  } finally {
    await workers.chi.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' })
  }

  const letters = uniqueLetters(
    [...words.filter((word) => word.bbox.y0 >= band.top - 4), ...bandWords],
    width,
  )
  if (letters.length < 3) return { lines, used: false }

  const optionLines: OcrLine[] = []
  for (let i = 0; i < letters.length; i += 1) {
    const left = Math.max(0, letters[i].bbox.x0 - 4)
    const gap = i + 1 < letters.length ? letters[i + 1].bbox.x0 - letters[i].bbox.x0 : letters[i].bbox.x0 - letters[Math.max(0, i - 1)].bbox.x0
    const right = i + 1 < letters.length ? Math.max(left + 8, letters[i + 1].bbox.x0 - 3) : Math.min(width, left + Math.max(gap, width * 0.18))
    let column = cropCanvas(canvas, {
      x0: left * scaleX,
      y0: band.top * scaleY,
      x1: right * scaleX,
      y1: band.bottom * scaleY,
    })
    if (i === letters.length - 1) {
      const ink = inkBox(column)
      if (ink && ink.x1 - ink.x0 > column.width * 0.55) {
        const ctx = column.getContext('2d')
        if (ctx) {
          const pixels = ctx.getImageData(0, 0, column.width, column.height)
          let cut = column.width
          let seen = false
          let gapRun = 0
          for (let x = Math.round(column.width * 0.2); x < column.width; x += 1) {
            let dark = 0
            for (let y = 0; y < column.height; y += 1) {
              if (grayAt(pixels.data, column.width, x, y) < 160) dark += 1
            }
            if (dark > 1) {
              seen = true
              gapRun = 0
            } else if (seen) {
              gapRun += 1
              if (gapRun > 18) {
                cut = x - gapRun
                break
              }
            }
          }
          if (cut > column.width * 0.42 && cut < column.width - 8) {
            column = cropCanvas(column, { x0: 0, y0: 0, x1: cut + 6, y1: column.height })
          }
        }
      }
    }
    const bar =
      findFractionBar(column, {
        x0: column.width * 0.18,
        y0: column.height * 0.12,
        x1: column.width * 0.88,
        y1: column.height * 0.88,
      }) || (stacked ? findStackedSplit(column) : null)
    let reading = bar ? await recognizeFractionColumn(workers, column, bar) : await readPlainOption(workers, column)
    if (bar) {
      const numWord = words.find((word) => {
        const midX = (word.bbox.x0 + word.bbox.x1) / 2
        const midY = (word.bbox.y0 + word.bbox.y1) / 2
        return midX >= left && midX < right && midY < band.top + (band.bottom - band.top) * 0.55 && /^[\d]+[iI]?$/.test(word.text.trim())
      })
      const currentNum = reading.text.split('/')[0]?.replace(/^[\-−_]/, '') ?? ''
      if (
        numWord &&
        numWord.confidence >= 70 &&
        !/[√vV]/.test(currentNum) &&
        (reading.confidence < 75 || /^[4lI|]$/.test(currentNum) || currentNum === '')
      ) {
        const den = reading.text.includes('/') ? reading.text.slice(reading.text.indexOf('/') + 1) : ''
        const sign = /^[\-−_]/.test(reading.text) ? '-' : ''
        if (den) reading = { text: `${sign}${numWord.text}/${den}`, confidence: Math.max(reading.confidence, numWord.confidence) }
      }
    }
    if (!bar && /\}/.test(reading.text) && !/\{/.test(reading.text)) {
      const retry = await recognizeCanvas(workers.eng, zoomPad(column, 4, 24), PSM.SINGLE_BLOCK)
      const retryChi = await recognizeCanvas(workers.chi, zoomPad(column, 5, 28), PSM.SINGLE_LINE)
      if (/\{/.test(retry.text)) reading = retry
      else if (/\{/.test(retryChi.text)) reading = retryChi
      else {
        try {
          await workers.chi.setParameters({
            tessedit_pageseg_mode: PSM.SINGLE_LINE,
            tessedit_char_whitelist: '{}0123456789,-−. ',
            user_defined_dpi: '300',
          })
          const braced = await workers.chi.recognize(await canvasToPng(zoomPad(column, 4, 24)), {}, { text: true, blocks: true })
          const bracedText = cleanReading(braced.data.text || '').replace(/^[,，.\s]+/, '')
          if (/\{.+\}/.test(bracedText)) reading = { text: bracedText, confidence: braced.data.confidence ?? 60 }
        } finally {
          await workers.chi.setParameters({
            tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
            tessedit_char_whitelist: '',
            user_defined_dpi: '70',
          })
        }
      }
    }
    const previous = lines
      .map((line) => line.text)
      .join(' ')
      .match(new RegExp(`(?:^|\\s)${String.fromCharCode(65 + i)}\\s*[.、．,，)）]\\s*([^]*?)(?=(?:\\s[A-D]\\s*[.、．,，)）])|$)`))
    const previousBody = previous?.[1]?.replace(/\s+/g, ' ').trim() ?? ''
    if (previousBody && /[√vV]/.test(previousBody) && !/[√vV]/.test(reading.text)) {
      reading = { text: previousBody.replace(/^(?:[A-Da-d]|Cc)\s*[.、．,，)）]?\s*/, ''), confidence: 70 }
    }
    if (
      previousBody &&
      /^\d$/.test(previousBody) &&
      !/\d/.test(reading.text) &&
      reading.confidence < 70
    ) {
      reading = { text: previousBody, confidence: 70 }
    }
    if (!reading.text) continue
    optionLines.push({
      text: `${String.fromCharCode(65 + i)}. ${reading.text.replace(/^(?:[A-Da-d]|Cc)\s*[.、．,，)）]?\s*/, '')}`,
      bbox: { x0: left, y0: band.top, x1: right, y1: band.bottom },
      confidence: reading.confidence,
    })
  }

  if (optionLines.filter((line) => cleanReading(line.text)).length < 3) return { lines, used: false }

  const kept = lines.filter((line) => {
    const text = line.text.trim()
    if (/(?:^|\s)(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]/.test(text)) return false
    if (line.bbox.y0 >= band.top - 2 && /^[\d\s./+\-−√vViI]+$/.test(text)) return false
    const tokens = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
    if (tokens.length >= 3 && tokens.every((token) => /^[+\-−]?[\dA-Za-z]{1,4}$/.test(token))) return false
    if (tokens.filter((token) => /^\d{1,2}$/.test(token)).length >= 3) return false
    return true
  })

  const stemBottom = Math.max(band.top, Math.min(...letters.map((word) => word.bbox.y0)) - 6)
  const stemLines = await refineStemFractions(workers, canvas, kept, stemBottom, scaleY)
  const mathStem = await refineStemMath(workers, canvas, stemLines, band.top, scaleY)
  return { lines: [...mathStem, ...optionLines], used: true }
}

async function refineStemFractions(
  workers: MathWorkers,
  canvas: HTMLCanvasElement,
  lines: OcrLine[],
  optionTop: number,
  scaleY: number,
): Promise<OcrLine[]> {
  const stemCanvas = cropCanvas(canvas, {
    x0: 0,
    y0: 0,
    x1: canvas.width,
    y1: Math.max(1, optionTop * scaleY),
  })
  const bars: Array<{ y: number; x0: number; x1: number }> = []
  const step = Math.max(20, Math.round(stemCanvas.width / 30))
  for (let x = 0; x < stemCanvas.width; x += step) {
    const bar = findFractionBar(stemCanvas, { x0: x, y0: 0, x1: Math.min(stemCanvas.width, x + step + 24), y1: stemCanvas.height })
    if (!bar || bar.x1 - bar.x0 < 16) continue
    const ink = inkBox(
      cropCanvas(stemCanvas, {
        x0: Math.max(0, bar.x0 - 8),
        y0: Math.max(0, bar.y - 28),
        x1: Math.min(stemCanvas.width, bar.x1 + 28),
        y1: Math.min(stemCanvas.height, bar.y + 30),
      }),
    )
    const expanded = ink
      ? { y: bar.y, x0: Math.max(0, bar.x0 - 8 + ink.x0), x1: Math.min(stemCanvas.width, bar.x0 - 8 + ink.x1) }
      : bar
    if (bars.some((item) => Math.abs(item.y - expanded.y) < 4 && Math.abs((item.x0 + item.x1) / 2 - (expanded.x0 + expanded.x1) / 2) < 16)) continue
    bars.push(expanded)
  }
  if (!bars.length) return lines

  const next = lines.map((line) => ({ ...line }))
  for (const bar of bars) {
    const padX = Math.max(8, Math.round((bar.x1 - bar.x0) * 0.28))
    const numCanvas = cropCanvas(stemCanvas, {
      x0: Math.max(0, bar.x0 - padX),
      y0: Math.max(0, bar.y - Math.round((bar.x1 - bar.x0) * 0.9) - 8),
      x1: Math.min(stemCanvas.width, bar.x1 + padX),
      y1: Math.max(1, bar.y - 1),
    })
    const denCanvas = cropCanvas(stemCanvas, {
      x0: Math.max(0, bar.x0 - padX),
      y0: Math.min(stemCanvas.height - 1, bar.y + 3),
      x1: Math.min(stemCanvas.width, bar.x1 + padX),
      y1: Math.min(stemCanvas.height, bar.y + Math.round((bar.x1 - bar.x0) * 0.9) + 10),
    })
    const trimmedNum = trimTallEdgeGlyphs(numCanvas)
    const trimmedDen = trimTallEdgeGlyphs(denCanvas)
    const numerator = await readMathFragment(workers, trimmedNum)
    let denominator = await readMathFragment(workers, trimmedDen)
    if (!/[+iI]/.test(denominator.text)) {
      const retries = [
        await readGlyphSequence(workers, trimmedDen),
        await recognizeCanvas(workers.eng, zoomPad(trimmedDen, 4, 28), PSM.SINGLE_BLOCK),
        await recognizeCanvas(workers.eng, zoomPad(trimmedDen, 5, 32), PSM.SINGLE_LINE),
        await recognizeCanvas(workers.eng, zoomPad(trimmedDen, 6, 36, true), PSM.SINGLE_LINE),
        await recognizeCanvas(workers.chi, zoomPad(trimmedDen, 4, 28), PSM.SPARSE_TEXT),
      ]
      const better =
        retries.find((item) => /i/i.test(item.text) && /[+＋]/.test(item.text) && /\d/.test(item.text) && item.text.replace(/\s+/g, '').length <= 6) ||
        retries.find((item) => /[+＋]/.test(item.text) && /\d/.test(item.text) && item.text.replace(/\s+/g, '').length <= 6)
      if (better) denominator = { text: better.text.replace(/＋/g, '+').replace(/\s+/g, ''), confidence: better.confidence }
    }
    numerator.text = stripWrapParens(numerator.text)
    denominator.text = stripWrapParens(denominator.text)
    if (!numerator.text || !denominator.text) continue
    if (/[\u4e00-\u9fff]/.test(numerator.text + denominator.text)) continue
    const cleanMath = (text: string) => /^[+\-−]?[\diI]+(?:\s*[+\-−]\s*[\diI]+)*$/.test(text.replace(/\s+/g, ''))
    if (!cleanMath(numerator.text) || !cleanMath(denominator.text)) continue
    const numeratorText = numerator.text.replace(/\s+/g, '')
    const denominatorText = denominator.text.replace(/\s+/g, '')
    const fraction = /[+\-−]/.test(denominatorText) ? `${numeratorText}/(${denominatorText})` : `${numeratorText}/${denominatorText}`
    const lineIndex = next.findIndex((line) => {
      const mid = ((line.bbox.y0 + line.bbox.y1) / 2) * scaleY
      return Math.abs(mid - bar.y) < Math.max(18, (line.bbox.y1 - line.bbox.y0) * scaleY)
    })
    const target = lineIndex >= 0 ? next[lineIndex] : next.find((line) => /[\u4e00-\u9fff]/.test(line.text) && !/(?:^|\s)[A-D]\s*[.、．]/.test(line.text))
    if (!target) continue
    if (target.text.includes(fraction) || target.text.includes(`${numerator.text}/${denominator.text}`)) continue

    const leftCanvas = cropCanvas(stemCanvas, {
      x0: 0,
      y0: Math.max(0, bar.y - 28),
      x1: Math.max(1, bar.x0 - 4),
      y1: Math.min(stemCanvas.height, bar.y + 28),
    })
    const rightCanvas = cropCanvas(stemCanvas, {
      x0: Math.min(stemCanvas.width - 1, bar.x1 + 4),
      y0: Math.max(0, bar.y - 28),
      x1: stemCanvas.width,
      y1: Math.min(stemCanvas.height, bar.y + 28),
    })
    const left = await recognizeCanvas(workers.chi, zoomPad(leftCanvas, 2, 16), PSM.SINGLE_LINE)
    const right = await recognizeCanvas(workers.chi, zoomPad(rightCanvas, 2, 16), PSM.SINGLE_LINE)
    const rebuilt = `${left.text} ${fraction} ${right.text}`.replace(/\s+/g, ' ').trim()
    const chineseCount = (text: string) => (text.match(/[\u4e00-\u9fff]/g) || []).length
    if (chineseCount(target.text) >= chineseCount(rebuilt) && /[\u4e00-\u9fff]{4,}/.test(target.text)) {
      if (!target.text.includes(fraction)) {
        if (/=\s*$/.test(target.text) || /=\s*[，,]/.test(target.text)) {
          target.text = target.text.replace(/=\s*/, `= ${fraction} `).replace(/\s+/g, ' ').trim()
        } else if (!/\//.test(target.text) && /=/.test(target.text)) {
          target.text = target.text.replace(/=\s*[^，,。]*/, `= ${fraction}`).replace(/\s+/g, ' ').trim()
        } else if (!target.text.includes('/')) {
          target.text = `${target.text} ${fraction}`.replace(/\s+/g, ' ').trim()
        }
      }
      target.confidence = Math.min(target.confidence || 70, 62)
    } else if (/[\u4e00-\u9fff]{4,}/.test(rebuilt) && rebuilt.length >= Math.min(target.text.length, 8)) {
      target.text = rebuilt
      target.confidence = Math.max(60, Math.min(target.confidence || 70, numerator.confidence, denominator.confidence, left.confidence || 70))
    } else if (!target.text.includes('/')) {
      target.text = `${target.text} ${fraction}`.replace(/\s+/g, ' ').trim()
      target.confidence = Math.min(target.confidence, 60)
    }
  }
  return next
}

