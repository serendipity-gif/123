import { useEffect, useMemo, useRef, useState } from 'react'
import { NumberGrid } from '../components/NumberGrid'
import { QuizSummary } from './QuizSummary'
import {
  addWrongQuestion,
  getBank,
  getNote,
  getSession,
  listQuestions,
  listWrongQuestionIds,
  removeWrongQuestion,
  saveNote,
  saveSession,
} from '../db'
import {
  buildQuizOrder,
  clampNote,
  countChars,
  emptyAnswer,
  descriptionMatchRate,
  formatCorrectAnswer,
  isAnswerCorrect,
  sessionStats,
} from '../quiz'
import {
  TYPE_LABEL,
  type Bank,
  type Question,
  type QuizMode,
  type QuizSession,
  type QuizSource,
  type UserAnswer,
} from '../types'

interface QuizProps {
  bankId: string
  mode: QuizMode
  resume: boolean
  source?: QuizSource
  onBack: () => void
  onHome: () => void
  onRestart: () => void
}

export function Quiz({ bankId, mode, resume, source = 'bank', onBack, onHome, onRestart }: QuizProps) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [questions, setQuestions] = useState<Record<string, Question>>({})
  const [session, setSession] = useState<QuizSession | null>(null)
  const [note, setNote] = useState('')
  const [noteStatus, setNoteStatus] = useState('')
  const [gridOpen, setGridOpen] = useState(false)
  const [rightOrder, setRightOrder] = useState<string[]>([])
  const [summaryOpen, setSummaryOpen] = useState(false)
  const saveTimer = useRef<number | null>(null)

  const currentId = session?.questionIds[session.currentIndex]
  const question = currentId ? questions[currentId] : undefined
  const submitted = Boolean(currentId && session?.submitted[currentId])
  const answer = currentId && session ? session.answers[currentId] ?? emptyAnswer(question?.type ?? 'choice') : undefined

  useEffect(() => {
    void (async () => {
      const nextBank = await getBank(bankId)
      const list = await listQuestions(bankId)
      const map: Record<string, Question> = {}
      for (const item of list) map[item.id] = item
      setBank(nextBank ?? null)
      setQuestions(map)

      const wrongIds = source === 'wrong' ? new Set(await listWrongQuestionIds(bankId)) : null
      const pool = wrongIds ? list.filter((item) => wrongIds.has(item.id)) : list

      const existing = await getSession(bankId, source)
      if (resume && source === 'bank' && existing && existing.mode === mode && existing.questionIds.length) {
        const validIds = existing.questionIds.filter((id) => map[id])
        const nextSession = { ...existing, questionIds: validIds, currentIndex: Math.min(existing.currentIndex, Math.max(0, validIds.length - 1)) }
        setSession(nextSession)
        await saveSession(nextSession, source)
        return
      }

      const questionIds = buildQuizOrder(pool, mode)
      const nextSession: QuizSession = {
        bankId,
        mode,
        questionIds,
        currentIndex: 0,
        answers: {},
        submitted: {},
        updatedAt: Date.now(),
      }
      setSession(nextSession)
      await saveSession(nextSession, source)
    })()
  }, [bankId, mode, resume, source])

  useEffect(() => {
    if (!currentId) {
      setNote('')
      return
    }
    void getNote(currentId).then((stored) => {
      setNote(stored?.text ?? '')
      setNoteStatus(stored?.text ? '已保存' : '')
    })
  }, [currentId])

  useEffect(() => {
    if (!question || question.type !== 'matching') {
      setRightOrder([])
      return
    }
    setRightOrder(stableShuffle(question.pairs.map((pair) => pair.id), question.id))
  }, [question])

  const gridItems = useMemo(() => {
    if (!session) return []
    return session.questionIds.map((id, index) => ({
      index,
      type: questions[id]?.type ?? 'choice',
      submitted: Boolean(session.submitted[id]),
    }))
  }, [session, questions])

  const stats = useMemo(() => {
    if (!session) return { answered: 0, unanswered: 0, accuracy: 0 }
    return sessionStats(session.questionIds, questions, session.submitted, session.answers)
  }, [session, questions])

  async function persist(next: QuizSession) {
    setSession(next)
    await saveSession(next, source)
  }

  function updateAnswer(nextAnswer: UserAnswer) {
    if (!session || !currentId || submitted) return
    void persist({
      ...session,
      answers: { ...session.answers, [currentId]: nextAnswer },
    })
  }

  function submit(nextAnswer?: UserAnswer) {
    if (!session || !currentId || !question || session.submitted[currentId]) return
    const currentAnswer = nextAnswer ?? session.answers[currentId] ?? emptyAnswer(question.type)
    const nextSession = {
      ...session,
      answers: { ...session.answers, [currentId]: currentAnswer },
      submitted: { ...session.submitted, [currentId]: true },
    }
    const lastQuestion = session.currentIndex === session.questionIds.length - 1
    void persist(nextSession).then(async () => {
      const result = isAnswerCorrect(question, currentAnswer)
      if (source === 'wrong') {
        if (result === true) await removeWrongQuestion(question.id)
      } else if (result === false) {
        await addWrongQuestion(question.id, bankId)
      }
      if (lastQuestion) setSummaryOpen(true)
    })
  }

  function go(index: number) {
    if (!session) return
    const nextIndex = Math.max(0, Math.min(session.questionIds.length - 1, index))
    void persist({ ...session, currentIndex: nextIndex })
    setGridOpen(false)
  }

  function onNoteChange(value: string) {
    const next = clampNote(value)
    setNote(next)
    setNoteStatus('保存中…')
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      if (!currentId) return
      void saveNote({
        questionId: currentId,
        bankId,
        text: next,
        updatedAt: Date.now(),
      }).then(() => setNoteStatus(next.trim() ? '已自动保存' : '注释已清空'))
    }, 350)
  }

  if (!session || !bank) {
    return (
      <main className="page">
        <p>正在载入题目…</p>
      </main>
    )
  }

  if (!session.questionIds.length || !question || !answer) {
    return (
      <main className="page">
        <header className="topbar">
          <button type="button" className="btn ghost" onClick={onBack}>
            返回
          </button>
          <h2>{bank.name}</h2>
          <span />
        </header>
        <p>{source === 'wrong' ? '错题本暂无题目。' : '本题库暂无题目。'}</p>
      </main>
    )
  }

  const total = session.questionIds.length
  const index = session.currentIndex
  const lastQuestion = index === total - 1
  const instantSubmit = question.type === 'truefalse' || (question.type === 'choice' && !question.multiple)
  const descriptionRate =
    question.type === 'description' && answer.kind === 'description'
      ? descriptionMatchRate(question.referenceAnswer, answer.text)
      : null
  const stemText =
    question.type === 'choice' ? `${question.stem}（${question.multiple ? '多选题' : '单选题'}）` : question.stem

  if (summaryOpen) {
    const correct = session.questionIds.filter((id) => {
      const item = questions[id]
      return Boolean(item && session.submitted[id] && isAnswerCorrect(item, session.answers[id]) === true)
    }).length
    return (
      <QuizSummary
        total={total}
        answered={stats.answered}
        correct={correct}
        accuracy={stats.accuracy}
        onHome={onHome}
        onRestart={onRestart}
      />
    )
  }

  return (
    <main className="page quiz-page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <div className="quiz-title">
          <h2>{source === 'wrong' ? `${bank.name} · 错题本` : bank.name}</h2>
          <small>{mode === 'sequential' ? '顺序答题' : '乱序答题'}</small>
        </div>
        <button type="button" className="progress-btn" onClick={() => setGridOpen(true)}>
          第 {index + 1} 题 / 共 {total} 题
        </button>
      </header>
      {lastQuestion && <p className="last-hint">本题为最后一题</p>}

      <article className="question-card">
        <p className="type-pill">{TYPE_LABEL[question.type]}</p>
        <h3 className="stem">{stemText}</h3>

        {question.type === 'choice' && answer.kind === 'choice' && (
          <div className="options">
            {question.options.map((option) => {
              const selected = answer.keys.includes(option.key)
              const isCorrect = question.correctKeys.includes(option.key)
              const letterClass = submitted ? (isCorrect ? 'letter correct' : selected ? 'letter wrong' : 'letter') : 'letter'
              return (
                <button
                  key={option.key}
                  type="button"
                  className={`option ${selected ? 'selected' : ''}`}
                  disabled={submitted}
                  onClick={() => {
                    if (question.multiple) {
                      const keys = selected ? answer.keys.filter((key) => key !== option.key) : [...answer.keys, option.key]
                      updateAnswer({ kind: 'choice', keys })
                    } else {
                      submit({ kind: 'choice', keys: [option.key] })
                    }
                  }}
                >
                  <b className={letterClass}>{option.key}</b>
                  <span>{option.text}</span>
                </button>
              )
            })}
          </div>
        )}

        {question.type === 'truefalse' && answer.kind === 'truefalse' && (
          <div className="tf-options">
            {[true, false].map((value) => {
              const selected = answer.value === value
              const isCorrect = question.correctBool === value
              const letterClass = submitted ? (isCorrect ? 'letter correct' : selected ? 'letter wrong' : 'letter') : 'letter'
              return (
                <button
                  key={String(value)}
                  type="button"
                  className={`btn tf ${selected ? 'selected' : ''}`}
                  disabled={submitted}
                  onClick={() => submit({ kind: 'truefalse', value })}
                >
                  <b className={letterClass}>{value ? '正确' : '错误'}</b>
                </button>
              )
            })}
          </div>
        )}

        {question.type === 'matching' && answer.kind === 'matching' && (
          <div className="match-list">
            {question.pairs.map((pair) => {
              const chosen = answer.mapping[pair.id] ?? ''
              const ok = chosen === pair.id
              const rowClass = submitted ? (ok ? 'match-row correct-row' : 'match-row wrong-row') : 'match-row'
              return (
                <div className={rowClass} key={pair.id}>
                  <span>{pair.left}</span>
                  <select
                    disabled={submitted}
                    value={chosen}
                    onChange={(event) =>
                      updateAnswer({
                        kind: 'matching',
                        mapping: { ...answer.mapping, [pair.id]: event.target.value },
                      })
                    }
                  >
                    <option value="">请选择对应项</option>
                    {rightOrder.map((rightId) => {
                      const right = question.pairs.find((item) => item.id === rightId)
                      return (
                        <option key={rightId} value={rightId}>
                          {right?.right}
                        </option>
                      )
                    })}
                  </select>
                </div>
              )
            })}
          </div>
        )}

        {question.type === 'description' && answer.kind === 'description' && (
          <label className="field">
            <span>我的作答</span>
            <textarea
              rows={5}
              disabled={submitted}
              value={answer.text}
              onChange={(event) => updateAnswer({ kind: 'description', text: event.target.value })}
              placeholder="请写下你的答案"
            />
          </label>
        )}

        {!submitted && !instantSubmit && (
          <button type="button" className="btn primary submit-btn" onClick={() => submit()}>
            提交答案
          </button>
        )}

        {submitted && (
          <div className="answer-box">
            {question.type === 'description' && !question.referenceAnswer.trim() ? (
              <strong>本题缺少参考答案</strong>
            ) : (
              <>
                <strong>正确答案：{formatCorrectAnswer(question)}</strong>
                {question.type === 'description' && descriptionRate !== null && (
                  <p>
                    匹配率：{Math.round(descriptionRate * 100)}%
                    {descriptionRate > 0.6 ? '，判定为正确' : '，判定为错误'}
                  </p>
                )}
              </>
            )}
          </div>
        )}

        <label className="field note-field">
          <span>
            本题注释 <small>{countChars(note)}/100</small> <small>{noteStatus}</small>
          </span>
          <textarea
            rows={3}
            value={note}
            onChange={(event) => onNoteChange(event.target.value)}
            placeholder="可记录易错点，1至100字，自动保存"
          />
        </label>
      </article>

      <footer className="quiz-nav">
        <button type="button" className="btn" disabled={index === 0} onClick={() => go(index - 1)}>
          上一题
        </button>
        <button type="button" className="btn" disabled={index === total - 1} onClick={() => go(index + 1)}>
          下一题
        </button>
      </footer>

      <aside className="quiz-stats" aria-live="polite">
        <p>
          已答：{stats.answered} 题 / 未答：{stats.unanswered} 题
        </p>
        <p>正确率：{stats.accuracy}%</p>
      </aside>

      {gridOpen && (
        <NumberGrid
          items={gridItems}
          currentIndex={index}
          onJump={go}
          onClose={() => setGridOpen(false)}
        />
      )}
    </main>
  )
}

function stableShuffle(ids: string[], seed: string): string[] {
  const next = [...ids]
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  for (let i = next.length - 1; i > 0; i -= 1) {
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
    const j = Math.abs(hash) % (i + 1)
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}
