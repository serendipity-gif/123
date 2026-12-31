import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { AnswerState, Bank, FavoriteEntry, Note, Question, QuestionType, QuizSession, QuizSource, WrongBookEntry } from './types'
import { QUESTION_TYPES } from './types'

interface QuizDB extends DBSchema {
  banks: {
    key: string
    value: Bank
  }
  questions: {
    key: string
    value: Question
    indexes: { 'by-bank': string }
  }
  notes: {
    key: string
    value: Note
    indexes: { 'by-bank': string }
  }
  sessions: {
    key: string
    value: QuizSession
  }
  wrongbook: {
    key: string
    value: WrongBookEntry
    indexes: { 'by-bank': string }
  }
  favorites: {
    key: string
    value: FavoriteEntry
    indexes: { 'by-bank': string }
  }
  answerstate: {
    key: string
    value: AnswerState
    indexes: { 'by-bank': string }
  }
}

const DB_NAME = 'offline-personal-quiz'
const DB_VERSION = 4

let dbPromise: Promise<IDBPDatabase<QuizDB>> | null = null

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<QuizDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('banks')) {
          db.createObjectStore('banks', { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains('questions')) {
          const questions = db.createObjectStore('questions', { keyPath: 'id' })
          questions.createIndex('by-bank', 'bankId')
        }
        if (!db.objectStoreNames.contains('notes')) {
          const notes = db.createObjectStore('notes', { keyPath: 'questionId' })
          notes.createIndex('by-bank', 'bankId')
        }
        if (!db.objectStoreNames.contains('sessions')) {
          db.createObjectStore('sessions', { keyPath: 'bankId' })
        }
        if (!db.objectStoreNames.contains('wrongbook')) {
          const wrongbook = db.createObjectStore('wrongbook', { keyPath: 'questionId' })
          wrongbook.createIndex('by-bank', 'bankId')
        }
        if (!db.objectStoreNames.contains('favorites')) {
          const favorites = db.createObjectStore('favorites', { keyPath: 'questionId' })
          favorites.createIndex('by-bank', 'bankId')
        }
        if (!db.objectStoreNames.contains('answerstate')) {
          const answerstate = db.createObjectStore('answerstate', { keyPath: 'questionId' })
          answerstate.createIndex('by-bank', 'bankId')
        }
      },
    })
  }
  return dbPromise
}

export async function listBanks(): Promise<Bank[]> {
  const db = await getDb()
  const banks = await db.getAll('banks')
  return banks.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

export async function getBank(id: string): Promise<Bank | undefined> {
  const db = await getDb()
  return db.get('banks', id)
}

export async function createBank(name: string): Promise<Bank> {
  const db = await getDb()
  const now = Date.now()
  const bank: Bank = {
    id: crypto.randomUUID(),
    name: name.trim(),
    createdAt: now,
    updatedAt: now,
  }
  await db.put('banks', bank)
  return bank
}

export async function renameBank(id: string, name: string): Promise<void> {
  const db = await getDb()
  const bank = await db.get('banks', id)
  if (!bank) return
  bank.name = name.trim()
  bank.updatedAt = Date.now()
  await db.put('banks', bank)
}

export async function deleteBank(id: string): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['banks', 'questions', 'notes', 'sessions', 'wrongbook', 'favorites', 'answerstate'], 'readwrite')
  const questions = await tx.objectStore('questions').index('by-bank').getAll(id)
  await Promise.all(questions.map((question) => tx.objectStore('questions').delete(question.id)))
  const notes = await tx.objectStore('notes').index('by-bank').getAll(id)
  await Promise.all(notes.map((note) => tx.objectStore('notes').delete(note.questionId)))
  const wrong = await tx.objectStore('wrongbook').index('by-bank').getAll(id)
  await Promise.all(wrong.map((entry) => tx.objectStore('wrongbook').delete(entry.questionId)))
  const favorites = await tx.objectStore('favorites').index('by-bank').getAll(id)
  await Promise.all(favorites.map((entry) => tx.objectStore('favorites').delete(entry.questionId)))
  const states = await tx.objectStore('answerstate').index('by-bank').getAll(id)
  await Promise.all(states.map((entry) => tx.objectStore('answerstate').delete(entry.questionId)))
  await tx.objectStore('sessions').delete(id)
  await tx.objectStore('sessions').delete(wrongSessionKey(id))
  await tx.objectStore('sessions').delete(favoriteSessionKey(id))
  await tx.objectStore('banks').delete(id)
  await tx.done
}

export async function listQuestions(bankId: string): Promise<Question[]> {
  const db = await getDb()
  const questions = await db.getAllFromIndex('questions', 'by-bank', bankId)
  return sortQuestions(questions)
}

export function sortQuestions(questions: Question[]): Question[] {
  return [...questions].sort((a, b) => {
    const typeDiff = QUESTION_TYPES.indexOf(a.type) - QUESTION_TYPES.indexOf(b.type)
    if (typeDiff !== 0) return typeDiff
    if (a.typeOrder !== b.typeOrder) return a.typeOrder - b.typeOrder
    return a.createdAt - b.createdAt
  })
}

export async function getQuestion(id: string): Promise<Question | undefined> {
  const db = await getDb()
  return db.get('questions', id)
}

export async function nextTypeOrder(bankId: string, type: QuestionType): Promise<number> {
  const questions = await listQuestions(bankId)
  const same = questions.filter((item) => item.type === type)
  if (!same.length) return 0
  return Math.max(...same.map((item) => item.typeOrder)) + 1
}

export async function saveQuestion(question: Question): Promise<void> {
  const db = await getDb()
  question.updatedAt = Date.now()
  await db.put('questions', question)
  const bank = await db.get('banks', question.bankId)
  if (bank) {
    bank.updatedAt = Date.now()
    await db.put('banks', bank)
  }
}

export async function saveQuestions(questions: Question[]): Promise<void> {
  const db = await getDb()
  const tx = db.transaction(['questions', 'banks'], 'readwrite')
  const now = Date.now()
  for (const question of questions) {
    question.updatedAt = now
    await tx.objectStore('questions').put(question)
  }
  if (questions[0]) {
    const bank = await tx.objectStore('banks').get(questions[0].bankId)
    if (bank) {
      bank.updatedAt = now
      await tx.objectStore('banks').put(bank)
    }
  }
  await tx.done
}

export async function deleteQuestion(id: string): Promise<void> {
  const db = await getDb()
  const question = await db.get('questions', id)
  if (!question) return
  const tx = db.transaction(['questions', 'notes', 'sessions', 'banks', 'wrongbook', 'favorites', 'answerstate'], 'readwrite')
  await tx.objectStore('questions').delete(id)
  await tx.objectStore('notes').delete(id)
  await tx.objectStore('wrongbook').delete(id)
  await tx.objectStore('favorites').delete(id)
  await tx.objectStore('answerstate').delete(id)
  for (const sessionKey of [question.bankId, wrongSessionKey(question.bankId), favoriteSessionKey(question.bankId)]) {
    const session = await tx.objectStore('sessions').get(sessionKey)
    if (!session) continue
    session.questionIds = session.questionIds.filter((qid) => qid !== id)
    delete session.answers[id]
    delete session.submitted[id]
    if (session.currentIndex >= session.questionIds.length) {
      session.currentIndex = Math.max(0, session.questionIds.length - 1)
    }
    session.updatedAt = Date.now()
    await tx.objectStore('sessions').put(session)
  }
  const bank = await tx.objectStore('banks').get(question.bankId)
  if (bank) {
    bank.updatedAt = Date.now()
    await tx.objectStore('banks').put(bank)
  }
  await tx.done
}

export async function getNote(questionId: string): Promise<Note | undefined> {
  const db = await getDb()
  return db.get('notes', questionId)
}

export async function listNotes(bankId: string): Promise<Note[]> {
  const db = await getDb()
  return db.getAllFromIndex('notes', 'by-bank', bankId)
}

export async function saveNote(note: Note): Promise<void> {
  const db = await getDb()
  if (!note.text.trim()) {
    await db.delete('notes', note.questionId)
    return
  }
  await db.put('notes', { ...note, text: note.text, updatedAt: Date.now() })
}

export async function saveDraftNotes(
  bankId: string,
  drafts: Array<{ id: string; note?: string }>,
): Promise<void> {
  for (const draft of drafts) {
    await saveNote({
      questionId: draft.id,
      bankId,
      text: draft.note ?? '',
      updatedAt: Date.now(),
    })
  }
}

export function sessionKey(bankId: string, source: QuizSource = 'bank'): string {
  if (source === 'wrong') return wrongSessionKey(bankId)
  if (source === 'favorite') return favoriteSessionKey(bankId)
  if (source === 'practice') return `practice:${bankId}`
  return bankId
}

function wrongSessionKey(bankId: string): string {
  return `wrong:${bankId}`
}

function favoriteSessionKey(bankId: string): string {
  return `fav:${bankId}`
}

export async function getSession(bankId: string, source: QuizSource = 'bank'): Promise<QuizSession | undefined> {
  if (source === 'practice') return undefined
  const db = await getDb()
  const session = await db.get('sessions', sessionKey(bankId, source))
  return session ? { ...session, bankId } : undefined
}

export async function saveSession(session: QuizSession, source: QuizSource = 'bank'): Promise<void> {
  if (source === 'practice') return
  const db = await getDb()
  await db.put('sessions', {
    ...session,
    bankId: sessionKey(session.bankId, source),
    updatedAt: Date.now(),
  })
}

export async function clearSession(bankId: string, source: QuizSource = 'bank'): Promise<void> {
  const db = await getDb()
  await db.delete('sessions', sessionKey(bankId, source))
}

export async function addWrongQuestion(questionId: string, bankId: string): Promise<void> {
  const db = await getDb()
  await db.put('wrongbook', { questionId, bankId, addedAt: Date.now() })
}

export async function removeWrongQuestion(questionId: string): Promise<void> {
  const db = await getDb()
  await db.delete('wrongbook', questionId)
}

export async function listWrongQuestionIds(bankId: string): Promise<string[]> {
  const db = await getDb()
  const entries = await db.getAllFromIndex('wrongbook', 'by-bank', bankId)
  const questions = await listQuestions(bankId)
  const alive = new Set(questions.map((item) => item.id))
  return entries.filter((entry) => alive.has(entry.questionId)).map((entry) => entry.questionId)
}

export async function countWrongQuestions(bankId: string): Promise<number> {
  const ids = await listWrongQuestionIds(bankId)
  return ids.length
}

export async function listWrongBookBanks(): Promise<Array<Bank & { wrongCount: number }>> {
  const banks = await listBanks()
  const result: Array<Bank & { wrongCount: number }> = []
  for (const bank of banks) {
    const wrongCount = await countWrongQuestions(bank.id)
    if (wrongCount > 0) result.push({ ...bank, wrongCount })
  }
  return result
}

export async function countQuestions(bankId: string): Promise<number> {
  const db = await getDb()
  return db.countFromIndex('questions', 'by-bank', bankId)
}

export async function addFavorite(questionId: string, bankId: string): Promise<void> {
  const db = await getDb()
  await db.put('favorites', { questionId, bankId, addedAt: Date.now() })
}

export async function removeFavorite(questionId: string): Promise<void> {
  const db = await getDb()
  await db.delete('favorites', questionId)
}

export async function isFavorite(questionId: string): Promise<boolean> {
  const db = await getDb()
  return Boolean(await db.get('favorites', questionId))
}

export async function listFavoriteQuestionIds(bankId: string): Promise<string[]> {
  const db = await getDb()
  const entries = await db.getAllFromIndex('favorites', 'by-bank', bankId)
  const questions = await listQuestions(bankId)
  const alive = new Set(questions.map((item) => item.id))
  return entries.filter((entry) => alive.has(entry.questionId)).map((entry) => entry.questionId)
}

export async function countFavorites(bankId: string): Promise<number> {
  const ids = await listFavoriteQuestionIds(bankId)
  return ids.length
}

export async function listFavoriteBanks(): Promise<Array<Bank & { favoriteCount: number }>> {
  const banks = await listBanks()
  const result: Array<Bank & { favoriteCount: number }> = []
  for (const bank of banks) {
    const favoriteCount = await countFavorites(bank.id)
    if (favoriteCount > 0) result.push({ ...bank, favoriteCount })
  }
  return result
}

export async function listAllQuestions(): Promise<Question[]> {
  const db = await getDb()
  return db.getAll('questions')
}

export async function listAllNotes(): Promise<Note[]> {
  const db = await getDb()
  return db.getAll('notes')
}

export async function listAnswerStates(): Promise<AnswerState[]> {
  const db = await getDb()
  return db.getAll('answerstate')
}

export async function saveAnswerState(state: AnswerState): Promise<void> {
  const db = await getDb()
  await db.put('answerstate', state)
}

export async function listAllFavoriteIds(): Promise<Set<string>> {
  const db = await getDb()
  const entries = await db.getAll('favorites')
  return new Set(entries.map((entry) => entry.questionId))
}

export async function listAllWrongIds(): Promise<Set<string>> {
  const db = await getDb()
  const entries = await db.getAll('wrongbook')
  return new Set(entries.map((entry) => entry.questionId))
}

export async function listAllSessions(): Promise<QuizSession[]> {
  const db = await getDb()
  return db.getAll('sessions')
}
