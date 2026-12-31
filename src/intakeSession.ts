import type { CropRect, OcrPage } from './ocr/model'
import type { DraftQuestion, QuestionType } from './types'

export type IntakeStep =
  | 'choose'
  | 'upload'
  | 'crop'
  | 'confirm'
  | 'import'
  | 'manual-setup'
  | 'manual-edit'

export type ScanMode = 'full' | 'crop'

export interface IntakeSnapshot {
  step: IntakeStep
  scanMode: ScanMode
  drafts: DraftQuestion[]
  reviewIndex: number
  crops: Array<CropRect | undefined>
  defaultType: QuestionType
  manualCount: number
  files: File[]
  pages: OcrPage[]
}

const STORAGE_KEY = 'offline-quiz-intake-session'

let memory: IntakeSnapshot | null = null

export function loadIntakeMemory(): IntakeSnapshot | null {
  if (memory) return memory
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<IntakeSnapshot>
    if (!parsed.drafts?.length && parsed.step !== 'manual-setup' && parsed.step !== 'upload') return null
    memory = {
      step: parsed.step ?? 'choose',
      scanMode: parsed.scanMode === 'crop' ? 'crop' : 'full',
      drafts: parsed.drafts ?? [],
      reviewIndex: parsed.reviewIndex ?? 0,
      crops: parsed.crops ?? [],
      defaultType: parsed.defaultType ?? 'choice',
      manualCount: parsed.manualCount ?? 1,
      files: [],
      pages: [],
    }
    return memory
  } catch {
    return null
  }
}

export function saveIntakeMemory(snapshot: IntakeSnapshot): void {
  memory = snapshot
  try {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        step: snapshot.step,
        scanMode: snapshot.scanMode,
        drafts: snapshot.drafts,
        reviewIndex: snapshot.reviewIndex,
        crops: snapshot.crops,
        defaultType: snapshot.defaultType,
        manualCount: snapshot.manualCount,
      }),
    )
  } catch {
    // Temporary storage can fail if the draft is too large; in-memory state still remains.
  }
}

export function clearIntakeMemory(): void {
  memory = null
  sessionStorage.removeItem(STORAGE_KEY)
}
