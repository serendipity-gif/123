interface QuizSummaryProps {
  total: number
  answered: number
  correct: number
  accuracy: number
  onHome: () => void
  onRestart: () => void
}

export function QuizSummary({ total, answered, correct, accuracy, onHome, onRestart }: QuizSummaryProps) {
  return (
    <main className="page">
      <header className="topbar">
        <span />
        <h2>答题总结</h2>
        <span />
      </header>
      <section className="panel summary-panel">
        <p>本轮总题数：{total}</p>
        <p>已答题数：{answered}</p>
        <p>答对题数：{correct}</p>
        <p>正确率：{accuracy}%</p>
        <div className="choice-row">
          <button type="button" className="btn" onClick={onHome}>
            返回主页
          </button>
          <button type="button" className="btn primary" onClick={onRestart}>
            重新开始
          </button>
        </div>
      </section>
    </main>
  )
}
