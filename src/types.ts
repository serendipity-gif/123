export const QUESTION_TYPES = ['choice', 'truefalse', 'matching', 'description'] as const

export type QuestionType = (typeof QUESTION_TYPES)[number]

export const TYPE_LABEL: Record<QuestionType, string> = {
  choice: '选择题',
  truefalse: '判断题',
  matching: '连线题',
  description: '描述题',
}

export type QuizMode = 'sequential' | 'shuffle'

export interface ChoiceOption {
  key: string
  text: string
}

export interface MatchPair {
  id: string
  left: string
  right: string
}

export interface Question {
  id: string
  bankId: string
  type: QuestionType
  typeOrder: number
  stem: string
  options: ChoiceOption[]
  correctKeys: string[]
  multiple: boolean
  correctBool: boolean | null
  pairs: MatchPair[]
  referenceAnswer: string
  uncertainFields: string[]
  createdAt: number
  updatedAt: number
}

export interface Bank {
  id: string
  name: string
  createdAt: number
  updatedAt: number
}

export interface Note {
  questionId: string
  bankId: string
  text: string
  updatedAt: number
}

export type UserAnswer =
  | { kind: 'choice'; keys: string[] }
  | { kind: 'truefalse'; value: boolean | null }
  | { kind: 'matching'; mapping: Record<string, string> }
  | { kind: 'description'; text: string }

export type QuizSource = 'bank' | 'wrong' | 'favorite' | 'practice'

export type AnswerCardStatus = 'unanswered' | 'correct' | 'wrong'

export interface AnswerState {
  questionId: string
  bankId: string
  status: AnswerCardStatus
  updatedAt: number
}

export interface QuizSession {
  bankId: string
  mode: QuizMode
  questionIds: string[]
  currentIndex: number
  answers: Record<string, UserAnswer>
  submitted: Record<string, boolean>
  updatedAt: number
}

export interface WrongBookEntry {
  questionId: string
  bankId: string
  addedAt: number
}

export interface FavoriteEntry {
  questionId: string
  bankId: string
  addedAt: number
}

export interface DraftQuestion {
  id: string
  type: QuestionType
  stem: string
  options: ChoiceOption[]
  correctKeys: string[]
  multiple: boolean
  correctBool: boolean | null
  pairs: MatchPair[]
  referenceAnswer: string
  userAnswer: string
  explanation: string
  confidence: number
  needsReview: boolean
  uncertainFields: string[]
  rawText: string
  sourceImageIndex: number
  sourceRegion?: { x: number; y: number; width: number; height: number }
  note: string
}

export function emptyDraft(type: QuestionType = 'choice'): DraftQuestion {
  return {
    id: crypto.randomUUID(),
    type,
    stem: '',
    options: [
      { key: 'A', text: '' },
      { key: 'B', text: '' },
      { key: 'C', text: '' },
      { key: 'D', text: '' },
    ],
    correctKeys: [],
    multiple: false,
    correctBool: null,
    pairs: [
      { id: crypto.randomUUID(), left: '', right: '' },
      { id: crypto.randomUUID(), left: '', right: '' },
    ],
    referenceAnswer: '',
    userAnswer: '',
    explanation: '',
    confidence: 0,
    needsReview: false,
    uncertainFields: [],
    rawText: '',
    sourceImageIndex: 0,
    note: '',
  }
}

export function questionToDraft(question: Question): DraftQuestion {
  return {
    id: question.id,
    type: question.type,
    stem: question.stem,
    options: question.options.length
      ? question.options.map((item) => ({ ...item }))
      : emptyDraft('choice').options,
    correctKeys: [...question.correctKeys],
    multiple: question.multiple,
    correctBool: question.correctBool,
    pairs: question.pairs.length
      ? question.pairs.map((item) => ({ ...item }))
      : emptyDraft('matching').pairs,
    referenceAnswer: question.referenceAnswer,
    userAnswer: '',
    explanation: '',
    confidence: 1,
    needsReview: question.uncertainFields.length > 0,
    uncertainFields: [...question.uncertainFields],
    rawText: '',
    sourceImageIndex: 0,
    note: '',
  }
}

export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index)
}
