interface NumberGridProps {
  total: number
  currentIndex: number
  submitted: boolean[]
  onJump: (index: number) => void
  onClose: () => void
}

export function NumberGrid({ total, currentIndex, submitted, onJump, onClose }: NumberGridProps) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="dialog grid-dialog" onClick={(event) => event.stopPropagation()}>
        <header className="grid-head">
          <h3>题号跳转</h3>
          <button type="button" className="btn tiny ghost" onClick={onClose}>
            关闭
          </button>
        </header>
        <p className="muted">点击题号即可跳转。窗口可滚动，适合题目较多时使用。</p>
        <div className="number-grid">
          {Array.from({ length: total }, (_, index) => (
            <button
              key={index}
              type="button"
              className={`num-cell ${index === currentIndex ? 'current' : ''} ${submitted[index] ? 'done' : ''}`}
              onClick={() => onJump(index)}
            >
              {index + 1}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
