import { QUESTION_TYPES, type AnswerCardStatus, type Question, type QuestionType, type QuizMode, type UserAnswer } from './types'

export function questionsInDisplayOrder(questions: Question[]): Question[] {
  return [...questions].sort((a, b) => {
    const typeDiff = QUESTION_TYPES.indexOf(a.type) - QUESTION_TYPES.indexOf(b.type)
    if (typeDiff !== 0) return typeDiff
    if (a.typeOrder !== b.typeOrder) return a.typeOrder - b.typeOrder
    return a.createdAt - b.createdAt
  })
}

function shuffleInPlace<T>(items: T[]): T[] {
  const next = [...items]
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}

export function buildQuizOrder(questions: Question[], mode: QuizMode): string[] {
  const ordered = questionsInDisplayOrder(questions)
  const ids: string[] = []
  for (const type of QUESTION_TYPES) {
    const group = ordered.filter((item) => item.type === type)
    const arranged = mode === 'shuffle' ? shuffleInPlace(group) : group
    ids.push(...arranged.map((item) => item.id))
  }
  return ids
}

export function isAnswerCorrect(question: Question, answer: UserAnswer | undefined): boolean | null {
  if (!answer) return null
  if (question.type === 'choice' && answer.kind === 'choice') {
    const expected = [...question.correctKeys].map((key) => key.toUpperCase()).sort()
    const actual = [...answer.keys].map((key) => key.toUpperCase()).sort()
    if (!expected.length) return null
    return expected.length === actual.length && expected.every((key, index) => key === actual[index])
  }
  if (question.type === 'truefalse' && answer.kind === 'truefalse') {
    if (question.correctBool === null || answer.value === null) return null
    return question.correctBool === answer.value
  }
  if (question.type === 'matching' && answer.kind === 'matching') {
    if (!question.pairs.length) return null
    return question.pairs.every((pair) => answer.mapping[pair.id] === pair.id)
  }
  if (question.type === 'description' && answer.kind === 'description') {
    const rate = descriptionMatchRate(question.referenceAnswer, answer.text)
    if (rate === null) return null
    return rate > 0.6
  }
  return null
}

export function tokenizeAnswer(text: string): string[] {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, ' ')
  const tokens: string[] = []
  for (const part of normalized.split(/\s+/).filter(Boolean)) {
    if (/[\u4e00-\u9fff]/.test(part)) {
      tokens.push(...(part.match(/[a-z0-9]+|[\u4e00-\u9fff]/g) ?? []))
    } else {
      tokens.push(part)
    }
  }
  return tokens
}

export function descriptionMatchRate(reference: string, userText: string): number | null {
  if (!reference.trim()) return null
  const expected = tokenizeAnswer(reference)
  if (!expected.length) return null
  const actual = tokenizeAnswer(userText)
  const remaining = new Map<string, number>()
  for (const token of actual) remaining.set(token, (remaining.get(token) ?? 0) + 1)
  let matched = 0
  for (const token of expected) {
    const count = remaining.get(token) ?? 0
    if (count > 0) {
      matched += 1
      remaining.set(token, count - 1)
    }
  }
  return matched / expected.length
}

export function formatCorrectAnswer(question: Question): string {
  if (question.type === 'choice') {
    if (!question.correctKeys.length) return '（未录入）'
    const keys = [...question.correctKeys].sort()
    const texts = keys.map((key) => {
      const option = question.options.find((item) => item.key === key)
      return option?.text ? `${key}. ${option.text}` : key
    })
    return texts.join('；')
  }
  if (question.type === 'truefalse') {
    if (question.correctBool === null) return '（未录入）'
    return question.correctBool ? '正确' : '错误'
  }
  if (question.type === 'matching') {
    if (!question.pairs.length) return '（未录入）'
    return question.pairs.map((pair) => `${pair.left} —— ${pair.right}`).join('；')
  }
  return question.referenceAnswer.trim() || '（未录入）'
}

export function emptyAnswer(type: QuestionType): UserAnswer {
  if (type === 'choice') return { kind: 'choice', keys: [] }
  if (type === 'truefalse') return { kind: 'truefalse', value: null }
  if (type === 'matching') return { kind: 'matching', mapping: {} }
  return { kind: 'description', text: '' }
}

export interface TypeSummary {
  type: QuestionType
  total: number
  answered: number
  correct: number
  accuracy: number
}

export function summarizeByType(
  questionIds: string[],
  questions: Record<string, Question>,
  submitted: Record<string, boolean>,
  answers: Record<string, UserAnswer>,
): TypeSummary[] {
  return QUESTION_TYPES.map((type) => {
    const ids = questionIds.filter((id) => questions[id]?.type === type)
    const stats = sessionStats(ids, questions, submitted, answers)
    const correct = ids.filter((id) => submitted[id] && isAnswerCorrect(questions[id], answers[id]) === true).length
    return {
      type,
      total: ids.length,
      answered: stats.answered,
      correct,
      accuracy: stats.accuracy,
    }
  }).filter((item) => item.total > 0)
}

export function answerCardStatus(
  question: Question | undefined,
  submitted: boolean,
  answer: UserAnswer | undefined,
): AnswerCardStatus {
  if (!submitted || !question) return 'unanswered'
  const result = isAnswerCorrect(question, answer)
  if (result === true) return 'correct'
  if (result === false) return 'wrong'
  return 'unanswered'
}

export function sessionStats(
  questionIds: string[],
  questions: Record<string, Question>,
  submitted: Record<string, boolean>,
  answers: Record<string, UserAnswer>,
): { answered: number; unanswered: number; accuracy: number } {
  let answered = 0
  let correct = 0
  for (const id of questionIds) {
    if (!submitted[id]) continue
    answered += 1
    const question = questions[id]
    if (question && isAnswerCorrect(question, answers[id]) === true) correct += 1
  }
  return {
    answered,
    unanswered: Math.max(0, questionIds.length - answered),
    accuracy: answered === 0 ? 0 : Math.round((correct / answered) * 100),
  }
}

export function countChars(text: string): number {
  return [...text].length
}

export function clampNote(text: string, max = 100): string {
  const chars = [...text]
  return chars.length > max ? chars.slice(0, max).join('') : text
}
