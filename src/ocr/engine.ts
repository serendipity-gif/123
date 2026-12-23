import { createWorker, PSM, type Worker } from 'tesseract.js'
import { findQuestionBand } from './filter'
import type { CropRect, OcrLine, OcrPage } from './model'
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

async function ocrBlob(worker: Worker, blob: Blob): Promise<{ lines: OcrLine[]; text: string; confidence: number; width: number; height: number; previewUrl: string; originalUrl: string }> {
  const prepared = await preprocessImage(blob)
  const result = await worker.recognize(prepared.blob, {}, { text: true, blocks: true })
  return {
    lines: collectLines(result.data),
    text: result.data.text || '',
    confidence: (result.data.confidence ?? 0) / 100,
    width: prepared.width,
    height: prepared.height,
    previewUrl: prepared.dataUrl,
    originalUrl: prepared.originalUrl,
  }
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
      const source = crops[i] ? await cropBlob(files[i], crops[i]!) : files[i]
      const first = await ocrBlob(worker, source)
      let chosen = first

      const band = findQuestionBand(first.lines, first.height)
      if (band) {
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
        if (/计算公式|正确答案|您选择|[（(]/.test(second.text)) {
          chosen = {
            ...second,
            originalUrl: first.originalUrl,
          }
        }
      }

      pages.push({
        fileName: files[i].name,
        originalUrl: first.originalUrl,
        previewUrl: chosen.previewUrl,
        width: chosen.width,
        height: chosen.height,
        lines: chosen.lines,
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
