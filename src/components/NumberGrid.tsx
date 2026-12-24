import { QUESTION_TYPES, TYPE_LABEL, type AnswerCardStatus, type QuestionType } from '../types'

export interface NumberGridItem {
  index: number
  type: QuestionType
  status: AnswerCardStatus
}

interface NumberGridProps {
  items: NumberGridItem[]
  currentIndex: number
  onJump: (index: number) => void
  onClose: () => void
  onHandIn?: () => void
}

const STATUS_LABEL: Record<AnswerCardStatus, string> = {
  unanswered: '未作答',
  correct: '答对',
  wrong: '答错',
}

export function NumberGrid({ items, currentIndex, onJump, onClose, onHandIn }: NumberGridProps) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="dialog grid-dialog" onClick={(event) => event.stopPropagation()}>
        <header className="grid-head">
          <h3>题号跳转</h3>
          <button type="button" className="btn tiny ghost" onClick={onClose}>
            关闭
          </button>
        </header>
        <p className="muted">按题型分组。点击题号会跳到当前顺序或乱序中的对应题目。题目较多时可滚动查看。</p>
        <p className="grid-legend">
          <span className="legend-unanswered">未作答</span>
          <span className="legend-correct">答对</span>
          <span className="legend-wrong">答错</span>
        </p>
        <div className="grid-scroll">
          {QUESTION_TYPES.map((type) => {
            const group = items.filter((item) => item.type === type)
            if (!group.length) return null
            return (
              <section key={type} className="grid-group">
                <h4>{TYPE_LABEL[type]}</h4>
                <div className="number-grid">
                  {group.map((item) => {
                    const current = item.index === currentIndex
                    return (
                      <button
                        key={item.index}
                        type="button"
                        className={`num-cell ${item.status} ${current ? 'current' : ''}`}
                        aria-label={`第 ${item.index + 1} 题，${STATUS_LABEL[item.status]}${current ? '，当前' : ''}`}
                        onClick={() => onJump(item.index)}
                      >
                        <span>{item.index + 1}</span>
                        {current && <small>当前</small>}
                      </button>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
        {onHandIn && (
          <div className="grid-handin">
            <button type="button" className="btn primary" onClick={onHandIn}>
              交卷
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
