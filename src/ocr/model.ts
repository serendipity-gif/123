export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface OcrLine {
  text: string
  bbox: Box
  confidence: number
}

export interface CropRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PreparedImage {
  blob: Blob
  dataUrl: string
  width: number
  height: number
  originalUrl: string
}

export interface OcrWord {
  text: string
  bbox: Box
  confidence: number
}

export interface OcrPage {
  fileName: string
  originalUrl: string
  previewUrl: string
  width: number
  height: number
  lines: OcrLine[]
  words?: OcrWord[]
  rawText: string
  confidence: number
  error?: string
}
