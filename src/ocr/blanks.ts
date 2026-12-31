import type { CropRect, OcrWord } from './model'

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法读取题目图像'))
    image.src = url
  })
}

function isDark(data: Uint8ClampedArray, width: number, x: number, y: number): boolean {
  const i = (y * width + x) * 4
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 150
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function insertBlankBetween(stem: string, left: string, right: string): string | null {
  const leftToken = left.replace(/[^\w']/g, '')
  const rightToken = right.replace(/[^\w']/g, '')
  if (!leftToken || !rightToken) return null
  const pattern = new RegExp(`(${escapeRegExp(leftToken)})(\\s+)(${escapeRegExp(rightToken)})`, 'i')
  if (!pattern.test(stem)) return null
  return stem.replace(pattern, `$1 ____ $3`)
}

export async function restorePrintedBlanks(
  stem: string,
  previewUrl: string,
  region: CropRect | undefined,
  pageWidth: number,
  pageHeight: number,
  words: OcrWord[] = [],
): Promise<string> {
  if (!stem || !previewUrl || pageWidth <= 0 || pageHeight <= 0) return stem
  if (/[_＿]{2,}/.test(stem)) return stem
  const latin = (stem.match(/[A-Za-z]/g) || []).length
  const chinese = (stem.match(/[\u4e00-\u9fff]/g) || []).length
  if (latin < 8 || chinese > 0 || stem.trim().split(/\s+/).length < 3) return stem

  const image = await loadImage(previewUrl)
  const scaleX = image.naturalWidth / pageWidth
  const scaleY = image.naturalHeight / pageHeight
  const box = region ?? { x: 0, y: 0, width: pageWidth, height: pageHeight }
  const sx = Math.max(0, Math.round(box.x * scaleX))
  const sy = Math.max(0, Math.round(box.y * scaleY))
  const sw = Math.max(1, Math.round(box.width * scaleX))
  const sh = Math.max(1, Math.round(box.height * scaleY))
  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')
  if (!ctx) return stem
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  const pixels = ctx.getImageData(0, 0, sw, sh)
  const stemBottom = Math.max(8, Math.round(sh * 0.48))

  const runs: Array<{ x0: number; x1: number; y: number }> = []
  for (let y = 2; y < stemBottom; y += 1) {
    let x = 0
    while (x < sw) {
      while (x < sw && !isDark(pixels.data, sw, x, y)) x += 1
      const start = x
      while (x < sw && isDark(pixels.data, sw, x, y)) x += 1
      const end = x - 1
      if (end - start < Math.max(16, sw * 0.035)) continue
      let darkRows = 1
      for (let yy = y + 1; yy < Math.min(stemBottom, y + 5); yy += 1) {
        let dark = 0
        for (let xx = start; xx <= end; xx += 1) if (isDark(pixels.data, sw, xx, yy)) dark += 1
        if (dark > (end - start) * 0.55) darkRows += 1
      }
      if (darkRows > 4) continue
      let above = 0
      let aboveCount = 0
      for (let yy = Math.max(0, y - 10); yy < y - 1; yy += 1) {
        for (let xx = start; xx <= end; xx += 1) {
          aboveCount += 1
          if (isDark(pixels.data, sw, xx, yy)) above += 1
        }
      }
      if (aboveCount && above / aboveCount > 0.12) continue
      let leftInk = 0
      let rightInk = 0
      for (let yy = Math.max(0, y - 12); yy <= y; yy += 1) {
        for (let xx = Math.max(0, start - 18); xx < start; xx += 1) if (isDark(pixels.data, sw, xx, yy)) leftInk += 1
        for (let xx = end + 1; xx < Math.min(sw, end + 19); xx += 1) if (isDark(pixels.data, sw, xx, yy)) rightInk += 1
      }
      if (leftInk < 4 || rightInk < 4) continue
      const existing = runs.find((run) => Math.abs(run.x0 - start) < 8 && Math.abs(run.x1 - end) < 8)
      if (!existing) runs.push({ x0: start, x1: end, y })
    }
  }

  if (!runs.length) return stem
  const ordered = runs.sort((a, b) => a.x0 - b.x0)
  let next = stem
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const runX0 = box.x + ordered[i].x0 / scaleX
    const runX1 = box.x + ordered[i].x1 / scaleX
    const runY = box.y + ordered[i].y / scaleY
    const midPage = (runX0 + runX1) / 2
    const regionWords = words
      .filter((word) => {
        const midX = (word.bbox.x0 + word.bbox.x1) / 2
        return (
          midX >= box.x &&
          midX <= box.x + box.width &&
          word.bbox.y0 <= runY + 6 &&
          word.bbox.y1 >= runY - 28 &&
          /[A-Za-z]/.test(word.text) &&
          !/^[A-D][.、．)]?$/i.test(word.text.trim())
        )
      })
      .sort((a, b) => a.bbox.x0 - b.bbox.x0)
    let placed = false
    if (regionWords.length >= 2) {
      let best = -1
      let bestDist = Number.POSITIVE_INFINITY
      for (let cursor = 0; cursor < regionWords.length - 1; cursor += 1) {
        const gap0 = regionWords[cursor].bbox.x1
        const gap1 = regionWords[cursor + 1].bbox.x0
        const overlap = Math.min(runX1, gap1) - Math.max(runX0, gap0)
        const gap = (gap0 + gap1) / 2
        const dist = overlap > 0 ? -overlap : Math.abs(gap - midPage)
        if (dist < bestDist) {
          bestDist = dist
          best = cursor
        }
      }
      if (best >= 0) {
        const inserted = insertBlankBetween(next, regionWords[best].text, regionWords[best + 1].text)
        if (inserted) {
          next = inserted
          placed = true
        }
      }
      if (!placed) {
        const hit = regionWords.find((word) => word.bbox.x0 < runX1 && word.bbox.x1 > runX0)
        if (hit) {
          const wordMid = (hit.bbox.x0 + hit.bbox.x1) / 2
          const index = regionWords.indexOf(hit)
          const left = midPage >= wordMid ? hit : regionWords[index - 1]
          const right = midPage >= wordMid ? regionWords[index + 1] : hit
          if (left && right) {
            const inserted = insertBlankBetween(next, left.text, right.text)
            if (inserted) {
              next = inserted
              placed = true
            }
          }
        }
      }
    }
    if (placed) continue
    const stemWords = regionWords.filter((word) => next.toLowerCase().includes(word.text.replace(/[^\w']/g, '').toLowerCase()))
    const spanWords = stemWords.length >= 2 ? stemWords : regionWords
    let target = ((ordered[i].x0 + ordered[i].x1) / 2 / sw) * next.length
    if (spanWords.length >= 2) {
      const leftEdge = spanWords[0].bbox.x0
      const rightEdge = spanWords[spanWords.length - 1].bbox.x1
      const frac = Math.max(0, Math.min(1, (midPage - leftEdge) / Math.max(1, rightEdge - leftEdge)))
      target = frac * next.length
    }
    const spaces = [...next.matchAll(/\s+/g)].map((match) => match.index ?? 0)
    if (!spaces.length) continue
    const index = spaces.reduce((best, space) => (Math.abs(space - target) < Math.abs(best - target) ? space : best))
    const left = next.slice(0, index).replace(/\s+$/, '')
    const right = next.slice(index).replace(/^\s+/, '')
    next = `${left} ____ ${right}`.replace(/\s+/g, ' ').trim()
  }
  return next
}
