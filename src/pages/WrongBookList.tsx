import { useEffect, useState } from 'react'
import { listWrongBookBanks } from '../db'
import type { Bank } from '../types'

interface WrongBookListProps {
  onBack: () => void
  onOpen: (bank: Bank) => void
}

export function WrongBookList({ onBack, onOpen }: WrongBookListProps) {
  const [banks, setBanks] = useState<Array<Bank & { wrongCount: number }>>([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    void listWrongBookBanks().then((next) => {
      setBanks(next)
      setReady(true)
    })
  }, [])

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>错题本</h2>
        <span />
      </header>
      {!ready ? (
        <section className="empty">
          <p>正在载入错题本…</p>
        </section>
      ) : banks.length === 0 ? (
        <section className="empty">
          <p>错题本是空的。正常答题时答错的题目会自动加入这里。</p>
        </section>
      ) : (
        <ul className="bank-list">
          {banks.map((bank) => (
            <li key={bank.id} className="bank-item">
              <button type="button" className="bank-main" onClick={() => onOpen(bank)}>
                <strong>{bank.name}</strong>
                <small>{bank.wrongCount} 道错题</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
