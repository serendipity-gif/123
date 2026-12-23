import { useEffect, useRef, useState, type MouseEvent } from 'react'
import type { CropRect } from '../ocr/model'

interface ImageCropProps {
  file: File
  index: number
  total: number
  onConfirm: (crop?: CropRect) => void
  onSkipAll: () => void
}

export function ImageCrop({ file, index, total, onConfirm, onSkipAll }: ImageCropProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [url, setUrl] = useState('')
  const [natural, setNatural] = useState({ width: 1, height: 1 })
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const [rect, setRect] = useState<CropRect | null>(null)

  useEffect(() => {
    const next = URL.createObjectURL(file)
    setUrl(next)
    setRect(null)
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
      if (rect) {
        ctx.strokeStyle = '#1f4e79'
        ctx.lineWidth = 2
        ctx.strokeRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale)
        ctx.fillStyle = 'rgba(31,78,121,0.15)'
        ctx.fillRect(rect.x * scale, rect.y * scale, rect.width * scale, rect.height * scale)
      }
    }
    image.src = url
  }, [url, rect])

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

  return (
    <section className="panel">
      <h3>
        框选题目区域（{index + 1}/{total}）
      </h3>
      <p className="hint">可拖拽框出题目，避开状态栏、广告和底部菜单。不框选则识别整图，系统仍会过滤手机界面文字。</p>
      <canvas
        ref={canvasRef}
        className="crop-canvas"
        onMouseDown={(event) => {
          const p = point(event)
          setDrag(p)
          setRect({ x: p.x, y: p.y, width: 1, height: 1 })
        }}
        onMouseMove={(event) => {
          if (!drag) return
          const p = point(event)
          setRect({
            x: Math.min(drag.x, p.x),
            y: Math.min(drag.y, p.y),
            width: Math.abs(p.x - drag.x),
            height: Math.abs(p.y - drag.y),
          })
        }}
        onMouseUp={() => setDrag(null)}
      />
      <div className="choice-row">
        <button type="button" className="btn primary" onClick={() => onConfirm(rect && rect.width > 12 && rect.height > 12 ? rect : undefined)}>
          {rect && rect.width > 12 ? '按框选区域识别' : '识别整图'}
        </button>
        <button type="button" className="btn" onClick={() => onConfirm(undefined)}>
          跳过框选
        </button>
        <button type="button" className="btn ghost" onClick={onSkipAll}>
          全部使用整图
        </button>
      </div>
    </section>
  )
}
