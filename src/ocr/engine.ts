import { createWorker, PSM, type Worker } from 'tesseract.js'
import { clampCrop, detectQuestionRegion } from './detect'
import { findQuestionBand } from './filter'
import type { CropRect, OcrLine, OcrPage, OcrWord } from './model'
import { locateQuestionRegions } from './parse'
import { cropBlob, preprocessImage } from './preprocess'

export interface OcrProgress {
  status: string
  progress: number
  imageIndex: number
  imageCount: number
}

let workerPromise: Promise<Worker> | null = null

function assetBase(): string {
  return import.meta.env.BASE_URL
}

async function getWorker(onProgress?: (progress: OcrProgress) => void, imageIndex = 0, imageCount = 1) {
  if (!workerPromise) {
    const base = assetBase()
    workerPromise = createWorker(['chi_sim', 'eng'], 1, {
      workerPath: `${base}tesseract/worker.min.js`,
      corePath: `${base}tesseract`,
      langPath: `${base}tessdata`,
      gzip: false,
      workerBlobURL: false,
      logger: (message) => {
        onProgress?.({
          status: message.status,
          progress: message.progress ?? 0,
          imageIndex,
          imageCount,
        })
      },
    }).then(async (worker) => {
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
        preserve_interword_spaces: '1',
      })
      return worker
    })
  }
  return workerPromise
}

function collectLines(data: {
  lines?: Array<{ text: string; bbox: { x0: number; y0: number; x1: number; y1: number }; confidence: number }>
  blocks?: Array<{
    paragraphs?: Array<{
      lines?: Array<{ text: string; bbox: { x0: number; y0: number; x1: number; y1: number }; confidence: number }>
    }>
  }> | null
}): OcrLine[] {
  if (data.lines?.length) {
    return data.lines.map((line) => ({
      text: line.text,
      bbox: line.bbox,
      confidence: line.confidence,
    }))
  }
  const lines: OcrLine[] = []
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        lines.push({ text: line.text, bbox: line.bbox, confidence: line.confidence })
      }
    }
  }
  return lines
}

async function ocrBlob(worker: Worker, blob: Blob): Promise<{
  lines: OcrLine[]
  words: OcrWord[]
  text: string
  confidence: number
  width: number
  height: number
  previewUrl: string
  originalUrl: string
  blob: Blob
}> {
  const prepared = await preprocessImage(blob, undefined, false)
  await worker.setParameters({
    tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
    preserve_interword_spaces: '1',
  })
  const result = await worker.recognize(prepared.blob, {}, { text: true, blocks: true })
  return {
    lines: collectLines(result.data),
    words: (result.data.words ?? []).map((word) => ({
      text: word.text,
      bbox: word.bbox,
      confidence: word.confidence,
    })),
    text: result.data.text || '',
    confidence: (result.data.confidence ?? 0) / 100,
    width: prepared.width,
    height: prepared.height,
    previewUrl: prepared.dataUrl,
    originalUrl: prepared.originalUrl,
    blob: prepared.blob,
  }
}

async function blobFromUrl(url: string): Promise<Blob> {
  const response = await fetch(url)
  return response.blob()
}

function optionLetterWord(text: string): boolean {
  return /^(?:[A-Da-d]|[Pp]|Cc)(?:\s*[.、．,，)）])?$/.test(text.trim())
}

function looksLikeFractionOptions(_lines: OcrLine[], words: OcrWord[] = []): boolean {
  const dens = words.filter((word) => /^[0-9]{1,2}$/.test(word.text.trim()))
  if (dens.length < 3) return false
  const denYs = dens.map((word) => (word.bbox.y0 + word.bbox.y1) / 2).sort((a, b) => a - b)
  if (denYs[denYs.length - 1] - denYs[0] >= 28) return false
  return words.some(
    (word) =>
      word.bbox.y1 < denYs[0] - 2 &&
      (/^(?:[A-Da-d]|[Pp]|Cc)(?:\s*[.、．,，)）])?$/.test(word.text.trim()) || numeratorScore(word.text, word.confidence) > 0),
  )
}

function optionBody(text: string): string {
  return text
    .replace(/^(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）:：]?\s*/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function optionLooksGarbled(text: string): boolean {
  const body = optionBody(text)
  if (!body) return true
  if (/^[=+\-−_~.|“”"'’]+$/.test(body)) return true
  if (/[=<>]/.test(body)) return true
  if (/[上下人了]/.test(body) && body.length <= 8) return true
  if (/^[A-Za-z]$/.test(body)) return true
  if (/(?:^|\s)(?:[A-Da-d]|[Pp])\s*[.、．,，)）]/.test(body)) return true
  if (/[A-Za-z]{2,}\d|\d[A-Za-z]{2,}/.test(body) && !/^[+\-−]?\d*[A-Za-z]?\d*(?:\/\d+)?$/.test(body.replace(/\s+/g, ''))) return true
  return false
}

function optionQuality(text: string): number {
  const body = optionBody(text)
  if (!body) return 0
  if (optionLooksGarbled(body)) return 1
  let score = 4
  if (/\d/.test(body)) score += 2
  if (/\//.test(body)) score += 2
  if (/√/.test(body)) score += 1
  if (/^\{.+\}$/.test(body.replace(/\s+/g, ''))) score += 2
  if (/^[A-Za-z]{2,}$/.test(body)) score += 2
  if (body.length > 28) score -= 2
  if (/[人了上下二]/.test(body) && /\//.test(body)) score -= 2
  if (/[=<>]/.test(body)) score -= 3
  if (/[+\-−]/.test(body) && /[A-Za-z]/.test(body) && !/^[+\-−]/.test(body)) score -= 3
  return score
}

function numeratorScore(text: string, confidence: number): number {
  const cleaned = text.replace(/\s+/g, '')
  if (!cleaned || /^[=+\-−<>_~.|]+$/.test(cleaned)) return -1
  if (/^(人|了|下|二)$/.test(cleaned)) return -1
  let score = confidence
  if (/\d/.test(cleaned)) score += 25
  if (/[A-Za-z]/.test(cleaned)) score += 8
  if (cleaned.length <= 4) score += 6
  if (/^[0-9]+[A-Za-z]?$/.test(cleaned) || /^[0-9]*[A-Za-z][0-9]*$/.test(cleaned)) score += 10
  return score
}

function hasLeadingMinus(data: Uint8ClampedArray, width: number, height: number, box: OcrWord['bbox']): boolean {
  const yMid = Math.round((box.y0 + box.y1) / 2)
  const x0 = Math.max(0, Math.round(box.x0 - 28))
  const x1 = Math.max(0, Math.round(box.x0 - 3))
  if (x1 - x0 < 6) return false
  for (let y = Math.max(1, yMid - 3); y <= Math.min(height - 2, yMid + 3); y += 1) {
    let run = 0
    let best = 0
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4
      const dark = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 150
      run = dark ? run + 1 : 0
      if (run > best) best = run
    }
    if (best >= 6 && best <= 22) return true
  }
  return false
}

async function assembleFractionOptions(
  worker: Worker,
  crop: Blob,
  words: OcrWord[],
  width: number,
  height: number,
): Promise<OcrLine[]> {
  const image = await createImageBitmap(crop)
  const scaleX = image.width / Math.max(1, width)
  const scaleY = image.height / Math.max(1, height)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    image.close()
    return []
  }
  ctx.drawImage(image, 0, 0)
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height)

  const bandTop = Math.round(height * 0.42)
  const bandCanvas = document.createElement('canvas')
  bandCanvas.width = canvas.width
  bandCanvas.height = Math.max(1, canvas.height - Math.round(bandTop * scaleY))
  const bandCtx = bandCanvas.getContext('2d')
  if (!bandCtx) {
    image.close()
    return []
  }
  bandCtx.drawImage(canvas, 0, Math.round(bandTop * scaleY), canvas.width, bandCanvas.height, 0, 0, bandCanvas.width, bandCanvas.height)
  const bandBlob = await new Promise<Blob>((resolve, reject) => {
    bandCanvas.toBlob((value) => (value ? resolve(value) : reject(new Error('选项区域截图失败'))), 'image/png')
  })

  const extraWords: OcrWord[] = []
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' })
    const band = await worker.recognize(bandBlob, {}, { text: true, blocks: true })
    for (const word of band.data.words ?? []) {
      extraWords.push({
        text: word.text,
        confidence: word.confidence,
        bbox: {
          x0: word.bbox.x0 / scaleX,
          y0: word.bbox.y0 / scaleY + bandTop,
          x1: word.bbox.x1 / scaleX,
          y1: word.bbox.y1 / scaleY + bandTop,
        },
      })
    }
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: '1' })
    const sparse = await worker.recognize(bandBlob, {}, { text: true, blocks: true })
    for (const word of sparse.data.words ?? []) {
      extraWords.push({
        text: word.text,
        confidence: word.confidence,
        bbox: {
          x0: word.bbox.x0 / scaleX,
          y0: word.bbox.y0 / scaleY + bandTop,
          x1: word.bbox.x1 / scaleX,
          y1: word.bbox.y1 / scaleY + bandTop,
        },
      })
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' })
  }

  const all = [...words, ...extraWords]
  const lower = all.filter((word) => word.bbox.y0 > height * 0.38)
  const dens = lower.filter((word) => /^[0-9]{1,2}$/.test(word.text.trim()))
  if (dens.length < 3) {
    image.close()
    return []
  }
  const denY = dens.map((word) => (word.bbox.y0 + word.bbox.y1) / 2).sort((a, b) => a - b)[Math.floor(dens.length / 2)]
  const denBand = dens.filter((word) => Math.abs((word.bbox.y0 + word.bbox.y1) / 2 - denY) < height * 0.08)
  const letters = lower
    .filter((word) => optionLetterWord(word.text) && word.bbox.y1 < denY + 4)
    .sort((a, b) => a.bbox.x0 - b.bbox.x0)
  const uniqueLetters: OcrWord[] = []
  for (const word of letters) {
    if (!uniqueLetters.some((item) => Math.abs(item.bbox.x0 - word.bbox.x0) < width * 0.08)) uniqueLetters.push(word)
  }

  const numWords = lower.filter((word) => {
    const mid = (word.bbox.y0 + word.bbox.y1) / 2
    if (mid >= denY - 2) return false
    if (optionLetterWord(word.text)) return false
    return numeratorScore(word.text, word.confidence) > 0
  })

  const centers =
    uniqueLetters.length >= 3
      ? uniqueLetters.slice(0, 4).map((word) => word.bbox.x1 + 18)
      : [...numWords].sort((a, b) => a.bbox.x0 - b.bbox.x0).map((word) => (word.bbox.x0 + word.bbox.x1) / 2)
  const uniqueCenters: number[] = []
  for (const center of centers) {
    if (!uniqueCenters.some((item) => Math.abs(item - center) < width * 0.1)) uniqueCenters.push(center)
  }
  if (uniqueCenters.length < 3) {
    image.close()
    return []
  }

  const lines: OcrLine[] = []
  for (let i = 0; i < Math.min(4, uniqueCenters.length); i += 1) {
    const left = i === 0 ? 0 : (uniqueCenters[i - 1] + uniqueCenters[i]) / 2
    const right = i + 1 < uniqueCenters.length ? (uniqueCenters[i] + uniqueCenters[i + 1]) / 2 : width
    const candidates = numWords.filter((word) => {
      const mid = (word.bbox.x0 + word.bbox.x1) / 2
      return mid >= left && mid < right
    })
    const best = candidates.sort((a, b) => numeratorScore(b.text, b.confidence) - numeratorScore(a.text, a.confidence))[0]
    const den = denBand
      .filter((word) => {
        const mid = (word.bbox.x0 + word.bbox.x1) / 2
        return mid >= left && mid < right
      })
      .sort((a, b) => b.confidence - a.confidence)[0]
    if (!best && !den) continue
    const numTop = Math.max(0, (best?.bbox.y0 ?? denY - height * 0.12) - 4)
    const numBottom = Math.max(numTop + 4, denY - 4)
    const reread = await rereadCanvasRegion(
      worker,
      canvas,
      Math.round(left * scaleX),
      Math.round(numTop * scaleY),
      Math.round((right - left) * scaleX),
      Math.round((numBottom - numTop) * scaleY),
      '0123456789iIl-+−=√vV',
    )
    let numerator = (best?.text || reread).replace(/\s+/g, '')
    if (reread && (numeratorScore(reread, 80) > numeratorScore(numerator, best?.confidence ?? 0) || /^(上|人|了|=+)$/.test(numerator))) {
      numerator = reread.replace(/\s+/g, '')
    }
    numerator = numerator.replace(/^=+/, '-').replace(/l/g, '1')
    numerator = restoreRadicalNumerator(
      numerator,
      hasRadicalInk(pixels.data, canvas.width, canvas.height, {
        x0: left * scaleX,
        y0: numTop * scaleY,
        x1: right * scaleX,
        y1: numBottom * scaleY,
      }),
    )
    if (!numerator) continue
    const scaledBox = {
      x0: (best?.bbox.x0 ?? left + 12) * scaleX,
      y0: (best?.bbox.y0 ?? numTop) * scaleY,
      x1: (best?.bbox.x1 ?? left + 28) * scaleX,
      y1: (best?.bbox.y1 ?? numBottom) * scaleY,
    }
    const minus = hasLeadingMinus(pixels.data, canvas.width, canvas.height, scaledBox)
    const body = `${minus ? '-' : ''}${numerator}${den ? `/${den.text.trim()}` : ''}`
    lines.push({
      text: `${String.fromCharCode(65 + i)}. ${body}`,
      bbox: { x0: left, y0: best.bbox.y0, x1: right, y1: den?.bbox.y1 ?? best.bbox.y1 },
      confidence: best.confidence,
    })
  }
  image.close()
  return lines
}

async function rereadCanvasRegion(
  worker: Worker,
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
  whitelist = '',
): Promise<string> {
  const sx = Math.max(0, Math.round(x))
  const sy = Math.max(0, Math.round(y))
  const sw = Math.max(1, Math.min(canvas.width - sx, Math.round(width)))
  const sh = Math.max(1, Math.min(canvas.height - sy, Math.round(height)))
  const zoom = 3
  const pad = 10
  const out = document.createElement('canvas')
  out.width = sw * zoom + pad * 2
  out.height = sh * zoom + pad * 2
  const ctx = out.getContext('2d')
  if (!ctx) return ''
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(canvas, sx, sy, sw, sh, pad, pad, sw * zoom, sh * zoom)
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_LINE,
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: whitelist,
    })
    const result = await worker.recognize(await canvasToPng(out), {}, { text: true, blocks: true })
    return cleanOptionOcr(result.data.text || '').replace(/^(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]?\s*/, '')
  } finally {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      preserve_interword_spaces: '1',
      tessedit_char_whitelist: '',
    })
  }
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('选项区域截图失败'))), 'image/png')
  })
}

function hasRadicalInk(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  box: { x0: number; y0: number; x1: number; y1: number },
): boolean {
  const x0 = Math.max(0, Math.round(box.x0))
  const x1 = Math.min(width - 1, Math.round(box.x1))
  const y0 = Math.max(0, Math.round(box.y0))
  const y1 = Math.min(height - 1, Math.round(box.y1))
  if (x1 - x0 < 8 || y1 - y0 < 8) return false
  const midX = x0 + Math.round((x1 - x0) * 0.42)
  let leftInk = 0
  let leftCount = 0
  let rise = 0
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= midX; x += 1) {
      leftCount += 1
      const i = (y * width + x) * 4
      if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 150) leftInk += 1
    }
  }
  for (let x = x0; x <= midX; x += 1) {
    let dark = 0
    for (let y = y0; y <= y1; y += 1) {
      const i = (y * width + x) * 4
      if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 150) dark += 1
    }
    if (dark >= Math.max(3, (y1 - y0) * 0.28)) rise += 1
  }
  return leftCount > 0 && leftInk / leftCount > 0.08 && rise >= 3
}

function restoreRadicalNumerator(text: string, radical: boolean): string {
  const compact = text.replace(/\s+/g, '')
  if (!compact) return text
  if (/2[vV√]5/.test(compact) || compact === '2√5') return '2√5'
  if (/^[vV√s]{1,2}5$/.test(compact) || compact === 'vs' || compact === 'v5' || compact === '√5') return '√5'
  if (radical && compact === '5') return '√5'
  if (radical && compact === '25') return '2√5'
  return compact.replace(/[vV](?=5)/g, '√')
}

function cleanOptionOcr(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[|]/g, '')
    .replace(/^[.\s]+/, '')
    .replace(/(?:选项\s*[A-D])$/g, '')
    .trim()
}

async function recognizeOptionColumns(
  worker: Worker,
  crop: Blob,
  words: OcrWord[],
  lines: OcrLine[],
  width: number,
  height: number,
): Promise<OcrLine[]> {
  const image = await createImageBitmap(crop)
  const scaleX = image.width / Math.max(1, width)
  const scaleY = image.height / Math.max(1, height)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    image.close()
    return []
  }
  ctx.drawImage(image, 0, 0)

  const letterWords = [...words]
    .filter((word) => optionLetterWord(word.text) && word.bbox.y0 > height * 0.28)
    .sort((a, b) => a.bbox.x0 - b.bbox.x0)
  const uniqueLetters: OcrWord[] = []
  for (const word of letterWords) {
    if (!uniqueLetters.some((item) => Math.abs(item.bbox.x0 - word.bbox.x0) < width * 0.08)) uniqueLetters.push(word)
  }

  let bandTop = height * 0.45
  let bandBottom = height
  if (uniqueLetters.length >= 3) {
    bandTop = Math.max(0, Math.min(...uniqueLetters.map((word) => word.bbox.y0)) - height * 0.04)
    bandBottom = Math.min(height, Math.max(...uniqueLetters.map((word) => word.bbox.y1)) + height * 0.16)
  } else {
    const optionLines = lines.filter((line) => /(?:^|\s)(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]/.test(line.text))
    if (optionLines.length) {
      bandTop = Math.max(0, Math.min(...optionLines.map((line) => line.bbox.y0)) - height * 0.03)
      bandBottom = Math.min(height, Math.max(...optionLines.map((line) => line.bbox.y1)) + height * 0.12)
    }
  }

  const bandCanvas = document.createElement('canvas')
  const sx = 0
  const sy = Math.round(bandTop * scaleY)
  bandCanvas.width = canvas.width
  bandCanvas.height = Math.max(1, Math.round((bandBottom - bandTop) * scaleY))
  const bandCtx = bandCanvas.getContext('2d')
  if (!bandCtx) {
    image.close()
    return []
  }
  bandCtx.drawImage(canvas, sx, sy, canvas.width, bandCanvas.height, 0, 0, bandCanvas.width, bandCanvas.height)

  const extraWords: OcrWord[] = []
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, preserve_interword_spaces: '1' })
    const sparse = await worker.recognize(await canvasToPng(bandCanvas), {}, { text: true, blocks: true })
    for (const word of sparse.data.words ?? []) {
      extraWords.push({
        text: word.text,
        confidence: word.confidence,
        bbox: {
          x0: word.bbox.x0 / scaleX,
          y0: word.bbox.y0 / scaleY + bandTop,
          x1: word.bbox.x1 / scaleX,
          y1: word.bbox.y1 / scaleY + bandTop,
        },
      })
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' })
  }

  const letters = [...uniqueLetters, ...extraWords.filter((word) => optionLetterWord(word.text))]
    .sort((a, b) => a.bbox.x0 - b.bbox.x0)
  const marks: OcrWord[] = []
  for (const word of letters) {
    if (!marks.some((item) => Math.abs(item.bbox.x0 - word.bbox.x0) < width * 0.08)) marks.push(word)
  }
  if (marks.length < 3) {
    image.close()
    return []
  }

  const used = marks.slice(0, 4)
  const result: OcrLine[] = []
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, preserve_interword_spaces: '1' })
    for (let i = 0; i < used.length; i += 1) {
      const left = Math.max(0, used[i].bbox.x0 - 6)
      const right = i + 1 < used.length ? Math.max(left + 8, used[i + 1].bbox.x0 - 4) : width
      const top = Math.max(0, bandTop)
      const bottom = Math.min(height, bandBottom)
      const col = document.createElement('canvas')
      const pad = 8
      const srcX = Math.round(left * scaleX)
      const srcY = Math.round(top * scaleY)
      const srcW = Math.max(1, Math.round((right - left) * scaleX))
      const srcH = Math.max(1, Math.round((bottom - top) * scaleY))
      const zoom = srcW < 220 ? 3 : 2
      col.width = srcW * zoom + pad * 2
      col.height = srcH * zoom + pad * 2
      const colCtx = col.getContext('2d')
      if (!colCtx) continue
      colCtx.fillStyle = '#fff'
      colCtx.fillRect(0, 0, col.width, col.height)
      colCtx.imageSmoothingEnabled = false
      colCtx.drawImage(canvas, srcX, srcY, srcW, srcH, pad, pad, srcW * zoom, srcH * zoom)
      const recognized = await worker.recognize(await canvasToPng(col), {}, { text: true, blocks: true })
      let body = cleanOptionOcr(recognized.data.text || '').replace(/^(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]?\s*/, '')
      body = body.replace(/\s+/g, ' ').trim()
      if (!body) continue
      result.push({
        text: `${String.fromCharCode(65 + i)}. ${body}`,
        bbox: { x0: left, y0: top, x1: right, y1: bottom },
        confidence: 80,
      })
    }
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' })
    image.close()
  }
  return result
}

function mergeOptionLines(lines: OcrLine[], options: OcrLine[]): OcrLine[] {
  if (options.length < 3) return lines
  const optionTop = Math.min(...options.map((line) => line.bbox.y0))
  const kept = lines.filter((line) => {
    const text = line.text.trim()
    if (/^(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]/.test(text)) return false
    if (line.bbox.y0 >= optionTop - 4 && /^[\d\s.]+$/.test(text)) return false
    return true
  })
  const current = ['A', 'B', 'C', 'D'].map((letter) => {
    for (const line of lines) {
      const text = line.text.replace(/\s+/g, ' ').trim()
      const inline = [...text.matchAll(/(?:^|\s)([A-Da-dPp]|Cc)\s*[.、．,，)）]\s*([^]*?)(?=(?:\s(?:[A-Da-dPp]|Cc)\s*[.、．,，)）])|$)/g)]
      for (const match of inline) {
        const key = match[1].toUpperCase() === 'P' || match[1] === 'Cc' ? (match[1] === 'Cc' ? 'C' : 'D') : match[1].toUpperCase()
        if (key === letter && match[2].trim()) return match[2].trim()
      }
      if (text.toUpperCase().startsWith(`${letter}.`) || text.toUpperCase().startsWith(`${letter} `) || text.toUpperCase().startsWith(`${letter}、`)) {
        return optionBody(text)
      }
    }
    return ''
  })
  const next = ['A', 'B', 'C', 'D'].map((letter, index) => {
    const incoming = options.find((line) => line.text.trim().toUpperCase().startsWith(`${letter}.`)) ?? options[index]
    const body = incoming ? optionBody(incoming.text) : ''
    const previous = current[index] || ''
    const incomingBetter =
      !previous ||
      optionLooksGarbled(previous) ||
      (/^\d{2}$/.test(previous) && /^\d\.\d$/.test(body)) ||
      optionQuality(body) >= optionQuality(previous) + 2
    const chosen = incomingBetter && optionQuality(body) >= optionQuality(previous) ? body || previous : previous || body
    return {
      text: `${letter}. ${chosen}`.trim(),
      bbox: incoming?.bbox ?? { x0: 0, y0: optionTop, x1: 100, y1: optionTop + 16 },
      confidence: incoming?.confidence ?? 70,
    }
  })
  const filled = next.filter((line) => optionBody(line.text)).length
  const previousFilled = current.filter(Boolean).length
  const nextScore = next.reduce((sum, line) => sum + optionQuality(line.text), 0)
  const previousScore = current.reduce((sum, text) => sum + optionQuality(text), 0)
  if (filled < previousFilled && nextScore <= previousScore) return lines
  if (nextScore < previousScore) return lines
  return [...kept, ...next.filter((line) => optionBody(line.text))]
}

export interface QuestionSlice {
  region: CropRect
  page: OcrPage
  fallbackLines: OcrLine[]
}

export async function splitAndRecognizeQuestions(
  page: OcrPage,
  onProgress?: (progress: OcrProgress) => void,
  imageIndex = 0,
  imageCount = 1,
): Promise<QuestionSlice[]> {
  if (!page.previewUrl || page.width <= 0 || page.height <= 0) return []
  const located = locateQuestionRegions(page)
  if (located.length < 2) return []
  const worker = await getWorker(onProgress, imageIndex, imageCount)
  const preview = await blobFromUrl(page.previewUrl)
  const slices: QuestionSlice[] = []
  for (let i = 0; i < located.length; i += 1) {
    onProgress?.({ status: 'split', progress: (i + 0.2) / located.length, imageIndex, imageCount })
    const region = located[i].region
    const cropped = await cropBlob(preview, region)
    const recognized = await ocrBlob(worker, cropped)
    let lines = recognized.lines
    const fractionLike =
      looksLikeFractionOptions(lines, recognized.words) ||
      lines.some((line) => /(?:[上下人了=]\s*\/\s*\d|\d\s*\/\s*\d)/.test(line.text))
    if (fractionLike) {
      const refined = await assembleFractionOptions(worker, recognized.blob, recognized.words, recognized.width, recognized.height)
      if (refined.filter((line) => optionBody(line.text)).length >= 3) lines = mergeOptionLines(lines, refined)
    } else {
      const columns = await recognizeOptionColumns(worker, recognized.blob, recognized.words, lines, recognized.width, recognized.height)
      const columnBodies = columns.map((line) => optionBody(line.text))
      const columnsWeak = columnBodies.filter((text) => text && !optionLooksGarbled(text)).length < 3
      if (!columnsWeak && columns.filter((line) => optionBody(line.text)).length >= 3) {
        lines = mergeOptionLines(lines, columns)
      } else {
        const refined = await assembleFractionOptions(worker, recognized.blob, recognized.words, recognized.width, recognized.height)
        if (refined.filter((line) => optionBody(line.text)).length >= 3) lines = mergeOptionLines(lines, refined)
        else if (columns.filter((line) => optionBody(line.text)).length >= 3) lines = mergeOptionLines(lines, columns)
      }
    }
    slices.push({
      region,
      fallbackLines: located[i].lines,
      page: {
        fileName: page.fileName,
        originalUrl: page.originalUrl,
        previewUrl: recognized.previewUrl,
        width: recognized.width,
        height: recognized.height,
        lines,
        words: recognized.words,
        rawText: lines.map((line) => line.text).join('\n') || recognized.text,
        confidence: recognized.confidence,
      },
    })
  }
  return slices
}

async function refineCropWithOcr(
  worker: Worker,
  file: File,
  visual: CropRect,
): Promise<CropRect> {
  const image = await createImageBitmap(file)
  const fullW = image.width
  const fullH = image.height
  const safe = clampCrop(visual, fullW, fullH)
  image.close()
  const cropped = await cropBlob(file, safe)
  const located = await ocrBlob(worker, cropped)
  if (!/计算公式|您选择|正确答案|本人作答|全站作答|1\s*\/\s*80/.test(located.text)) return safe
  const band = findQuestionBand(located.lines, located.height)
  if (!band) return safe
  const bitmap = await createImageBitmap(cropped)
  const scaleY = bitmap.height / Math.max(1, located.height)
  bitmap.close()
  return clampCrop(
    {
      x: safe.x,
      y: safe.y + Math.max(0, band.y0 * scaleY),
      width: safe.width,
      height: Math.max(1, (band.y1 - band.y0) * scaleY),
    },
    fullW,
    fullH,
  )
}

export async function locateQuestionCrops(
  files: File[],
  onProgress?: (progress: OcrProgress) => void,
): Promise<CropRect[]> {
  const crops: CropRect[] = []
  let worker: Worker | null = null
  try {
    worker = await getWorker(onProgress, 0, files.length)
  } catch {
    worker = null
  }
  for (let i = 0; i < files.length; i += 1) {
    onProgress?.({ status: 'detect', progress: 0, imageIndex: i, imageCount: files.length })
    const visual = await detectQuestionRegion(files[i])
    if (!worker) {
      crops.push(visual)
      continue
    }
    try {
      crops.push(await refineCropWithOcr(worker, files[i], visual))
    } catch {
      crops.push(visual)
    }
    onProgress?.({ status: 'detect', progress: 1, imageIndex: i, imageCount: files.length })
  }
  return crops
}

export async function recognizeImages(
  files: File[],
  crops: Array<CropRect | undefined>,
  onProgress?: (progress: OcrProgress) => void,
): Promise<OcrPage[]> {
  const pages: OcrPage[] = []
  let worker: Worker | null = null
  try {
    worker = await getWorker(onProgress, 0, files.length)
  } catch (err) {
    const message = err instanceof Error ? err.message : '本地识别引擎启动失败'
    return files.map((file) => ({
      fileName: file.name,
      originalUrl: URL.createObjectURL(file),
      previewUrl: '',
      width: 0,
      height: 0,
      lines: [],
      rawText: '',
      confidence: 0,
      error: message,
    }))
  }

  if (!worker) return pages

  for (let i = 0; i < files.length; i += 1) {
    onProgress?.({ status: 'preprocess', progress: 0, imageIndex: i, imageCount: files.length })
    try {
      let region = crops[i]
      if (!region) {
        onProgress?.({ status: 'locate', progress: 0.1, imageIndex: i, imageCount: files.length })
        const visual = await detectQuestionRegion(files[i])
        region = await refineCropWithOcr(worker, files[i], visual)
      }
      const source = await cropBlob(files[i], region)
      const first = await ocrBlob(worker, source)
      let chosen = {
        ...first,
        originalUrl: URL.createObjectURL(files[i]),
      }

      const band = findQuestionBand(first.lines, first.height)
      const firstQuestionCount = (first.text.match(/(?:^|\n)\s*(?:[（(][^）)\n]{0,6}[）)]\s*)?\d{1,3}\s*[,，.、．)）]/g) || []).length
      const phoneLike = /计算公式|您选择|正确答案/.test(first.text)
      if (band && band.y0 > first.height * 0.04 && firstQuestionCount < 2 && phoneLike) {
        onProgress?.({ status: 'recrop', progress: 0.4, imageIndex: i, imageCount: files.length })
        const image = await createImageBitmap(source)
        const scaleY = image.height / first.height
        const crop: CropRect = {
          x: 0,
          y: Math.max(0, band.y0 * scaleY),
          width: image.width,
          height: Math.min(image.height, (band.y1 - band.y0) * scaleY),
        }
        image.close()
        const cropped = await cropBlob(source, crop)
        const second = await ocrBlob(worker, cropped)
        const secondLooksBetter =
          second.confidence >= first.confidence - 0.05 &&
          /计算公式|正确答案|您选择|[（(]|答案|(?:^|\n)\s*\d{1,3}\s*[.、．)）]/.test(second.text)
        if (secondLooksBetter) {
          chosen = {
            ...second,
            originalUrl: chosen.originalUrl,
          }
        }
      }

      pages.push({
        fileName: files[i].name,
        originalUrl: chosen.originalUrl,
        previewUrl: chosen.previewUrl,
        width: chosen.width,
        height: chosen.height,
        lines: chosen.lines,
        words: chosen.words,
        rawText: chosen.text,
        confidence: chosen.confidence,
      })
    } catch (err) {
      pages.push({
        fileName: files[i].name,
        originalUrl: URL.createObjectURL(files[i]),
        previewUrl: '',
        width: 0,
        height: 0,
        lines: [],
        rawText: '',
        confidence: 0,
        error: err instanceof Error ? err.message : '这张图片识别失败',
      })
    }
    onProgress?.({ status: 'recognized', progress: 1, imageIndex: i, imageCount: files.length })
  }
  return pages
}

export async function terminateOcr(): Promise<void> {
  if (!workerPromise) return
  const worker = await workerPromise
  await worker.terminate()
  workerPromise = null
}
