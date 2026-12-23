import { TYPE_LABEL, type QuestionType } from '../types'
import type { TypeSummary } from '../quiz'

interface QuizSummaryProps {
  total: number
  answered: number
  correct: number
  accuracy: number
  groups: TypeSummary[]
  onHome: () => void
  onRestart: () => void
}

export function QuizSummary({ total, answered, correct, accuracy, groups, onHome, onRestart }: QuizSummaryProps) {
  return (
    <main className="page">
      <header className="topbar">
        <span />
        <h2>答题总结</h2>
        <span />
      </header>
      <section className="panel summary-panel">
        <h3>本轮合计</h3>
        <p>本轮总题数：{total}</p>
        <p>已答题数：{answered}</p>
        <p>答对题数：{correct}</p>
        <p>正确率：{accuracy}%</p>
      </section>
      {groups.map((group) => (
        <section key={group.type} className="panel summary-panel">
          <h3>{TYPE_LABEL[group.type as QuestionType]}</h3>
          <p>本板块总题数：{group.total}</p>
          <p>已答题数：{group.answered}</p>
          <p>答对题数：{group.correct}</p>
          <p>正确率：{group.accuracy}%</p>
        </section>
      ))}
      <div className="choice-row">
        <button type="button" className="btn" onClick={onHome}>
          返回主页
        </button>
        <button type="button" className="btn primary" onClick={onRestart}>
          重新开始
        </button>
      </div>
    </main>
  )
}
