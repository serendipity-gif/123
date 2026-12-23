import { useState } from 'react'
import { QuestionIntake } from '../components/QuestionIntake'
import { createBank, nextTypeOrder, saveDraftNotes, saveQuestions } from '../db'
import { draftToQuestion } from '../draft'
import { TYPE_LABEL, type DraftQuestion, type Question } from '../types'

interface CreateBankProps {
  onBack: () => void
  onSaved: (bankId: string) => void
}

export function CreateBank({ onBack, onSaved }: CreateBankProps) {
  const [name, setName] = useState('')
  const [drafts, setDrafts] = useState<DraftQuestion[]>([])
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function saveBank() {
    if (!name.trim()) {
      setError('请填写题库名称。')
      return
    }
    const usable = drafts.filter((item) => item.stem.trim())
    if (!usable.length) {
      setError('至少需要一道有题干的题目。')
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
      await saveDraftNotes(bank.id, usable)
      onSaved(bank.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  if (adding) {
    return (
      <main className="page wide-page">
        <QuestionIntake
          title={drafts.length ? '继续添加题目' : '新增题目'}
          confirmLabel="确认加入本题库"
          onCancel={() => setAdding(false)}
          onConfirm={(next) => {
            setDrafts((prev) => [...prev, ...next])
            setAdding(false)
            setError('')
          }}
        />
      </main>
    )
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

      <section className="panel">
        <label className="field">
          <span>题库名称</span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：计算机基础" />
        </label>
        <p className="hint">每次新增或继续添加题目，都可以上传图片本地识别，或改为手动录入。识别后会先预览，确认后再写入本题库。</p>
        {error && <p className="error">{error}</p>}
        <div className="choice-row">
          <button
            type="button"
            className="btn primary"
            disabled={!name.trim()}
            onClick={() => setAdding(true)}
          >
            {drafts.length ? '继续添加题目' : '新增题目'}
          </button>
          <button type="button" className="btn" disabled={busy || !drafts.length} onClick={() => void saveBank()}>
            确认保存到题库
          </button>
        </div>
      </section>

      {drafts.length > 0 && (
        <section className="panel">
          <h3>待保存题目（{drafts.length}）</h3>
          <ul className="manage-list">
            {drafts.map((draft, index) => (
              <li key={draft.id}>
                <div>
                  <strong>
                    {index + 1}. [{TYPE_LABEL[draft.type]}] {draft.stem}
                  </strong>
                </div>
                <button
                  type="button"
                  className="btn tiny danger"
                  onClick={() => setDrafts((prev) => prev.filter((item) => item.id !== draft.id))}
                >
                  移除
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
