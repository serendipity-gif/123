import { useEffect, useState } from 'react'
import { listFavoriteBanks } from '../db'
import type { Bank } from '../types'

interface FavoriteListProps {
  onBack: () => void
  onOpen: (bank: Bank) => void
}

export function FavoriteList({ onBack, onOpen }: FavoriteListProps) {
  const [banks, setBanks] = useState<Array<Bank & { favoriteCount: number }>>([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    void listFavoriteBanks().then((next) => {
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
        <h2>收藏题目</h2>
        <span />
      </header>
      {!ready ? (
        <section className="empty">
          <p>正在载入收藏题目…</p>
        </section>
      ) : banks.length === 0 ? (
        <section className="empty">
          <p>还没有收藏题目。答题时点击空心星标即可收藏。</p>
        </section>
      ) : (
        <ul className="bank-list">
          {banks.map((bank) => (
            <li key={bank.id} className="bank-item">
              <button type="button" className="bank-main" onClick={() => onOpen(bank)}>
                <strong>{bank.name}</strong>
                <small>{bank.favoriteCount} 道收藏题</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
