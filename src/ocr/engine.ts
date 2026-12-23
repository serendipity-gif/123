import { createWorker, type Worker } from 'tesseract.js'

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
    })
  }
  return workerPromise
}

export async function recognizeImages(
  files: File[],
  onProgress?: (progress: OcrProgress) => void,
): Promise<string> {
  const worker = await getWorker(onProgress, 0, files.length)
  const texts: string[] = []
  for (let i = 0; i < files.length; i += 1) {
    onProgress?.({
      status: 'recognizing',
      progress: 0,
      imageIndex: i,
      imageCount: files.length,
    })
    const result = await worker.recognize(files[i])
    texts.push(result.data.text || '')
    onProgress?.({
      status: 'recognized',
      progress: 1,
      imageIndex: i,
      imageCount: files.length,
    })
  }
  return texts.join('\n\n')
}

export async function terminateOcr(): Promise<void> {
  if (!workerPromise) return
  const worker = await workerPromise
  await worker.terminate()
  workerPromise = null
}
