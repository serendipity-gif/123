import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { QuestionEditor } from '../components/QuestionEditor'
import { QuestionIntake } from '../components/QuestionIntake'
import { deleteQuestion, getBank, getNote, listQuestions, nextTypeOrder, renameBank, saveDraftNotes, saveNote, saveQuestion, saveQuestions } from '../db'
import { draftToQuestion } from '../draft'
import {
  questionToDraft,
  TYPE_LABEL,
  type Bank,
  type DraftQuestion,
  type Question,
  type QuestionType,
} from '../types'

interface BankManageProps {
  bankId: string
  onBack: () => void
}

export function BankManage({ bankId, onBack }: BankManageProps) {
  const [bank, setBank] = useState<Bank | null>(null)
  const [questions, setQuestions] = useState<Question[]>([])
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<DraftQuestion | null>(null)
  const [adding, setAdding] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<Question | null>(null)
  const [status, setStatus] = useState('')
  const saveTimer = useRef<number | null>(null)
  const editingBaseRef = useRef<Question | null>(null)

  async function refresh() {
    const nextBank = await getBank(bankId)
    const nextQuestions = await listQuestions(bankId)
    setBank(nextBank ?? null)
    setName(nextBank?.name ?? '')
    setQuestions(nextQuestions)
  }

  useEffect(() => {
    void refresh()
  }, [bankId])

  async function persistDraft(draft: DraftQuestion, existing?: Question | null) {
    const typeOrder =
      existing && existing.type === draft.type ? existing.typeOrder : await nextTypeOrder(bankId, draft.type)
    const now = Date.now()
    const question: Question = {
      id: draft.id,
      bankId,
      type: draft.type,
      typeOrder,
      stem: draft.stem.trim(),
      options: draft.options,
      correctKeys: draft.correctKeys,
      multiple: draft.multiple,
      correctBool: draft.correctBool,
      pairs: draft.pairs,
      referenceAnswer: draft.referenceAnswer,
      uncertainFields: [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    }
    await saveQuestion(question)
    await saveNote({
      questionId: question.id,
      bankId,
      text: draft.note,
      updatedAt: Date.now(),
    })
    editingBaseRef.current = question
    setStatus('已自动保存')
    await refresh()
  }

  function scheduleSave(draft: DraftQuestion) {
    if (saveTimer.current) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      if (draft.stem.trim()) void persistDraft(draft, editingBaseRef.current)
    }, 300)
  }

  async function saveNewDrafts(drafts: DraftQuestion[]) {
    const counters: Record<string, number> = {}
    const next: Question[] = []
    for (const draft of drafts) {
      const order = counters[draft.type] ?? (await nextTypeOrder(bankId, draft.type))
      counters[draft.type] = order + 1
      next.push(draftToQuestion(draft, bankId, order))
    }
    await saveQuestions(next)
    await saveDraftNotes(bankId, drafts)
    setAdding(false)
    setStatus(`已添加 ${next.length} 道题`)
    await refresh()
  }

  if (!bank) {
    return (
      <main className="page">
        <p>题库不存在或已被删除。</p>
        <button type="button" className="btn" onClick={onBack}>
          返回
        </button>
      </main>
    )
  }

  if (adding) {
    return (
      <main className="page wide-page">
        <QuestionIntake
          title={questions.length ? '继续添加题目' : '新增题目'}
          confirmLabel="确认保存到当前题库"
          onCancel={() => setAdding(false)}
          onConfirm={(drafts) => saveNewDrafts(drafts)}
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
        <h2>管理题库</h2>
        <span className="muted">{status}</span>
      </header>

      <section className="panel">
        <label className="field">
          <span>题库名称</span>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value)
            }}
            onBlur={() => {
              if (name.trim() && name.trim() !== bank.name) {
                void renameBank(bank.id, name).then(() => {
                  setStatus('题库名称已保存')
                  return refresh()
                })
              }
            }}
          />
        </label>
        <p className="hint">每次新增或继续添加题目，都可以上传图片本地识别，或改为手动录入。识别后会先预览，确认后再写入当前题库。</p>
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>
          {questions.length ? '继续添加题目' : '新增题目'}
        </button>
      </section>

      {editing && (
        <section>
          <QuestionEditor
            value={editing}
            indexLabel="编辑题目"
            onChange={(next) => {
              setEditing(next)
              scheduleSave(next)
            }}
          />
          <button type="button" className="btn" onClick={() => setEditing(null)}>
            完成编辑
          </button>
        </section>
      )}

      {(['choice', 'truefalse', 'matching', 'description'] as QuestionType[]).map((type) => {
        const group = questions.filter((item) => item.type === type)
        return (
          <section key={type} className="panel">
            <h3>
              {TYPE_LABEL[type]}（{group.length}）
            </h3>
            {group.length === 0 && <p className="muted">暂无此类题目</p>}
            <ul className="manage-list">
              {group.map((question, index) => (
                <li key={question.id}>
                  <div>
                    <strong>
                      {index + 1}. {question.stem}
                    </strong>
                  </div>
                  <div className="bank-side">
                    <button
                      type="button"
                      className="btn tiny"
                      onClick={() => {
                        void getNote(question.id).then((stored) => {
                          setEditing({ ...questionToDraft(question), note: stored?.text ?? '' })
                          editingBaseRef.current = question
                        })
                      }}
                    >
                      编辑
                    </button>
                    <button type="button" className="btn tiny danger" onClick={() => setPendingDelete(question)}>
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}

      {pendingDelete && (
        <ConfirmDialog
          title="删除题目"
          message="确定删除这道题吗？对应注释也会一起删除。"
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            void deleteQuestion(pendingDelete.id).then(() => {
              setPendingDelete(null)
              if (editing?.id === pendingDelete.id) setEditing(null)
              return refresh()
            })
          }}
        />
      )}
    </main>
  )
}
