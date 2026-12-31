import {
  listAllFavoriteIds,
  listAllNotes,
  listAllQuestions,
  listAllSessions,
  listAllWrongIds,
  listAnswerStates,
  listBanks,
  saveAnswerState,
} from './db'
import { answerCardStatus } from './quiz'
import { TYPE_LABEL, type AnswerCardStatus, type Question } from './types'

export const SEARCH_FILTER_KEY = 'offline-quiz-search-filters'
export const SEARCH_FILTER_OPEN_KEY = 'offline-quiz-search-filters-open'
export const SEARCH_HISTORY_KEY = 'offline-quiz-search-history'
export const SEARCH_HISTORY_LIMIT = 10

export type SearchTypeFilter = 'single' | 'multiple' | 'truefalse' | 'matching' | 'description'
export type SearchStatusFilter = 'unanswered' | 'correct' | 'wrong' | 'favorite'
export type SearchWrongFilter = 'any' | 'in' | 'out'
export type SearchScope = 'stem' | 'options' | 'note'

export interface SearchFilters {
  bankIds: string[]
  types: SearchTypeFilter[]
  statuses: SearchStatusFilter[]
  wrongBook: SearchWrongFilter
  scopes: SearchScope[]
}

export interface SearchRecord {
  question: Question
  bankName: string
  typeLabel: string
  summary: string
  status: AnswerCardStatus
  favorited: boolean
  inWrongBook: boolean
  note: string
}

export const DEFAULT_SEARCH_FILTERS: SearchFilters = {
  bankIds: [],
  types: [],
  statuses: [],
  wrongBook: 'any',
  scopes: ['stem', 'options', 'note'],
}

export function loadSearchFilters(): SearchFilters {
  try {
    const raw = localStorage.getItem(SEARCH_FILTER_KEY)
    if (!raw) return { ...DEFAULT_SEARCH_FILTERS, scopes: [...DEFAULT_SEARCH_FILTERS.scopes] }
    const parsed = JSON.parse(raw) as Partial<SearchFilters>
    const scopes = Array.isArray(parsed.scopes)
      ? parsed.scopes.filter((item): item is SearchScope => item === 'stem' || item === 'options' || item === 'note')
      : [...DEFAULT_SEARCH_FILTERS.scopes]
    return {
      bankIds: Array.isArray(parsed.bankIds) ? parsed.bankIds.filter((id) => typeof id === 'string') : [],
      types: Array.isArray(parsed.types)
        ? parsed.types.filter((item): item is SearchTypeFilter =>
            item === 'single' || item === 'multiple' || item === 'truefalse' || item === 'matching' || item === 'description',
          )
        : [],
      statuses: Array.isArray(parsed.statuses)
        ? parsed.statuses.filter((item): item is SearchStatusFilter =>
            item === 'unanswered' || item === 'correct' || item === 'wrong' || item === 'favorite',
          )
        : [],
      wrongBook: parsed.wrongBook === 'in' || parsed.wrongBook === 'out' ? parsed.wrongBook : 'any',
      scopes: scopes.length ? scopes : [...DEFAULT_SEARCH_FILTERS.scopes],
    }
  } catch {
    return { ...DEFAULT_SEARCH_FILTERS, scopes: [...DEFAULT_SEARCH_FILTERS.scopes] }
  }
}

export function saveSearchFilters(filters: SearchFilters): void {
  localStorage.setItem(SEARCH_FILTER_KEY, JSON.stringify(filters))
}

export function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, SEARCH_HISTORY_LIMIT)
  } catch {
    return []
  }
}

export function saveSearchHistory(items: string[]): void {
  localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items.slice(0, SEARCH_HISTORY_LIMIT)))
}

export function rememberSearchKeyword(keyword: string): string[] {
  const nextKeyword = keyword.trim()
  if (!nextKeyword) return loadSearchHistory()
  const current = loadSearchHistory().filter((item) => item !== nextKeyword)
  const next = [nextKeyword, ...current].slice(0, SEARCH_HISTORY_LIMIT)
  saveSearchHistory(next)
  return next
}

export function clearSearchHistory(): void {
  localStorage.removeItem(SEARCH_HISTORY_KEY)
}

export function questionTypeLabel(question: Question): string {
  if (question.type === 'choice') return question.multiple ? '多选题' : '单选题'
  return TYPE_LABEL[question.type]
}

export function stemSummary(stem: string): string {
  const chars = [...stem.replace(/\s+/g, ' ').trim()]
  if (chars.length <= 50) return chars.join('')
  return `${chars.slice(0, 40).join('')}…`
}

function questionTypeKey(question: Question): SearchTypeFilter {
  if (question.type === 'choice') return question.multiple ? 'multiple' : 'single'
  return question.type
}

function optionText(question: Question): string {
  const options = question.options.map((item) => `${item.key} ${item.text}`).join(' ')
  const pairs = question.pairs.map((item) => `${item.left} ${item.right}`).join(' ')
  return `${options} ${pairs} ${question.referenceAnswer}`.trim()
}

function matchesKeyword(record: SearchRecord, keyword: string, scopes: SearchScope[]): boolean {
  const needle = keyword.trim().toLowerCase()
  if (!needle) return true
  const haystacks: string[] = []
  if (scopes.includes('stem')) haystacks.push(record.question.stem)
  if (scopes.includes('options')) haystacks.push(optionText(record.question))
  if (scopes.includes('note')) haystacks.push(record.note)
  return haystacks.some((text) => text.toLowerCase().includes(needle))
}

export function filterSearchRecords(records: SearchRecord[], keyword: string, filters: SearchFilters): SearchRecord[] {
  return records.filter((record) => {
    if (filters.bankIds.length && !filters.bankIds.includes(record.question.bankId)) return false
    if (filters.types.length && !filters.types.includes(questionTypeKey(record.question))) return false
    if (filters.statuses.length) {
      const statusHit = filters.statuses.some((status) => {
        if (status === 'favorite') return record.favorited
        return record.status === status
      })
      if (!statusHit) return false
    }
    if (filters.wrongBook === 'in' && !record.inWrongBook) return false
    if (filters.wrongBook === 'out' && record.inWrongBook) return false
    return matchesKeyword(record, keyword, filters.scopes)
  })
}

export async function loadSearchIndex(): Promise<SearchRecord[]> {
  const [banks, questions, notes, states, sessions, favoriteIds, wrongIds] = await Promise.all([
    listBanks(),
    listAllQuestions(),
    listAllNotes(),
    listAnswerStates(),
    listAllSessions(),
    listAllFavoriteIds(),
    listAllWrongIds(),
  ])
  const bankNames = Object.fromEntries(banks.map((bank) => [bank.id, bank.name]))
  const noteMap = Object.fromEntries(notes.map((note) => [note.questionId, note.text]))
  const questionMap = Object.fromEntries(questions.map((question) => [question.id, question]))
  const statusMap: Record<string, AnswerCardStatus> = {}
  for (const state of states) statusMap[state.questionId] = state.status

  for (const session of sessions) {
    if (session.bankId.startsWith('wrong:') || session.bankId.startsWith('fav:') || session.bankId.startsWith('practice:')) {
      continue
    }
    for (const id of session.questionIds) {
      if (statusMap[id] && statusMap[id] !== 'unanswered') continue
      if (!session.submitted[id]) continue
      const question = questionMap[id]
      const status = answerCardStatus(question, true, session.answers[id])
      if (status === 'unanswered' || !question) continue
      statusMap[id] = status
      await saveAnswerState({
        questionId: id,
        bankId: question.bankId,
        status,
        updatedAt: Date.now(),
      })
    }
  }

  return questions
    .filter((question) => bankNames[question.bankId])
    .map((question) => ({
      question,
      bankName: bankNames[question.bankId],
      typeLabel: questionTypeLabel(question),
      summary: stemSummary(question.stem),
      status: statusMap[question.id] ?? 'unanswered',
      favorited: favoriteIds.has(question.id),
      inWrongBook: wrongIds.has(question.id),
      note: noteMap[question.id] ?? '',
    }))
    .sort((a, b) => a.bankName.localeCompare(b.bankName, 'zh-CN') || a.question.stem.localeCompare(b.question.stem, 'zh-CN'))
}
