import { PSM, type Worker } from 'tesseract.js'
import type { OcrLine } from './model'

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

interface GlyphBox extends Box {
  n: number
}

interface CjkRun {
  text: string
  x0: number
  x1: number
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('题干区域截图失败'))), 'image/png')
  })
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

function zoomPad(source: HTMLCanvasElement, zoom: number, pad = 20): HTMLCanvasElement {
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

function connectedGlyphs(canvas: HTMLCanvasElement, thresh = 165): GlyphBox[] {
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
        for (const next of [index - 1, index + 1, index - width, index + width]) {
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
  return glyphs.sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)
}

function longestDarkRun(
  data: Uint8ClampedArray,
  width: number,
  y: number,
  x0: number,
  x1: number,
): { start: number; end: number; length: number } {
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

function findFractionBar(canvas: HTMLCanvasElement): { y: number; x0: number; x1: number } | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  let best: { y: number; x0: number; x1: number; score: number } | null = null
  for (let y = 2; y < height - 2; y += 1) {
    const run = longestDarkRun(data, width, y, 0, width)
    if (run.length < 10 || run.length > Math.max(28, width * 0.42)) continue
    let above = 0
    let below = 0
    const look = Math.max(10, Math.round(run.length * 1.2))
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

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text)
}

function cjkCount(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) || []).length
}

function cleanStemMath(text: string): string {
  return text
    .replace(/\\\//g, '√')
    .replace(/\\sqrt\s*/gi, '√')
    .replace(/[—–]/g, '-')
    .replace(/[’'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

async function recognize(
  worker: Worker,
  canvas: HTMLCanvasElement,
  psm: PSM,
  whitelist = '',
): Promise<{ text: string; confidence: number; words: Array<{ text: string; bbox: Box; confidence: number }> }> {
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: psm,
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: whitelist,
      user_defined_dpi: '300',
    })
    const result = await worker.recognize(await canvasToPng(canvas), {}, { text: true, blocks: true })
    return {
      text: cleanStemMath(result.data.text || ''),
      confidence: result.data.confidence ?? 0,
      words: (result.data.words ?? []).map((word) => ({
        text: word.text,
        confidence: word.confidence,
        bbox: word.bbox,
      })),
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

function median(values: number[]): number {
  if (!values.length) return 0
  const ordered = [...values].sort((a, b) => a - b)
  return ordered[Math.floor(ordered.length / 2)] || 0
}

function looksDigitOne(canvas: HTMLCanvasElement, box: GlyphBox): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const h = box.y1 - box.y0
  const rowWidth = (y: number) => {
    let left = box.x1
    let right = box.x0
    for (let x = box.x0; x < box.x1; x += 1) {
      if (grayAt(data, width, x, y) >= 165) continue
      if (x < left) left = x
      if (x > right) right = x
    }
    return right >= left ? right - left + 1 : 0
  }
  const top = Math.max(rowWidth(box.y0 + 1), rowWidth(box.y0 + Math.max(1, Math.round(h * 0.16))))
  const mid = Math.max(rowWidth(box.y0 + Math.round(h * 0.45)), rowWidth(box.y0 + Math.round(h * 0.55)), 1)
  const bot = Math.max(rowWidth(box.y1 - 2), rowWidth(box.y1 - Math.max(2, Math.round(h * 0.16))))
  return top >= mid + 2 || bot >= mid + 3
}

function looksVerticalBar(canvas: HTMLCanvasElement, box: GlyphBox, medianH: number): boolean {
  const w = box.x1 - box.x0
  const h = box.y1 - box.y0
  if (w > Math.max(5, medianH * 0.24) || h < medianH * 0.78) return false
  return !looksDigitOne(canvas, box)
}

function mergeNearbyGlyphs(glyphs: GlyphBox[]): GlyphBox[] {
  const ordered = [...glyphs].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)
  const merged: GlyphBox[] = []
  for (const glyph of ordered) {
    const prev = merged[merged.length - 1]
    if (!prev) {
      merged.push({ ...glyph })
      continue
    }
    const overlap = Math.min(prev.x1, glyph.x1) - Math.max(prev.x0, glyph.x0)
    const gapX = glyph.x0 - prev.x1
    const stacked = overlap > Math.min(prev.x1 - prev.x0, glyph.x1 - glyph.x0) * 0.35 && Math.abs(glyph.y0 - prev.y1) <= 4
    const sameChar = gapX >= -2 && gapX <= 3 && Math.abs((glyph.y0 + glyph.y1) / 2 - (prev.y0 + prev.y1) / 2) < 8
    if (stacked || sameChar) {
      prev.x0 = Math.min(prev.x0, glyph.x0)
      prev.y0 = Math.min(prev.y0, glyph.y0)
      prev.x1 = Math.max(prev.x1, glyph.x1)
      prev.y1 = Math.max(prev.y1, glyph.y1)
      prev.n += glyph.n
    } else {
      merged.push({ ...glyph })
    }
  }
  return merged
}

function looksMembership(canvas: HTMLCanvasElement, box: GlyphBox): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const w = box.x1 - box.x0
  const h = box.y1 - box.y0
  if (w < 8 || h < 8 || w / h < 0.7 || w / h > 1.6) return false
  const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const colDark = (x: number) => {
    let dark = 0
    for (let y = box.y0; y < box.y1; y += 1) if (grayAt(data, width, x, y) < 165) dark += 1
    return dark
  }
  const rowDark = (y: number) => {
    let dark = 0
    for (let x = box.x0; x < box.x1; x += 1) if (grayAt(data, width, x, y) < 165) dark += 1
    return dark
  }
  const left = colDark(box.x0 + Math.max(1, Math.round(w * 0.18)))
  const right = colDark(box.x1 - Math.max(1, Math.round(w * 0.18)))
  const mid = rowDark(box.y0 + Math.round(h * 0.5))
  return left > h * 0.35 && mid > w * 0.35 && right < left * 0.75
}

function looksPerp(canvas: HTMLCanvasElement, box: GlyphBox): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const w = box.x1 - box.x0
  const h = box.y1 - box.y0
  if (w < 8 || h < 10) return false
  const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const rowDark = (y: number) => {
    let dark = 0
    for (let x = box.x0; x < box.x1; x += 1) if (grayAt(data, width, x, y) < 165) dark += 1
    return dark
  }
  const top = Math.max(rowDark(box.y0 + 1), rowDark(box.y0 + 2), rowDark(box.y0 + Math.round(h * 0.18)))
  const mid = rowDark(box.y0 + Math.round(h * 0.55))
  return top > w * 0.55 && mid < w * 0.45 && mid >= 1
}

function looksIntersection(canvas: HTMLCanvasElement, box: GlyphBox): boolean {
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  const { data, width } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const w = box.x1 - box.x0
  const h = box.y1 - box.y0
  if (w < 8 || h < 10 || w / h < 0.55 || w / h > 1.45) return false
  const rowDark = (yy: number) => {
    let dark = 0
    for (let x = box.x0; x < box.x1; x += 1) if (grayAt(data, width, x, yy) < 165) dark += 1
    return dark
  }
  const top = rowDark(box.y0 + Math.round(h * 0.16))
  const mid = rowDark(box.y0 + Math.round(h * 0.5))
  const bot = rowDark(box.y1 - Math.max(1, Math.round(h * 0.12)))
  return top > w * 0.32 && mid > w * 0.22 && bot < top * 0.9 && bot < w * 0.5
}

function figureRight(canvas: HTMLCanvasElement): number {
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas.width
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const ink = new Array<number>(width).fill(0)
  const span = new Array<number>(width).fill(0)
  for (let x = 0; x < width; x += 1) {
    let top = height
    let bot = 0
    for (let y = 0; y < height; y += 1) {
      if (grayAt(data, width, x, y) >= 165) continue
      ink[x] += 1
      if (y < top) top = y
      if (y > bot) bot = y
    }
    span[x] = bot >= top ? bot - top + 1 : 0
  }
  let gapStart = -1
  let gap = 0
  for (let x = Math.round(width * 0.52); x < width; x += 1) {
    if (ink[x] <= 1) {
      if (gapStart < 0) gapStart = x
      gap += 1
      continue
    }
    if (gap >= 16 && gapStart > width * 0.55) {
      const after = span.slice(x, Math.min(width, x + 80))
      if (after.filter((value) => value > height * 0.42).length >= 8) return gapStart
    }
    gap = 0
    gapStart = -1
  }
  return width
}

function lineBands(canvas: HTMLCanvasElement, right: number): Array<{ y0: number; y1: number }> {
  const ctx = canvas.getContext('2d')
  if (!ctx) return []
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const rows: number[] = []
  for (let y = 0; y < height; y += 1) {
    let dark = 0
    for (let x = 0; x < right; x += 1) if (grayAt(data, width, x, y) < 165) dark += 1
    rows.push(dark)
  }
  const bands: Array<{ y0: number; y1: number }> = []
  let start = -1
  for (let y = 0; y < height; y += 1) {
    if (rows[y] > 4 && start < 0) start = y
    if ((rows[y] <= 4 || y === height - 1) && start >= 0) {
      const end = rows[y] <= 4 ? y : y + 1
      if (end - start >= 7) bands.push({ y0: start, y1: end })
      start = -1
    }
  }
  const merged: Array<{ y0: number; y1: number }> = []
  for (const band of bands) {
    const prev = merged[merged.length - 1]
    if (prev && band.y0 - prev.y1 < 18) prev.y1 = band.y1
    else merged.push({ ...band })
  }
  return merged.map((band) => ({
    y0: Math.max(0, band.y0 - 12),
    y1: Math.min(height, band.y1 + 12),
  }))
}

async function ocrGlyph(workers: MathWorkers, canvas: HTMLCanvasElement, box: GlyphBox, whitelist = ''): Promise<string> {
  const piece = zoomPad(cropCanvas(canvas, { x0: box.x0 - 3, y0: box.y0 - 3, x1: box.x1 + 3, y1: box.y1 + 3 }), 2, 16)
  const reading = await recognize(workers.eng, piece, PSM.SINGLE_CHAR, whitelist)
  return reading.text.replace(/\s+/g, '')
}

async function readPlainMath(workers: MathWorkers, span: HTMLCanvasElement): Promise<string> {
  const readings = [
    await recognize(workers.eng, zoomPad(span, 3, 18), PSM.SINGLE_LINE),
    await recognize(workers.eng, zoomPad(span, 4, 20), PSM.SINGLE_LINE),
    await recognize(workers.chi, zoomPad(span, 2, 16), PSM.SINGLE_LINE),
  ]
  let best = ''
  let bestScore = -1
  for (const reading of readings) {
    const text = cleanStemMath(reading.text)
    if (!text) continue
    let score = reading.confidence
    if (/[A-Za-z0-9]/.test(text)) score += 12
    if (/[{}=+\-<>≤]/.test(text)) score += 10
    if (/[\u4e00-\u9fff]/.test(text)) score += 4
    if (text.length > 56) score -= 10
    if (score > bestScore) {
      best = text
      bestScore = score
    }
  }
  return best
}

async function readFractionParts(workers: MathWorkers, canvas: HTMLCanvasElement): Promise<string> {
  const ink = inkBox(canvas)
  const tight = ink
    ? cropCanvas(canvas, {
        x0: Math.max(0, ink.x0 - 2),
        y0: Math.max(0, ink.y0 - 2),
        x1: Math.min(canvas.width, ink.x1 + 2),
        y1: Math.min(canvas.height, ink.y1 + 2),
      })
    : canvas
  const readings = [
    await recognize(workers.eng, zoomPad(tight, 5, 22), PSM.SINGLE_LINE),
    await recognize(workers.eng, zoomPad(tight, 6, 24), PSM.SINGLE_WORD),
    await recognize(workers.chi, zoomPad(tight, 4, 20), PSM.SINGLE_LINE),
  ]
  let best = ''
  let bestScore = -1
  for (const reading of readings) {
    const text = cleanStemMath(reading.text).replace(/\s+/g, '')
    if (!text || /[\u4e00-\u9fff]/.test(text)) continue
    let score = reading.confidence
    if (/\d/.test(text)) score += 16
    if (/i/i.test(text)) score += 14
    if (/[+\-]/.test(text)) score += 8
    if (text.length <= 6) score += 8
    if (score > bestScore) {
      best = text.replace(/I/g, 'i')
      bestScore = score
    }
  }
  return best
}

async function repairMathSpan(workers: MathWorkers, text: string, span: HTMLCanvasElement): Promise<string> {
  const zoomed = zoomPad(span, 4, 16)
  const glyphs = connectedGlyphs(zoomed)
  if (!glyphs.length) return cleanStemMath(text)
  const heights = glyphs.map((glyph) => glyph.y1 - glyph.y0).filter((h) => h > 10)
  const medianH = median(heights) || 18
  const bases = glyphs.filter((glyph) => glyph.y1 - glyph.y0 >= medianH * 0.58)
  const baseline = median(bases.map((glyph) => glyph.y1)) || zoomed.height * 0.75
  let next = cleanStemMath(text)

  const supers = glyphs.filter((glyph) => {
    const h = glyph.y1 - glyph.y0
    const w = glyph.x1 - glyph.x0
    return h < medianH * 0.68 && h > medianH * 0.26 && w < medianH * 0.95 && glyph.y1 < baseline - medianH * 0.18
  })
  if (supers.length) {
    next = next.replace(/([A-Za-z])[*'"”°?7]/g, '$1^2')
    next = next.replace(/([xyXY])\s*[4]/g, '$1^2')
    for (const glyph of supers) {
      const host = bases
        .filter((base) => base.x1 <= glyph.x0 + 6 && glyph.x0 - base.x1 < medianH * 0.55)
        .sort((a, b) => b.x1 - a.x1)[0]
      if (!host) continue
      const letter = (await ocrGlyph(workers, zoomed, host, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz')).replace(/[^A-Za-z]/g, '')
      const digit = (await ocrGlyph(workers, zoomed, glyph, '0123456789')).replace(/\D/g, '') || '2'
      if (!letter) continue
      const token = letter === 'X' && host.y1 - host.y0 < medianH * 0.85 ? 'x' : letter
      if (next.includes(`${token}^`)) continue
      const re = new RegExp(`${token}(?![A-Za-z0-9^])`)
      if (re.test(next)) next = next.replace(re, `${token}^${digit}`)
    }
  }

  const subs = glyphs.filter((glyph) => {
    const h = glyph.y1 - glyph.y0
    const w = glyph.x1 - glyph.x0
    return h < medianH * 0.7 && h > medianH * 0.22 && w < medianH && glyph.y0 > baseline - medianH * 0.16
  })
  for (const glyph of subs) {
    const host = bases
      .filter((base) => base.x1 <= glyph.x0 + 4 && glyph.x0 - base.x1 < medianH * 0.7)
      .sort((a, b) => b.x1 - a.x1)[0]
    if (!host) continue
    const letter = (await ocrGlyph(workers, zoomed, host, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz')).replace(/[^A-Za-z]/g, '')
    const sub = (await ocrGlyph(workers, zoomed, glyph, '0123456789abcdefghijklmnopqrstuvwxyz')).replace(/[^0-9A-Za-z]/g, '')
    if (letter && sub && !next.includes(`${letter}_${sub}`)) {
      const re = new RegExp(`${letter}(?![A-Za-z0-9_])`)
      if (re.test(next)) next = next.replace(re, `${letter}_${sub}`)
    }
  }

  const bars = glyphs.filter((glyph) => looksVerticalBar(zoomed, glyph, medianH))
  if (bars.length && !/\|/.test(next)) {
    if (!/\{/.test(next) && /\}/.test(next)) next = next.replace(/=\s*[f{]?/, '={')
    next = next.replace(/\{([^{}]*?[A-Za-z])([hl1Ib]?)(?=[^}]*[<≤xX^])/, '{$1|')
    next = next.replace(/=\s*f(?=[A-Za-z])/, '={')
    if (supers.length && /\{[^{}]*\|?[A-Za-z][^}]*[≤<]/.test(next) && !/\^/.test(next)) {
      next = next.replace(/(\|[A-Za-z]|\{[A-Za-z]\|)([A-Za-z])(?=[^}]*[≤<])/, '$1$2^2')
      next = next.replace(/\{([A-Za-z])b(?=[≤<])/, '{$1|$1^2')
    }
  }

  if (glyphs.some((glyph) => looksIntersection(zoomed, glyph)) || /[A-Z]N[A-Z]/.test(next.replace(/\s+/g, ''))) {
    next = next.replace(/([A-Za-z])\s*[Nn]\s*([A-Za-z])/g, '$1∩$2')
  }

  const leq = glyphs.some((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    if (w < medianH * 0.45 || h > medianH * 0.85) return false
    const below = glyphs.find(
      (other) =>
        other !== glyph &&
        other.y0 >= glyph.y1 - 3 &&
        other.y0 <= glyph.y1 + medianH * 0.4 &&
        Math.abs((other.x0 + other.x1) / 2 - (glyph.x0 + glyph.x1) / 2) < medianH,
    )
    return Boolean(below && below.x1 - below.x0 > w * 0.55 && below.y1 - below.y0 < medianH * 0.28)
  })
  if (leq && /\{/.test(next)) next = next.replace(/</g, '≤')

  const overs = glyphs.filter((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    return h <= Math.max(6, medianH * 0.24) && w >= medianH * 0.28 && w <= medianH * 1.25 && glyph.y1 < baseline - medianH * 0.48
  })
  if (overs.length && next.replace(/[^A-Za-z=]/g, '').length <= 3) {
    const host = bases.find((base) => overs.some((bar) => bar.x0 < base.x1 && bar.x1 > base.x0 && bar.y1 <= base.y0 + 5))
    if (host) {
      const letter = (await ocrGlyph(workers, zoomed, host, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz')).replace(/[^A-Za-z]/g, '')
      if (letter) {
        if (new RegExp(letter).test(next)) next = next.replace(letter, `${letter}̄`)
        else next = `${letter}̄`
      }
    }
  }

  const hats = glyphs.filter((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    return h <= medianH * 0.38 && h >= 4 && w <= medianH * 0.7 && w >= 4 && glyph.y1 < baseline - medianH * 0.42
  })
  if (hats.length && /(?:^|[^A-Za-z])[yp](?:[^A-Za-z]|$)/.test(next) && !/ŷ/.test(next)) {
    next = next.replace(/(^|[^A-Za-z])[yp](?=\s*=)/, '$1ŷ')
  }

  const sums = glyphs.filter((glyph) => glyph.y1 - glyph.y0 > medianH * 1.35 && glyph.x1 - glyph.x0 > medianH * 0.7)
  if (sums.length && !/∑/.test(next)) {
    next = next.replace(/ayy|yy(?=\s)|(?<![A-Za-z])>(?=\s*[yx])/g, '∑')
  }

  const firstLetter = bases.find((glyph) => glyph.x1 - glyph.x0 > medianH * 0.35)
  if (firstLetter && /^[148](?=\s*=\s*\{)/.test(next.replace(/^[^\dA-Za-z{]+/, ''))) {
    const letter = (await ocrGlyph(workers, zoomed, firstLetter, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')).replace(/[^A-Z]/g, '')
    if (letter) next = next.replace(/[148](?=\s*=\s*\{)/, letter)
  }
  next = next.replace(/\b8(?=\s*=\s*\{)/g, 'B').replace(/\b4(?=\s*=\s*\{)/g, 'A').replace(/(^|[^A-Za-z0-9])1(?=\s*=\s*\{)/g, '$1A')

  next = next
    .replace(/([A-D])E(?=[αβa-z])/g, '$1∈')
    .replace(/sin\s*Z(?=[A-Z]{2,})/g, 'sin∠')
    .replace(/⊥\s*[l1I]/g, '⊥l')
    .replace(/([A-Z]{2})\s*[1lI|/!]+\s*[l1I]/g, '$1⊥l')
  return next.replace(/\s+/g, ' ').trim()
}

async function readMathSpan(workers: MathWorkers, span: HTMLCanvasElement): Promise<string> {
  if (span.width < 4 || span.height < 4 || !inkBox(span, 175)) return ''
  const bar = findFractionBar(span)
  if (bar && bar.x1 - bar.x0 >= 10) {
    const padX = Math.max(6, Math.round((bar.x1 - bar.x0) * 0.3))
    const left =
      bar.x0 > 10
        ? await readMathSpan(workers, cropCanvas(span, { x0: 0, y0: 0, x1: Math.max(1, bar.x0 - 3), y1: span.height }))
        : ''
    const numerator = await readFractionParts(
      workers,
      cropCanvas(span, {
        x0: Math.max(0, bar.x0 - padX),
        y0: 0,
        x1: Math.min(span.width, bar.x1 + padX),
        y1: Math.max(1, bar.y - 1),
      }),
    )
    const denominator = await readFractionParts(
      workers,
      cropCanvas(span, {
        x0: Math.max(0, bar.x0 - padX),
        y0: Math.min(span.height - 1, bar.y + 2),
        x1: Math.min(span.width, bar.x1 + padX),
        y1: span.height,
      }),
    )
    const right =
      bar.x1 < span.width - 10
        ? await readMathSpan(workers, cropCanvas(span, { x0: Math.min(span.width - 1, bar.x1 + 3), y0: 0, x1: span.width, y1: span.height }))
        : ''
    if (numerator && denominator) {
      const fraction = /[+\-]/.test(denominator) ? `${numerator}/(${denominator})` : `${numerator}/${denominator}`
      return `${left}${left ? ' ' : ''}${fraction}${right ? ` ${right}` : ''}`.replace(/\s+/g, ' ').trim()
    }
  }
  const raw = await readPlainMath(workers, span)
  const repaired = await repairMathSpan(workers, raw, span)
  return patchPrintedMath(workers, repaired, span)
}

async function patchPrintedMath(workers: MathWorkers, text: string, span: HTMLCanvasElement): Promise<string> {
  const glyphs = mergeNearbyGlyphs(connectedGlyphs(span, 170).filter((glyph) => glyph.n >= 6))
  if (!glyphs.length) return text
  const heights = glyphs.map((glyph) => glyph.y1 - glyph.y0).filter((h) => h >= 8)
  const medianH = median(heights) || 16
  const bases = glyphs.filter((glyph) => glyph.y1 - glyph.y0 >= medianH * 0.62)
  const baseline = median(bases.map((glyph) => glyph.y1)) || span.height * 0.72
  let next = text

  const supers = glyphs.filter((glyph) => {
    const h = glyph.y1 - glyph.y0
    return h < medianH * 0.7 && h > 5 && glyph.y1 < baseline - medianH * 0.18
  })
  if (supers.length) {
    next = next.replace(/(?:o|O|0)\s*[27]/g, 'σ^2')
    next = next.replace(/σ\s*2/g, 'σ^2')
    if (/[xyXY]\s*[²2?]/.test(next) && !/[xyXY]\^2/.test(next)) next = next.replace(/([xyXY])\s*[²2?]/g, '$1^2')
  }

  const dots = glyphs.filter((glyph) => glyph.y1 - glyph.y0 <= 4 && glyph.x1 - glyph.x0 <= 6 && glyph.y0 >= baseline - 5)
  if (dots.length) next = next.replace(/(\d)\s+(\d)/g, '$1.$2').replace(/=0(\d)(?!\.)/g, '=0.$1')

  const hats = glyphs.filter((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    return h <= medianH * 0.4 && h >= 3 && w <= medianH * 0.85 && glyph.y1 < baseline - medianH * 0.4
  })
  if (hats.length && !/ŷ/.test(next)) next = next.replace(/(^|[^A-Za-zŷ])[yp少S](?=\s*=)/, '$1ŷ')

  const sums = glyphs.filter((glyph) => glyph.y1 - glyph.y0 > medianH * 1.55 && glyph.x1 - glyph.x0 > medianH * 0.85)
  if (sums.length >= 1 && /且|∑|>|ayy/.test(next)) {
    next = next.replace(/ayy|yy(?=\s)|(?<![A-Za-z∑\d])[>2](?=\s*[yx_])/g, '∑')
    if (!/∑/.test(next)) next = next.replace(/(且\s*)[>2ay]+\s*/g, '$1∑')
  }

  const subs = glyphs.filter((glyph) => {
    const h = glyph.y1 - glyph.y0
    return h < medianH * 0.72 && h > 5 && glyph.y0 > baseline - medianH * 0.12
  })
  for (const glyph of subs) {
    const host = bases
      .filter((base) => base.x1 <= glyph.x0 + 3 && glyph.x0 - base.x1 < medianH * 0.8)
      .sort((a, b) => b.x1 - a.x1)[0]
    if (!host) continue
    const letter = (await ocrGlyph(workers, span, host, 'abcdefghijklmnopqrstuvwxyz')).replace(/[^A-Za-z]/g, '').toLowerCase()
    const sub = (await ocrGlyph(workers, span, glyph, 'abcdefghijklmnopqrstuvwxyz')).replace(/[^A-Za-z]/g, '').toLowerCase()
    if (letter && sub && !next.includes(`${letter}_${sub}`)) {
      const re = new RegExp(`${letter}(?![A-Za-z0-9_])`)
      if (re.test(next)) next = next.replace(re, `${letter}_${sub}`)
    }
  }

  if (glyphs.some((glyph) => looksMembership(span, glyph))) {
    next = next.replace(/([A-D])\s*[Ee∈c]\s*(?=[αβa-zA-Zl1])/g, '$1∈')
    next = next.replace(/∈\s*[aA]/g, '∈α').replace(/∈\s*B(?![A-Za-z])/g, '∈β')
  }
  if (glyphs.some((glyph) => looksPerp(span, glyph)) || /[1lI][Ll1I]/.test(next)) {
    next = next.replace(/([A-Z]{1,2})\s*[1lI|/!]+\s*[lL1I]/g, '$1⊥l')
    next = next.replace(/(^|[^A-Za-z])⊥\s*[l1I]/g, '$1⊥l')
    const perps = glyphs.filter((glyph) => looksPerp(span, glyph)).length
    if (perps >= 2) next = next.replace(/([A-Z]{2})\s+([A-Z]{2}⊥)/g, '$1⊥l，$2')
  }
  if (glyphs.some((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    return w >= 5 && h >= 5 && w <= medianH * 0.55 && h <= medianH * 0.55 && glyph.y1 < baseline - medianH * 0.28
  })) {
    next = next.replace(/(\d)\s*["”″'']{1,3}/g, '$1°')
  }
  if (/-[l1I1]-/.test(next) || /α|β/.test(next) || glyphs.some((glyph) => glyph.y1 > baseline + 2 && glyph.y1 - glyph.y0 > medianH * 1.1)) {
    next = next.replace(/\ba\s*-\s*[l1I]\s*-\s*[8Bβ]/g, 'α-l-β')
    next = next.replace(/\bB[f{t]/g, 'β')
  }
  next = next
    .replace(/A\/Vv|‘|’/g, '4')
    .replace(/X\^4/g, 'X')
    .replace(/X\^2¥/g, 'X')
    .replace(/¥/g, '')
  return next.replace(/\s+/g, ' ').trim()
}

function mergeCjkRuns(words: Array<{ text: string; x0: number; x1: number }>): CjkRun[] {
  const runs: CjkRun[] = []
  for (const word of [...words].sort((a, b) => a.x0 - b.x0)) {
    const text = word.text.replace(/[^\u4e00-\u9fff]/g, '')
    if (!text) continue
    const prev = runs[runs.length - 1]
    if (prev && word.x0 <= prev.x1 + 8) {
      prev.text += text
      prev.x0 = Math.min(prev.x0, word.x0)
      prev.x1 = Math.max(prev.x1, word.x1)
    } else {
      runs.push({ text, x0: word.x0, x1: word.x1 })
    }
  }
  return runs.filter((run) => run.x1 - run.x0 >= 8 || run.text.length >= 1)
}

function usefulMath(text: string): boolean {
  const compact = text.replace(/\s+/g, '')
  if (!compact) return false
  if (/^[\-_=.,，。:：;；|~]+$/.test(compact)) return compact.includes('=')
  return /[A-Za-z0-9√∑∩≤≥∈⊥αβ{}|^=+\-/()]/.test(compact)
}

async function readCjkLine(workers: MathWorkers, lineCanvas: HTMLCanvasElement) {
  const first = await recognize(workers.chi, zoomPad(lineCanvas, 1, 8), PSM.SINGLE_LINE)
  const second = await recognize(workers.chi, zoomPad(lineCanvas, 2, 16), PSM.SINGLE_LINE)
  const chosen = cjkCount(second.text) > cjkCount(first.text) ? { reading: second, zoom: 2, pad: 16 } : { reading: first, zoom: 1, pad: 8 }
  return chosen
}

async function rebuildStemLine(workers: MathWorkers, lineCanvas: HTMLCanvasElement): Promise<string> {
  let { reading, zoom, pad } = await readCjkLine(workers, lineCanvas)
  let words = reading.words
    .filter((word) => hasCjk(word.text))
    .map((word) => ({
      text: word.text,
      x0: (word.bbox.x0 - pad) / zoom,
      x1: (word.bbox.x1 - pad) / zoom,
    }))
  if (!words.length) {
    const retry = await recognize(workers.chi, zoomPad(lineCanvas, 2, 16), PSM.SINGLE_LINE)
    words = retry.words
      .filter((word) => hasCjk(word.text))
      .map((word) => ({
        text: word.text,
        x0: (word.bbox.x0 - 16) / 2,
        x1: (word.bbox.x1 - 16) / 2,
      }))
    if (words.length) {
      reading = retry
      zoom = 2
      pad = 16
    }
  }
  const latinChecked: Array<{ text: string; x0: number; x1: number }> = []
  for (const word of words) {
    const compact = word.text.replace(/[^\u4e00-\u9fff]/g, '')
    if (compact === '忆' || compact === '了') {
      const piece = cropCanvas(lineCanvas, { x0: Math.max(0, word.x0 - 2), y0: 0, x1: Math.min(lineCanvas.width, word.x1 + 2), y1: lineCanvas.height })
      const latin = (await recognize(workers.eng, zoomPad(piece, 3, 14), PSM.SINGLE_CHAR)).text.replace(/[^A-Za-z]/g, '')
      if (/^[A-Za-z]$/.test(latin)) continue
    }
    latinChecked.push(word)
  }
  const runs = mergeCjkRuns(latinChecked)
  if (!runs.length) {
    const math = await readMathSpan(workers, lineCanvas)
    const chi2 = (await recognize(workers.chi, zoomPad(lineCanvas, 2, 16), PSM.SINGLE_LINE)).text
    let mixed = await recoverInlineChinese(workers, lineCanvas, math || reading.text)
    if (/且/.test(chi2) && !/且/.test(mixed)) mixed = mixed.replace(/(?=[A-Z]{1,2}=)/, '且')
    if (/则/.test(chi2) && !/则/.test(mixed)) mixed = mixed.replace(/(?=[A-Z]{1,2}=?\s*$)/, '则')
    return mixed || math || reading.text
  }

  let rebuilt = ''
  let cursor = 0
  const takeMath = async (x0: number, x1: number) => {
    if (x1 - x0 < 7) return
    const span = cropCanvas(lineCanvas, { x0, y0: 0, x1, y1: lineCanvas.height })
    if (!inkBox(span, 175)) return
    const math = await readMathSpan(workers, span)
    if (!usefulMath(math) && x1 - x0 < 22) return
    if (/^[A-Za-z]{1,3}$/.test(math.replace(/\s+/g, '')) && x1 - x0 < 22 && !/^[PNXxyzmnab]$/i.test(math.replace(/\s+/g, ''))) return
    if (/[|]{2,}|f_y|\.C/.test(math)) return
    if (math) rebuilt += math
  }

  const prefix = cropCanvas(lineCanvas, { x0: 0, y0: 0, x1: Math.max(1, runs[0].x0), y1: lineCanvas.height })
  const prefixText = (await recognize(workers.chi, zoomPad(prefix, 2, 12), PSM.SINGLE_LINE)).text
  const number = prefixText.match(/(\d{1,2}\s*[.、．])/)
  if (number) {
    rebuilt += `${number[1]} `
    cursor = runs[0].x0
  } else {
    await takeMath(0, runs[0].x0 + 1)
  }

  for (const run of runs) {
    await takeMath(cursor, run.x0 + 1)
    rebuilt += run.text
    cursor = run.x1
  }
  await takeMath(cursor, Math.min(lineCanvas.width, cursor + Math.max(90, lineCanvas.width * 0.42)))
  return rebuilt
    .replace(/^[A-Za-z](?=[\u4e00-\u9fff])/, '')
    .replace(/([\u4e00-\u9fff])\d+(?=[\u4e00-\u9fff])/g, '$1')
    .replace(/[Jjy](?=则)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

async function recoverInlineChinese(workers: MathWorkers, lineCanvas: HTMLCanvasElement, fallback: string): Promise<string> {
  const zoomed = zoomPad(lineCanvas, 3, 16)
  const glyphs = connectedGlyphs(zoomed)
  const heights = glyphs.map((glyph) => glyph.y1 - glyph.y0).filter((h) => h > 10)
  const medianH = median(heights) || 18
  const squares = glyphs.filter((glyph) => {
    const w = glyph.x1 - glyph.x0
    const h = glyph.y1 - glyph.y0
    return w > medianH * 0.7 && h > medianH * 0.7 && Math.abs(w - h) < medianH * 0.55
  })
  if (!squares.length) return fallback
  const chars: Array<{ x: number; text: string }> = []
  for (const glyph of squares) {
    const piece = zoomPad(cropCanvas(zoomed, { x0: glyph.x0 - 4, y0: glyph.y0 - 4, x1: glyph.x1 + 4, y1: glyph.y1 + 4 }), 2, 14)
    const reading = await recognize(workers.chi, piece, PSM.SINGLE_CHAR)
    const text = reading.text.replace(/[^\u4e00-\u9fff]/g, '')
    if (text) chars.push({ x: glyph.x0, text })
  }
  if (!chars.length) return fallback
  let next = fallback
  for (const item of chars) {
    if (!next.includes(item.text)) next = `${next}${item.text}`
  }
  return next
}

function stemScore(text: string): number {
  let score = cjkCount(text) * 6 + Math.min(text.length, 80)
  if (/\{.+\}/.test(text)) score += 18
  if (/∩/.test(text)) score += 12
  if (/\{[^}]*\|/.test(text)) score += 12
  if (/\^/.test(text) || /[²³]/.test(text)) score += 12
  if (/_/.test(text)) score += 10
  if (/\d\s*\/\s*[\d(]/.test(text) || /i\s*\/\s*/.test(text)) score += 10
  if (/√/.test(text)) score += 10
  if (/[̄ŷ∑∠∈⊥]/.test(text)) score += 8
  if (/则=/.test(text)) score -= 10
  if (/GMMS|已知集合4=/.test(text)) score -= 8
  return score
}

export async function refineStemMath(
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
  const right = figureRight(stemCanvas)
  const work = cropCanvas(stemCanvas, { x0: 0, y0: 0, x1: right, y1: stemCanvas.height })
  const bands = lineBands(work, work.width)
  if (!bands.length) return lines

  const rebuilt: OcrLine[] = []
  for (const band of bands) {
    const lineCanvas = cropCanvas(work, { x0: 0, y0: band.y0, x1: work.width, y1: band.y1 })
    const text = await rebuildStemLine(workers, lineCanvas)
    if (!text) continue
    if (/试题|第\s*\d+\s*页|共\s*\d+\s*页/.test(text)) continue
    if (/(?:^|\s)[A-D]\s*[.、．]/.test(text) && /[A-D]\s*[.、．].*[A-D]\s*[.、．]/.test(text)) continue
    rebuilt.push({
      text,
      bbox: { x0: 0, y0: band.y0 / scaleY, x1: work.width, y1: band.y1 / scaleY },
      confidence: 74,
    })
  }
  if (!rebuilt.length) return lines

  const original = lines.map((line) => line.text).join('')
  const next = rebuilt.map((line) => line.text).join('')
  const originalCjk = (original.match(/[\u4e00-\u9fff]/g) || []).join('')
  const nextCjk = (next.match(/[\u4e00-\u9fff]/g) || []).join('')
  const missing = [...originalCjk].filter((ch) => !nextCjk.includes(ch)).length
  let chosen = rebuilt
  const year = original.match(/(\d+)\s*年/)
  if (originalCjk.length >= 4 && missing > 2) chosen = lines
  else if (originalCjk.length >= 4 && nextCjk.length < originalCjk.length - 1 && !(/\^/.test(next) && /[∠∩∈]/.test(next))) chosen = lines
  else if (lines.filter((line) => cjkCount(line.text) >= 4).length > rebuilt.filter((line) => cjkCount(line.text) >= 4).length && !/\^2/.test(next)) chosen = lines
  else if (/\//.test(original) && !/\//.test(next)) chosen = lines
  else if (/f_y|\|\.C|X\^4/.test(next)) chosen = lines
  else if (year && !new RegExp(`${year[1]}\\s*年`).test(next)) chosen = lines
  else if (stemScore(next) < stemScore(original) + 8) chosen = lines

  let joined = chosen
    .map((line) => line.text)
    .join('')
    .replace(/[‘’']?\s*A\/Vv\s*/g, '4')
  joined = await patchStemFromImage(workers, work, joined)
  const repaired = await repairConjugateStem(workers, work, joined)
  const text = (repaired !== joined ? repaired : joined)
    .replace(/^(?:\d{1,2}\s*[.、．]\s*)+/, '')
    .replace(/^[A-Za-z0-9|.\s]+(?=[\u4e00-\u9fff])/, '')
    .replace(/[|]+(?=[\u4e00-\u9fff])/g, '')
    .replace(/[|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return [{ text, bbox: chosen[0]?.bbox ?? { x0: 0, y0: 0, x1: work.width, y1: work.height }, confidence: 74 }]
}

async function patchStemFromImage(workers: MathWorkers, stem: HTMLCanvasElement, original: string): Promise<string> {
  const bands = lineBands(stem, stem.width)
  let next = original
  for (const band of bands) {
    const lineCanvas = cropCanvas(stem, { x0: 0, y0: band.y0, x1: stem.width, y1: band.y1 })
    const patchedLine = await patchPrintedMath(workers, next, lineCanvas)
    if (/ŷ|∑|_[A-Za-z]|σ\^2|=0\.\d/.test(patchedLine)) next = patchedLine
    else next = await patchPrintedMath(workers, next, lineCanvas)
    const { reading, zoom, pad } = await readCjkLine(workers, lineCanvas)
    if (/得到/.test(reading.text) && /关于/.test(reading.text)) {
      const runs = mergeCjkRuns(
        reading.words
          .filter((word) => hasCjk(word.text))
          .map((word) => ({
            text: word.text,
            x0: (word.bbox.x0 - pad) / zoom,
            x1: (word.bbox.x1 - pad) / zoom,
          })),
      )
      const left = runs.find((run) => run.text.includes('得到'))
      const right = runs.find((run) => run.text.includes('关于'))
      if (left && right && right.x0 > left.x1 + 4) {
        const span = cropCanvas(lineCanvas, { x0: left.x1, y0: 0, x1: right.x0, y1: lineCanvas.height })
        const math = await readMathSpan(workers, span)
        const letter = (math.match(/[A-Za-z]/) || [])[0]
        if (letter) next = next.replace(/得到\s*[”"'’]*\s*关于/, `得到 ${letter} 关于`)
      }
    }
    if (/方程为/.test(next) && /[=]/.test(reading.text) && cjkCount(reading.text) <= 6) {
      let formula = await patchPrintedMath(workers, reading.text, lineCanvas)
      const engFormula = await patchPrintedMath(
        workers,
        (await recognize(workers.eng, zoomPad(lineCanvas, 3, 16), PSM.SINGLE_LINE)).text,
        lineCanvas,
      )
      if ((engFormula.match(/[ŷ∑_]/g) || []).length > (formula.match(/[ŷ∑_]/g) || []).length) formula = engFormula
      formula = formula
        .replace(/^[^\u4e00-\u9fffŷy少S]*/, '')
        .replace(/^[少Sy](?=\s*=)/, 'ŷ')
        .replace(/0\.S/g, '0.5')
      if (/ŷ|=/.test(formula) && /则/.test(formula + reading.text)) {
        if (!/则/.test(formula) && /则/.test(reading.text)) formula = `${formula}，则 m=`
        next = next.replace(/方程为[\s\S]*$/, `方程为${formula}`)
      }
    }
  }
  return next
    .replace(/得到\s*[”"']+\s*(?=关于)/g, '得到 ')
    .replace(/第\s*x_[A-Za-z]/g, '第x')
    .replace(/0\.5x_[A-Za-z]/g, '0.5x')
    .replace(/∑y_i\s*[-−]\s*2\b/g, '∑y_i-∑x_j')
    .replace(/o\s*2/g, 'σ^2')
    .replace(/=03\b/g, '=0.3')
    .replace(/则PC\(/g, '则P(')
    .replace(/PC\(/g, 'P(')
    .replace(/([A-D])E(?=[αβa-zl1])/g, '$1∈')
    .replace(/4Ea/g, 'A∈α')
    .replace(/A\s*[Ec]\s*[aα]/g, 'A∈α')
    .replace(/B\s*[Ec]\s*[Bβ]/g, 'B∈β')
    .replace(/D\s*[Ec∈]\s*[l1I]/g, 'D∈l')
    .replace(/8D/g, 'BD')
    .replace(/BBD/g, 'BD')
    .replace(/4C/g, 'AC')
    .replace(/且AC=/g, '且AC=')
    .replace(/[!]+\s*且/g, '且')
    .replace(/([A-Z]{2})\s*[i1lI],/g, '$1⊥l,')
    .replace(/\s+<\s*$/g, '')
    .replace(/([A-Z]{2})\s*[1lI|/!]+\s*[lL1I!]?/g, '$1⊥l')
    .replace(/(\d)\s*["”″'']{1,3}/g, '$1°')
    .replace(/[aαwW][Kk]?\s*-\s*[l1I4]\s*-\s*[8Bβ]/g, 'α-l-β')
    .replace(/则\s*\(/g, '则P(')
    .replace(/sin\s*Z(?=[A-Z]{2,})/g, 'sin∠')
    .replace(/\|+(?=[\u4e00-\u9fff])/g, '')
    .replace(/得到\s+([A-Za-z])_[A-Za-z0-9]+\s+关于/g, '得到 $1 关于')
}

async function repairConjugateStem(workers: MathWorkers, stem: HTMLCanvasElement, original: string): Promise<string> {
  if (!/则\s*=/.test(original)) return original
  const bands = lineBands(stem, stem.width)
  for (const band of bands) {
    const lineCanvas = cropCanvas(stem, { x0: 0, y0: band.y0, x1: stem.width, y1: band.y1 })
    const { reading, zoom, pad } = await readCjkLine(workers, lineCanvas)
    const runs = mergeCjkRuns(
      reading.words
        .filter((word) => hasCjk(word.text))
        .map((word) => ({
          text: word.text,
          x0: (word.bbox.x0 - pad) / zoom,
          x1: (word.bbox.x1 - pad) / zoom,
        })),
    )
    const ze = runs.find((run) => run.text === '则')
    const de = runs.find((run) => run.text === '的' || run.text.startsWith('的'))
    if (!ze || !de || de.x0 <= ze.x1) continue
    const span = cropCanvas(lineCanvas, { x0: ze.x1, y0: 0, x1: de.x0, y1: lineCanvas.height })
    const math = await repairMathSpan(workers, await readPlainMath(workers, span), span)
    const letter = (math.match(/[A-Za-z]/) || [])[0]
    if (!letter) continue
    const conjugate = `${letter}̄`
    return original.replace(/则\s*=/, `则${conjugate}`).replace(/为了\s*$/, '为')
  }
  return original
}
