import { useMemo, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { ImageCrop } from '../components/ImageCrop'
import { QuestionEditor } from '../components/QuestionEditor'
import { createBank, nextTypeOrder, saveQuestions } from '../db'
import { recognizeImages } from '../ocr/engine'
import type { CropRect, OcrPage } from '../ocr/model'
import { parseOcrPage } from '../ocr/parse'
import { emptyDraft, TYPE_LABEL, type DraftQuestion, type Question } from '../types'

interface CreateBankProps {
  onBack: () => void
  onSaved: (bankId: string) => void
}

export function CreateBank({ onBack, onSaved }: CreateBankProps) {
  const [name, setName] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [crops, setCrops] = useState<Array<CropRect | undefined>>([])
  const [cropIndex, setCropIndex] = useState(0)
  const [pages, setPages] = useState<OcrPage[]>([])
  const [drafts, setDrafts] = useState<DraftQuestion[]>([])
  const [activeImage, setActiveImage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [step, setStep] = useState<'setup' | 'crop' | 'review'>('setup')
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)
  const [confirmUncertain, setConfirmUncertain] = useState(false)

  const uncertainCount = useMemo(
    () => drafts.filter((item) => item.uncertainFields.length > 0).length,
    [drafts],
  )

  async function runOcr(nextCrops: Array<CropRect | undefined>) {
    setBusy(true)
    setError('')
    try {
      const recognized = await recognizeImages(files, nextCrops, (info) => {
        const pct = Math.round((info.progress || 0) * 100)
        setProgress(`正在本地处理第 ${info.imageIndex + 1}/${info.imageCount} 张（${info.status} ${pct}%）`)
      })
      const parsed = recognized.flatMap((page, index) => parseOcrPage(page, index))
      setPages(recognized)
      setDrafts(parsed)
      setActiveImage(0)
      setStep('review')
      if (!parsed.length) {
        setError('没有识别出可用题目。系统不会编造题目或答案，请对照原图手动添加。')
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

  async function saveBank(force = false) {
    if (!name.trim()) {
      setError('请填写题库名称。')
      return
    }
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
      const bank = await createBank(name)
      const counters: Record<string, number> = {}
      const questions: Question[] = []
      for (const draft of usable) {
        const order = counters[draft.type] ?? (await nextTypeOrder(bank.id, draft.type))
        counters[draft.type] = order + 1
        questions.push(draftToQuestion(draft, bank.id, order))
      }
      await saveQuestions(questions)
      onSaved(bank.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
      setConfirmUncertain(false)
    }
  }

  const visibleDrafts = pages.length
    ? drafts.filter((item) => item.sourceImageIndex === activeImage)
    : drafts

  return (
    <main className={`page ${step === 'review' ? 'wide-page' : ''}`}>
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>新建题库</h2>
        <span />
      </header>

      {step === 'setup' && (
        <section className="panel">
          <label className="field">
            <span>题库名称</span>
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：计算机基础" />
          </label>
          <label className="field">
            <span>上传题目图片（可多张，本地 OCR，不联网）</span>
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => {
                const next = Array.from(event.target.files ?? [])
                setFiles(next)
                setCrops(next.map(() => undefined))
              }}
            />
          </label>
          {files.length > 0 && <p className="muted">已选择 {files.length} 张图片</p>}
          <p className="hint">
            识别前可框选题目区域。系统会预处理图片、过滤状态栏和广告，并把选项、正确答案、用户选择分开。无法确定的内容会标记为待人工确认。
          </p>
          {error && <p className="error">{error}</p>}
          <div className="choice-row">
            <button
              type="button"
              className="btn primary"
              disabled={busy || !name.trim() || !files.length}
              onClick={() => {
                setCropIndex(0)
                setStep('crop')
              }}
            >
              下一步：框选或识别
            </button>
            <button type="button" className="btn" disabled={busy || !name.trim()} onClick={startManual}>
              跳过识别，手动录入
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
        <section>
          <div className="panel">
            <label className="field">
              <span>题库名称</span>
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <p className="hint">左侧为原图，右侧为解析结果。请核对题型、题干、选项和正确答案后再保存。</p>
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
                      </button>
                    ))}
                  </div>
                  <img src={pages[activeImage].originalUrl} alt={`原图 ${activeImage + 1}`} />
                  <details className="raw-ocr">
                    <summary>识别原文</summary>
                    <pre>{pages[activeImage].rawText}</pre>
                  </details>
                </>
              ) : (
                <p className="muted">手动录入，无原图。</p>
              )}
            </aside>
            <div className="ocr-parsed">
              {visibleDrafts.map((draft, index) => (
                <div key={draft.id}>
                  <p className="muted">
                    识别题型：{draft.type === 'choice' ? (draft.multiple ? '多选题' : '单选题') : TYPE_LABEL[draft.type]}
                    {draft.needsReview ? ' · 待人工确认' : ''}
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
              手动添加题目
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void saveBank()}>
              确认保存到题库
            </button>
          </div>
        </section>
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
          onConfirm={() => void saveBank(true)}
        />
      )}
    </main>
  )
}

function draftToQuestion(draft: DraftQuestion, bankId: string, typeOrder: number): Question {
  const now = Date.now()
  return {
    id: draft.id,
    bankId,
    type: draft.type,
    typeOrder,
    stem: draft.stem.trim(),
    options: draft.options,
    correctKeys: draft.correctKeys,
    multiple: draft.multiple,
    correctBool: draft.correctBool,
    pairs: draft.pairs.filter((pair) => pair.left.trim() || pair.right.trim()),
    referenceAnswer: draft.referenceAnswer,
    uncertainFields: draft.uncertainFields,
    createdAt: now,
    updatedAt: now,
  }
}
