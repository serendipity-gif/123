import { useMemo, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { QuestionEditor } from '../components/QuestionEditor'
import { createBank, nextTypeOrder, saveQuestions } from '../db'
import { recognizeImages } from '../ocr/engine'
import { parseOcrText } from '../ocr/parse'
import { emptyDraft, type DraftQuestion, type Question } from '../types'

interface CreateBankProps {
  onBack: () => void
  onSaved: (bankId: string) => void
}

export function CreateBank({ onBack, onSaved }: CreateBankProps) {
  const [name, setName] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [drafts, setDrafts] = useState<DraftQuestion[]>([])
  const [rawText, setRawText] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [step, setStep] = useState<'setup' | 'review'>('setup')
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)
  const [confirmUncertain, setConfirmUncertain] = useState(false)

  const uncertainCount = useMemo(
    () => drafts.filter((item) => item.uncertainFields.length > 0).length,
    [drafts],
  )

  async function runOcr() {
    if (!files.length) {
      setError('请先选择一张或多张图片。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const text = await recognizeImages(files, (info) => {
        const pct = Math.round((info.progress || 0) * 100)
        setProgress(`正在本地识别第 ${info.imageIndex + 1}/${info.imageCount} 张（${info.status} ${pct}%）`)
      })
      setRawText(text)
      const parsed = parseOcrText(text)
      setDrafts(parsed)
      setStep('review')
      if (!parsed.length) {
        setError('没有识别出可用题目。系统不会编造题目或答案，请对照原文手动添加。')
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
    setRawText('')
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

  return (
    <main className="page">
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
              onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
            />
          </label>
          {files.length > 0 && <p className="muted">已选择 {files.length} 张图片</p>}
          <p className="hint">
            识别结果只作辅助。无法确定的题型、题干、选项或答案会标记为待核对，不会自动编造。
          </p>
          {error && <p className="error">{error}</p>}
          {progress && <p className="muted">{progress}</p>}
          <div className="choice-row">
            <button type="button" className="btn primary" disabled={busy || !name.trim()} onClick={() => void runOcr()}>
              {busy ? '识别中…' : '开始识别'}
            </button>
            <button type="button" className="btn" disabled={busy || !name.trim()} onClick={startManual}>
              跳过识别，手动录入
            </button>
          </div>
        </section>
      )}

      {step === 'review' && (
        <section>
          <div className="panel">
            <label className="field">
              <span>题库名称</span>
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <p className="hint">
              请逐题核对。可改题干、选项、答案、题型，也可手动添加或删除题目。确认后才会写入本地题库。
            </p>
            {uncertainCount > 0 && (
              <p className="warn-text">有 {uncertainCount} 道题含待核对内容，保存前请人工确认。</p>
            )}
            {error && <p className="error">{error}</p>}
            {rawText && (
              <details className="raw-ocr">
                <summary>全部识别原文</summary>
                <pre>{rawText}</pre>
              </details>
            )}
          </div>
          {drafts.map((draft, index) => (
            <QuestionEditor
              key={draft.id}
              indexLabel={`第 ${index + 1} 题`}
              value={draft}
              onChange={(next) => setDrafts((prev) => prev.map((item) => (item.id === next.id ? next : item)))}
              onRemove={() => setPendingRemove(draft.id)}
            />
          ))}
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
          message="部分题目的题型、题干或答案仍标记为待核对。系统不会替你补全答案。确认这些内容已经人工检查并保存吗？"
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
