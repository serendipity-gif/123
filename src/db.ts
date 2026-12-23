import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Bank, Note, Question, QuestionType, QuizSession } from './types'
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
}

const DB_NAME = 'offline-personal-quiz'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<QuizDB>> | null = null

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<QuizDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        db.createObjectStore('banks', { keyPath: 'id' })
        const questions = db.createObjectStore('questions', { keyPath: 'id' })
        questions.createIndex('by-bank', 'bankId')
        const notes = db.createObjectStore('notes', { keyPath: 'questionId' })
        notes.createIndex('by-bank', 'bankId')
        db.createObjectStore('sessions', { keyPath: 'bankId' })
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
  const tx = db.transaction(['banks', 'questions', 'notes', 'sessions'], 'readwrite')
  const questions = await tx.objectStore('questions').index('by-bank').getAll(id)
  await Promise.all(questions.map((question) => tx.objectStore('questions').delete(question.id)))
  const notes = await tx.objectStore('notes').index('by-bank').getAll(id)
  await Promise.all(notes.map((note) => tx.objectStore('notes').delete(note.questionId)))
  await tx.objectStore('sessions').delete(id)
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
  const tx = db.transaction(['questions', 'notes', 'sessions', 'banks'], 'readwrite')
  await tx.objectStore('questions').delete(id)
  await tx.objectStore('notes').delete(id)
  const session = await tx.objectStore('sessions').get(question.bankId)
  if (session) {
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

export async function getSession(bankId: string): Promise<QuizSession | undefined> {
  const db = await getDb()
  return db.get('sessions', bankId)
}

export async function saveSession(session: QuizSession): Promise<void> {
  const db = await getDb()
  await db.put('sessions', { ...session, updatedAt: Date.now() })
}

export async function clearSession(bankId: string): Promise<void> {
  const db = await getDb()
  await db.delete('sessions', bankId)
}

export async function countQuestions(bankId: string): Promise<number> {
  const db = await getDb()
  return db.countFromIndex('questions', 'by-bank', bankId)
}
