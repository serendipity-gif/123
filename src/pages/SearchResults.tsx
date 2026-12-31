import { useEffect, useMemo, useRef, useState } from 'react'
import { QuestionSearch } from '../components/QuestionSearch'
import { listBanks } from '../db'
import { filterSearchRecords, loadSearchFilters, loadSearchIndex, type SearchRecord } from '../search'
import type { Bank } from '../types'

interface SearchResultsProps {
  query: string
  onBack: () => void
  onOpenQuestion: (record: SearchRecord) => void
}

const PAGE_SIZE = 20

export function SearchResults({ query, onBack, onOpenQuestion }: SearchResultsProps) {
  const [banks, setBanks] = useState<Bank[]>([])
  const [records, setRecords] = useState<SearchRecord[]>([])
  const [visible, setVisible] = useState(PAGE_SIZE)
  const [liveQuery, setLiveQuery] = useState(query)
  const [filtersTick, setFiltersTick] = useState(0)
  const sentinelRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    void Promise.all([listBanks(), loadSearchIndex()]).then(([nextBanks, nextRecords]) => {
      setBanks(nextBanks)
      setRecords(nextRecords)
    })
  }, [])

  const matches = useMemo(() => {
    void filtersTick
    return filterSearchRecords(records, liveQuery, loadSearchFilters())
  }, [records, liveQuery, filtersTick])

  useEffect(() => {
    const node = sentinelRef.current
    if (!node) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible((count) => Math.min(matches.length, count + PAGE_SIZE))
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [matches.length])

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>搜索结果</h2>
        <span />
      </header>
      <QuestionSearch
        banks={banks}
        initialQuery={query}
        hideDropdown
        onQueryChange={setLiveQuery}
        onFiltersChange={() => setFiltersTick((value) => value + 1)}
        onOpenQuestion={onOpenQuestion}
        onOpenResults={() => setFiltersTick((value) => value + 1)}
      />
      <p className="muted">
        {liveQuery.trim() ? `关键词「${liveQuery.trim()}」` : '未输入关键词'}，共 {matches.length} 题。向下滚动可继续加载。
      </p>
      {matches.length === 0 ? (
        <section className="empty">
          <p>没有符合条件的题目。</p>
        </section>
      ) : (
        <ul className="search-result-list">
          {matches.slice(0, visible).map((record) => (
            <li key={record.question.id}>
              <button type="button" className="search-result" onClick={() => onOpenQuestion(record)}>
                <strong>{record.bankName}</strong>
                <span>{record.typeLabel}</span>
                <small>{record.summary}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div ref={sentinelRef} className="search-sentinel" />
    </main>
  )
}
