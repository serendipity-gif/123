import type { DraftQuestion, Question } from './types'

export function draftToQuestion(draft: DraftQuestion, bankId: string, typeOrder: number): Question {
  const now = Date.now()
  return {
    id: draft.id,
    bankId,
    type: draft.type,
    typeOrder,
    stem: draft.stem.trim(),
    options: draft.options,
    correctKeys: draft.correctKeys,
    multiple: draft.multiple,
    correctBool: draft.correctBool,
    pairs: draft.pairs.filter((pair) => pair.left.trim() || pair.right.trim()),
    referenceAnswer: draft.referenceAnswer,
    uncertainFields: draft.uncertainFields,
    createdAt: now,
    updatedAt: now,
  }
}
