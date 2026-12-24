import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { CropRect } from '../ocr/model'

interface ImageCropProps {
  file: File
  index: number
  total: number
  crop?: CropRect
  skipped?: boolean
  onChange: (crop: CropRect | undefined) => void
  onPrev: () => void
  onNext: () => void
  onSkip: () => void
  onBack?: () => void
}

type DragMode = 'draw' | 'move' | 'resize'

export function ImageCrop({ file, index, total, crop, skipped, onChange, onPrev, onNext, onSkip, onBack }: ImageCropProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [url, setUrl] = useState('')
  const [natural, setNatural] = useState({ width: 1, height: 1 })
  const [drag, setDrag] = useState<{ x: number; y: number; mode: DragMode; origin?: CropRect } | null>(null)
  const rect = crop ?? null
  const validRect = Boolean(rect && rect.width > 12 && rect.height > 12)
  const last = index + 1 >= total

  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])

  useEffect(() => {
    if (!url) return
    const image = new Image()
    image.onload = () => {
      setNatural({ width: image.naturalWidth, height: image.naturalHeight })
      const canvas = canvasRef.current
      if (!canvas) return
      const maxW = 520
      const scale = Math.min(1, maxW / image.naturalWidth)
      canvas.width = Math.round(image.naturalWidth * scale)
      canvas.height = Math.round(image.naturalHeight * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      if (rect && !skipped) {
        ctx.strokeStyle = '#1f4e79'
        ctx.lineWidth = 2
        ctx.strokeRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale)
        ctx.fillStyle = 'rgba(31,78,121,0.15)'
        ctx.fillRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale)
      }
    }
    image.src = url
  }, [url, rect, skipped])

  function point(event: MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const box = canvas.getBoundingClientRect()
    const scaleX = natural.width / box.width
    const scaleY = natural.height / box.height
    return {
      x: (event.clientX - box.left) * scaleX,
      y: (event.clientY - box.top) * scaleY,
    }
  }

  function hitMode(p: { x: number; y: number }): DragMode {
    if (!rect) return 'draw'
    const edge = 18
    const inside = p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height
    const nearCorner =
      Math.abs(p.x - (rect.x + rect.width)) <= edge && Math.abs(p.y - (rect.y + rect.height)) <= edge
    if (nearCorner) return 'resize'
    if (inside) return 'move'
    return 'draw'
  }

  return (
    <section className="panel">
      <h3>
        确认题目框选（{index + 1}/{total}）
      </h3>
      <p className="hint">
        系统已自动框出题目区域，并尽量避开状态栏、广告、答题统计和底部按钮。可拖动或拉伸方框，也可重画本张。确认完全部图片后才会开始识别。
      </p>
      {skipped && <p className="warn-text">本张已跳过，不会识别，也不会编造题目。</p>}
      <canvas
        ref={canvasRef}
        className="crop-canvas"
        onMouseDown={(event) => {
          if (skipped) return
          const p = point(event)
          const mode = hitMode(p)
          setDrag({ x: p.x, y: p.y, mode, origin: rect ?? undefined })
          if (mode === 'draw') onChange({ x: p.x, y: p.y, width: 1, height: 1 })
        }}
        onMouseMove={(event) => {
          if (!drag || skipped) return
          const p = point(event)
          if (drag.mode === 'draw') {
            onChange({
              x: Math.min(drag.x, p.x),
              y: Math.min(drag.y, p.y),
              width: Math.abs(p.x - drag.x),
              height: Math.abs(p.y - drag.y),
            })
            return
          }
          if (!drag.origin) return
          if (drag.mode === 'move') {
            onChange({
              ...drag.origin,
              x: Math.max(0, drag.origin.x + (p.x - drag.x)),
              y: Math.max(0, drag.origin.y + (p.y - drag.y)),
            })
            return
          }
          onChange({
            ...drag.origin,
            width: Math.max(12, drag.origin.width + (p.x - drag.x)),
            height: Math.max(12, drag.origin.height + (p.y - drag.y)),
          })
        }}
        onMouseUp={() => setDrag(null)}
      />
      <footer className="quiz-nav intake-nav">
        <button type="button" className="btn" disabled={index === 0} onClick={onPrev}>
          上一题
        </button>
        <button type="button" className="btn primary" disabled={!skipped && !validRect} onClick={onNext}>
          {last ? '确认框选并识别' : '下一题'}
        </button>
      </footer>
      <div className="choice-row">
        <button type="button" className="btn" onClick={() => onChange(undefined)}>
          重画本张
        </button>
        <button type="button" className="btn" onClick={onSkip}>
          跳过本张
        </button>
        {onBack && (
          <button type="button" className="btn ghost" onClick={onBack}>
            返回
          </button>
        )}
      </div>
    </section>
  )
}
