import { useEffect, useState } from 'react'
import { getBank, getSession, listQuestions } from '../db'
import type { Bank, QuizMode } from '../types'

interface ModeSelectProps {
  bankId: string
  onBack: () => void
  onStart: (mode: QuizMode, resume: boolean) => void
  onManage: () => void
}

export function ModeSelect({ bankId, onBack, onStart, onManage }: ModeSelectProps) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [count, setCount] = useState(0)
  const [hasSession, setHasSession] = useState(false)
  const [sessionMode, setSessionMode] = useState<QuizMode | null>(null)

  useEffect(() => {
    void (async () => {
      const nextBank = await getBank(bankId)
      const questions = await listQuestions(bankId)
      const session = await getSession(bankId)
      setBank(nextBank ?? null)
      setCount(questions.length)
      setHasSession(Boolean(session && session.questionIds.length))
      setSessionMode(session?.mode ?? null)
    })()
  }, [bankId])

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>{bank?.name ?? '答题'}</h2>
        <button type="button" className="btn" onClick={onManage}>
          管理
        </button>
      </header>
      <section className="panel">
        <p>本题库共 {count} 题。不同题库的题目、答案和注释完全独立。</p>
        {count === 0 ? (
          <p className="error">题库还没有题目，请先添加。</p>
        ) : (
          <div className="home-actions compact">
            <button type="button" className="home-card primary" onClick={() => onStart('sequential', false)}>
              <strong>顺序答题</strong>
              <small>按选择题、判断题、连线题、描述题，题型内保持录入顺序</small>
            </button>
            <button type="button" className="home-card" onClick={() => onStart('shuffle', false)}>
              <strong>乱序答题</strong>
              <small>题型顺序不变，题型内随机；本轮顺序固定，不重复不遗漏</small>
            </button>
            {hasSession && sessionMode && (
              <button type="button" className="home-card" onClick={() => onStart(sessionMode, true)}>
                <strong>继续上次答题</strong>
                <small>恢复本轮顺序、作答进度和当前位置</small>
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
