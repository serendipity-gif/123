import { useEffect, useState } from 'react'
import { countWrongQuestions, getBank, getSession, listQuestions } from '../db'
import type { Bank, QuizMode, QuizSource } from '../types'

interface ModeSelectProps {
  bankId: string
  source?: QuizSource
  onBack: () => void
  onStart: (mode: QuizMode, resume: boolean) => void
  onManage?: () => void
  onWrongBook?: () => void
}

export function ModeSelect({ bankId, source = 'bank', onBack, onStart, onManage, onWrongBook }: ModeSelectProps) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [count, setCount] = useState(0)
  const [wrongCount, setWrongCount] = useState(0)
  const [ready, setReady] = useState(false)
  const [hasSession, setHasSession] = useState(false)
  const [sessionMode, setSessionMode] = useState<QuizMode | null>(null)
  const wrongMode = source === 'wrong'

  useEffect(() => {
    void (async () => {
      const nextBank = await getBank(bankId)
      const questions = await listQuestions(bankId)
      const session = await getSession(bankId, 'bank')
      setBank(nextBank ?? null)
      setCount(questions.length)
      setWrongCount(await countWrongQuestions(bankId))
      setHasSession(Boolean(session && session.questionIds.length))
      setSessionMode(session?.mode ?? null)
      setReady(true)
    })()
  }, [bankId, source])

  const practiceCount = wrongMode ? wrongCount : count

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>{wrongMode ? `${bank?.name ?? '题库'} · 错题本` : (bank?.name ?? '答题')}</h2>
        {onManage ? (
          <button type="button" className="btn" onClick={onManage}>
            管理
          </button>
        ) : (
          <span />
        )}
      </header>
      <section className="panel">
        {!ready ? (
          <p>正在载入…</p>
        ) : wrongMode ? (
          <p>当前错题本共 {practiceCount} 题。练习时只使用这些错题，题目内容与原题库保持同步。</p>
        ) : (
          <p>本题库共 {count} 题。不同题库的题目、答案和注释完全独立。</p>
        )}
        {ready && practiceCount === 0 ? (
          <p className="error">{wrongMode ? '错题本还没有题目。' : '题库还没有题目，请先添加。'}</p>
        ) : ready ? (
          <div className="home-actions compact">
            <button type="button" className="home-card primary" onClick={() => onStart('sequential', false)}>
              <strong>顺序答题</strong>
              <small>
                {wrongMode
                  ? '只按当前错题，依选择题、判断题、连线题、描述题排列'
                  : '按选择题、判断题、连线题、描述题，题型内保持录入顺序'}
              </small>
            </button>
            <button type="button" className="home-card" onClick={() => onStart('shuffle', false)}>
              <strong>乱序答题</strong>
              <small>
                {wrongMode
                  ? '只打乱当前错题本中的题目，题型顺序不变'
                  : '题型顺序不变，题型内随机；本轮顺序固定，不重复不遗漏'}
              </small>
            </button>
            {!wrongMode && hasSession && sessionMode && (
              <button type="button" className="home-card" onClick={() => onStart(sessionMode, true)}>
                <strong>继续上次答题</strong>
                <small>恢复本轮顺序、作答进度和当前位置，与错题本互不影响</small>
              </button>
            )}
            {!wrongMode && onWrongBook && (
              <button type="button" className="home-card" onClick={onWrongBook}>
                <strong>错题本</strong>
                <small>{wrongCount ? `当前有 ${wrongCount} 道错题，可单独顺序或乱序练习` : '还没有错题'}</small>
              </button>
            )}
          </div>
        ) : null}
      </section>
    </main>
  )
}
