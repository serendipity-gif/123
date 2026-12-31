import { useEffect, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { QuestionSearch } from '../components/QuestionSearch'
import { countQuestions, deleteBank, listBanks, renameBank } from '../db'
import type { SearchRecord } from '../search'
import type { Bank } from '../types'

interface BankListProps {
  onBack: () => void
  onOpen: (bank: Bank) => void
  onManage: (bank: Bank) => void
  onCreate: () => void
  onSearchQuestion: (record: SearchRecord) => void
  onSearchResults: (query: string) => void
}

export function BankList({ onBack, onOpen, onManage, onCreate, onSearchQuestion, onSearchResults }: BankListProps) {
  const [banks, setBanks] = useState<Bank[]>([])
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [pendingDelete, setPendingDelete] = useState<Bank | null>(null)

  async function refresh() {
    const next = await listBanks()
    setBanks(next)
    const nextCounts: Record<string, number> = {}
    for (const bank of next) {
      nextCounts[bank.id] = await countQuestions(bank.id)
    }
    setCounts(nextCounts)
  }

  useEffect(() => {
    void refresh()
  }, [])

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>选择题库</h2>
        <button type="button" className="btn" onClick={onCreate}>
          新建
        </button>
      </header>
      <QuestionSearch banks={banks} onOpenQuestion={onSearchQuestion} onOpenResults={onSearchResults} />
      {banks.length === 0 ? (
        <section className="empty">
          <p>还没有题库。先新建一个，再开始答题。</p>
          <button type="button" className="btn primary" onClick={onCreate}>
            新建题库
          </button>
        </section>
      ) : (
        <ul className="bank-list">
          {banks.map((bank) => (
            <li key={bank.id} className="bank-item">
              {editingId === bank.id ? (
                <form
                  className="rename-form"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void renameBank(bank.id, editingName).then(() => {
                      setEditingId(null)
                      return refresh()
                    })
                  }}
                >
                  <input
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    autoFocus
                  />
                  <button type="submit" className="btn tiny primary" disabled={!editingName.trim()}>
                    保存
                  </button>
                  <button type="button" className="btn tiny ghost" onClick={() => setEditingId(null)}>
                    取消
                  </button>
                </form>
              ) : (
                <>
                  <button type="button" className="bank-main" onClick={() => onOpen(bank)}>
                    <strong>{bank.name}</strong>
                    <small>{counts[bank.id] ?? 0} 题</small>
                  </button>
                  <div className="bank-side">
                    <button
                      type="button"
                      className="btn tiny ghost"
                      onClick={() => {
                        setEditingId(bank.id)
                        setEditingName(bank.name)
                      }}
                    >
                      重命名
                    </button>
                    <button type="button" className="btn tiny" onClick={() => onManage(bank)}>
                      管理
                    </button>
                    <button type="button" className="btn tiny danger" onClick={() => setPendingDelete(bank)}>
                      删除
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {pendingDelete && (
        <ConfirmDialog
          title="删除题库"
          message={`确定删除题库「${pendingDelete.name}」吗？其中的题目、答案和注释都会一起删除，且无法恢复。`}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            void deleteBank(pendingDelete.id).then(() => {
              setPendingDelete(null)
              return refresh()
            })
          }}
        />
      )}
    </main>
  )
}
