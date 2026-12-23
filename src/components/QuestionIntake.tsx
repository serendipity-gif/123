import { useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { ImageCrop } from './ImageCrop'
import { QuestionEditor } from './QuestionEditor'
import { recognizeImages } from '../ocr/engine'
import type { CropRect, OcrPage } from '../ocr/model'
import { parseOcrPage } from '../ocr/parse'
import { emptyDraft, TYPE_LABEL, type DraftQuestion } from '../types'

interface QuestionIntakeProps {
  title: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: (drafts: DraftQuestion[]) => void | Promise<void>
}

function markLowConfidence(draft: DraftQuestion): DraftQuestion {
  const uncertainFields = draft.uncertainFields.includes('manual')
    ? draft.uncertainFields
    : [...draft.uncertainFields, 'manual']
  return { ...draft, needsReview: true, uncertainFields }
}

export function QuestionIntake({ title, confirmLabel, onCancel, onConfirm }: QuestionIntakeProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [crops, setCrops] = useState<Array<CropRect | undefined>>([])
  const [cropIndex, setCropIndex] = useState(0)
  const [pages, setPages] = useState<OcrPage[]>([])
  const [drafts, setDrafts] = useState<DraftQuestion[]>([])
  const [activeImage, setActiveImage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [step, setStep] = useState<'choose' | 'upload' | 'crop' | 'review'>('choose')
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)
  const [confirmUncertain, setConfirmUncertain] = useState(false)

  const uncertainCount = useMemo(
    () => drafts.filter((item) => item.needsReview || item.uncertainFields.length > 0).length,
    [drafts],
  )

  function applyFiles(next: File[]) {
    setFiles(next)
    setCrops(next.map(() => undefined))
    setError('')
  }

  async function runOcr(nextCrops: Array<CropRect | undefined>) {
    setBusy(true)
    setError('')
    try {
      const recognized = await recognizeImages(files, nextCrops, (info) => {
        const pct = Math.round((info.progress || 0) * 100)
        setProgress(`正在本地处理第 ${info.imageIndex + 1}/${info.imageCount} 张（${info.status} ${pct}%）`)
      })
      const parsed: DraftQuestion[] = []
      recognized.forEach((page, index) => {
        if (page.error) return
        const items = parseOcrPage(page, index)
        if (!items.length) {
          const draft = emptyDraft()
          draft.sourceImageIndex = index
          draft.needsReview = true
          draft.uncertainFields = ['stem', 'manual']
          draft.rawText = page.rawText
          parsed.push(draft)
          return
        }
        for (const item of items) {
          parsed.push(page.confidence < 0.6 ? markLowConfidence(item) : item)
        }
      })
      setPages(recognized)
      setDrafts(parsed)
      setActiveImage(0)
      setStep('review')
      const failed = recognized.filter((page) => page.error).length
      if (!parsed.length && failed === recognized.length) {
        setError('所选图片都未能识别。失败图片已单独标记，请对照原图手动补题。')
      } else if (!parsed.length) {
        setError('没有识别出可用题目。系统不会编造题目或答案，请对照原图手动添加。')
      } else if (failed) {
        setError(`有 ${failed} 张图片识别失败，已单独标记，其余结果仍可核对保存。`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '本地识别失败，请重试或改为手动录入。')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  function startManual() {
    setDrafts([emptyDraft('choice')])
    setPages([])
    setStep('review')
    setError('')
  }

  async function confirmDrafts(force = false) {
    const usable = drafts.filter((item) => item.stem.trim())
    if (!usable.length) {
      setError('至少需要一道有题干的题目。')
      return
    }
    if (uncertainCount > 0 && !force) {
      setConfirmUncertain(true)
      return
    }
    setBusy(true)
    try {
      await onConfirm(usable)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
      setConfirmUncertain(false)
    }
  }

  return (
    <section className={step === 'review' ? 'wide-block' : ''}>
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onCancel}>
          返回
        </button>
        <h2>{title}</h2>
        <span />
      </header>

      {step === 'choose' && (
        <section className="panel">
          <p>请选择添加方式。每次新增题目都可以上传图片本地识别，或手动录入。</p>
          <div className="home-actions compact">
            <button type="button" className="home-card primary" onClick={() => setStep('upload')}>
              <strong>上传图片识别</strong>
              <small>可一次上传一张或多张图片，本地 OCR 后先预览再确认</small>
            </button>
            <button type="button" className="home-card" onClick={startManual}>
              <strong>手动录入</strong>
              <small>直接填写题型、题干、选项和正确答案</small>
            </button>
          </div>
        </section>
      )}

      {step === 'upload' && (
        <section className="panel">
          <label className="field">
            <span>上传题目图片（可多张，本地 OCR，不联网）</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => {
                applyFiles(Array.from(event.target.files ?? []))
                event.target.value = ''
              }}
            />
          </label>
          {files.length > 0 && (
            <>
              <p className="muted">已选择 {files.length} 张图片</p>
              <ul className="file-pick-list">
                {files.map((file, index) => (
                  <li key={`${file.name}-${index}`}>
                    <span>
                      {index + 1}. {file.name}
                    </span>
                    <button
                      type="button"
                      className="btn tiny ghost"
                      onClick={() => applyFiles(files.filter((_, fileIndex) => fileIndex !== index))}
                    >
                      移除
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="hint">
            识别前可框选题目区域。系统会预处理图片、过滤状态栏和广告，并把选项、正确答案、用户选择分开。无法确定的内容会标记为待人工确认。
          </p>
          {error && <p className="error">{error}</p>}
          <div className="choice-row">
            <button
              type="button"
              className="btn primary"
              disabled={busy || !files.length}
              onClick={() => {
                setCropIndex(0)
                setStep('crop')
              }}
            >
              下一步：框选或识别
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              重新选择
            </button>
            <button type="button" className="btn" onClick={() => setStep('choose')}>
              返回选择
            </button>
          </div>
        </section>
      )}

      {step === 'crop' && files[cropIndex] && (
        <>
          {progress && <p className="muted">{progress}</p>}
          {error && <p className="error">{error}</p>}
          <ImageCrop
            file={files[cropIndex]}
            index={cropIndex}
            total={files.length}
            onConfirm={(crop) => {
              const next = [...crops]
              next[cropIndex] = crop
              setCrops(next)
              if (cropIndex + 1 < files.length) setCropIndex(cropIndex + 1)
              else void runOcr(next)
            }}
            onSkipAll={() => {
              const next = files.map(() => undefined)
              setCrops(next)
              void runOcr(next)
            }}
          />
        </>
      )}

      {step === 'review' && (
        <>
          <div className="panel">
            <p className="hint">左侧为原图，右侧为全部识别结果。请核对题型、题干、选项和正确答案后再确认。确认后会一次性写入当前题库。</p>
            {uncertainCount > 0 && (
              <p className="warn-text">有 {uncertainCount} 道题待人工确认，保存前请检查。</p>
            )}
            {error && <p className="error">{error}</p>}
          </div>

          <div className="ocr-review">
            <aside className="ocr-original">
              {pages[activeImage] ? (
                <>
                  <div className="choice-row">
                    {pages.map((page, index) => (
                      <button
                        key={page.fileName + index}
                        type="button"
                        className={`btn tiny ${index === activeImage ? 'primary' : ''}`}
                        onClick={() => setActiveImage(index)}
                      >
                        图 {index + 1}
                        {page.error ? ' · 失败' : ''}
                      </button>
                    ))}
                  </div>
                  <img src={pages[activeImage].originalUrl} alt={`原图 ${activeImage + 1}`} />
                  {pages[activeImage].error && (
                    <p className="error">图 {activeImage + 1} 识别失败：{pages[activeImage].error}。已单独标记，不影响其他图片。</p>
                  )}
                  <details className="raw-ocr">
                    <summary>识别原文</summary>
                    <pre>{pages[activeImage].rawText || '（无识别原文）'}</pre>
                  </details>
                </>
              ) : (
                <p className="muted">手动录入，无原图。</p>
              )}
            </aside>
            <div className="ocr-parsed">
              {pages.some((page) => page.error) && (
                <div className="panel">
                  {pages.map((page, index) =>
                    page.error ? (
                      <p key={`${page.fileName}-fail-${index}`} className="error">
                        图 {index + 1}（{page.fileName}）识别失败，已单独标记。
                      </p>
                    ) : null,
                  )}
                </div>
              )}
              {drafts.map((draft, index) => (
                <div key={draft.id}>
                  <p className="muted">
                    {pages.length ? `图 ${draft.sourceImageIndex + 1} · ` : ''}
                    识别题型：{draft.type === 'choice' ? (draft.multiple ? '多选题' : '单选题') : TYPE_LABEL[draft.type]}
                    {draft.needsReview || draft.uncertainFields.length ? ' · 待确认' : ''}
                  </p>
                  <QuestionEditor
                    indexLabel={`第 ${index + 1} 题`}
                    value={draft}
                    onChange={(next) => setDrafts((prev) => prev.map((item) => (item.id === next.id ? next : item)))}
                    onRemove={() => setPendingRemove(draft.id)}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="choice-row sticky-actions">
            <button type="button" className="btn" onClick={() => setDrafts((prev) => [...prev, emptyDraft('choice')])}>
              再补一道手动题
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void confirmDrafts()}>
              {confirmLabel}
            </button>
          </div>
        </>
      )}

      {pendingRemove && (
        <ConfirmDialog
          title="删除题目"
          message="确定删除这道尚未保存的题目吗？"
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => {
            setDrafts((prev) => prev.filter((item) => item.id !== pendingRemove))
            setPendingRemove(null)
          }}
        />
      )}

      {confirmUncertain && (
        <ConfirmDialog
          title="仍有待核对内容"
          message="部分题目仍标记为待人工确认。系统不会替你补全答案。确认这些内容已经人工检查并保存吗？"
          confirmLabel="已核对，保存"
          onCancel={() => setConfirmUncertain(false)}
          onConfirm={() => void confirmDrafts(true)}
        />
      )}
    </section>
  )
}
