import { useEffect, useState } from 'react'
import { getBank, listFavoriteQuestionIds, listQuestions } from '../db'
import { TYPE_LABEL, type Bank, type Question, type QuizMode } from '../types'

interface FavoriteBankProps {
  bankId: string
  onBack: () => void
  onStart: (mode: QuizMode) => void
}

export function FavoriteBank({ bankId, onBack, onStart }: FavoriteBankProps) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [questions, setQuestions] = useState<Question[]>([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    void (async () => {
      const nextBank = await getBank(bankId)
      const ids = new Set(await listFavoriteQuestionIds(bankId))
      const list = (await listQuestions(bankId)).filter((item) => ids.has(item.id))
      setBank(nextBank ?? null)
      setQuestions(list)
      setReady(true)
    })()
  }, [bankId])

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>{bank?.name ?? '收藏题目'}</h2>
        <span />
      </header>
      <section className="panel">
        {!ready ? (
          <p>正在载入…</p>
        ) : (
          <p>本题库共收藏 {questions.length} 题。题目、答案和注释仍与原题库同步。</p>
        )}
        {ready && questions.length === 0 ? (
          <p className="error">本题库暂无收藏题目。</p>
        ) : ready ? (
          <div className="home-actions compact">
            <button type="button" className="home-card primary" onClick={() => onStart('sequential')}>
              <strong>顺序答题</strong>
              <small>只按当前收藏题，依选择题、判断题、连线题、描述题排列</small>
            </button>
            <button type="button" className="home-card" onClick={() => onStart('shuffle')}>
              <strong>乱序答题</strong>
              <small>只打乱当前收藏题，题型顺序不变</small>
            </button>
          </div>
        ) : null}
      </section>
      {ready && questions.length > 0 && (
        <section className="panel">
          <h3>收藏题目</h3>
          <ul className="manage-list">
            {questions.map((question, index) => (
              <li key={question.id}>
                <div>
                  <strong>
                    {index + 1}. [{TYPE_LABEL[question.type]}] {question.stem}
                  </strong>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
