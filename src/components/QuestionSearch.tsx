import { useEffect, useMemo, useRef, useState } from 'react'
import {
  filterSearchRecords,
  loadSearchFilters,
  loadSearchIndex,
  saveSearchFilters,
  SEARCH_FILTER_OPEN_KEY,
  type SearchFilters,
  type SearchRecord,
  type SearchScope,
  type SearchStatusFilter,
  type SearchTypeFilter,
} from '../search'
import type { Bank } from '../types'

interface QuestionSearchProps {
  banks: Bank[]
  initialQuery?: string
  hideDropdown?: boolean
  onQueryChange?: (query: string) => void
  onFiltersChange?: () => void
  onOpenQuestion: (record: SearchRecord) => void
  onOpenResults: (query: string) => void
}

const TYPE_OPTIONS: Array<{ id: SearchTypeFilter; label: string }> = [
  { id: 'single', label: '单选' },
  { id: 'multiple', label: '多选' },
  { id: 'truefalse', label: '判断' },
  { id: 'matching', label: '连线' },
  { id: 'description', label: '描述' },
]

const STATUS_OPTIONS: Array<{ id: SearchStatusFilter; label: string }> = [
  { id: 'unanswered', label: '未作答' },
  { id: 'correct', label: '已答对' },
  { id: 'wrong', label: '已答错' },
  { id: 'favorite', label: '已收藏' },
]

const SCOPE_OPTIONS: Array<{ id: SearchScope; label: string }> = [
  { id: 'stem', label: '题干' },
  { id: 'options', label: '选项' },
  { id: 'note', label: '注释' },
]

function toggleValue<T extends string>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value]
}

export function QuestionSearch({
  banks,
  initialQuery = '',
  hideDropdown = false,
  onQueryChange,
  onFiltersChange,
  onOpenQuestion,
  onOpenResults,
}: QuestionSearchProps) {
  const [query, setQuery] = useState(initialQuery)
  const [filters, setFilters] = useState<SearchFilters>(() => loadSearchFilters())
  const [records, setRecords] = useState<SearchRecord[]>([])
  const [open, setOpen] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(() => localStorage.getItem(SEARCH_FILTER_OPEN_KEY) === '1')
  const boxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    void loadSearchIndex().then(setRecords)
  }, [banks])

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    return () => window.removeEventListener('mousedown', onPointerDown)
  }, [])

  const matches = useMemo(() => filterSearchRecords(records, query, filters), [records, query, filters])

  function updateFilters(next: SearchFilters) {
    setFilters(next)
    saveSearchFilters(next)
    onFiltersChange?.()
  }

  return (
    <section className="panel search-panel" ref={boxRef}>
      <div className="search-input-row">
        <label className="field">
          <span>搜索题目</span>
          <input
            value={query}
            placeholder="输入关键词，边输入边匹配；按回车查看全部结果"
            onChange={(event) => {
              setQuery(event.target.value)
              onQueryChange?.(event.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                setOpen(false)
                onOpenResults(query)
              }
            }}
          />
        </label>
        <button
          type="button"
          className="filter-toggle"
          aria-expanded={filtersOpen}
          aria-label={filtersOpen ? '收起筛选条件' : '展开筛选条件'}
          onClick={() => {
            const next = !filtersOpen
            setFiltersOpen(next)
            localStorage.setItem(SEARCH_FILTER_OPEN_KEY, next ? '1' : '0')
          }}
        >
          {filtersOpen ? '▲' : '▼'}
        </button>
      </div>

      {filtersOpen && (
      <div className="search-filters">
        <fieldset>
          <legend>题库</legend>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={filters.bankIds.length === 0}
              onChange={() => updateFilters({ ...filters, bankIds: [] })}
            />
            全部
          </label>
          {banks.map((bank) => (
            <label key={bank.id} className="inline-check">
              <input
                type="checkbox"
                checked={filters.bankIds.length === 0 || filters.bankIds.includes(bank.id)}
                onChange={() => {
                  const current = filters.bankIds.length ? filters.bankIds : banks.map((item) => item.id)
                  const next = toggleValue(current, bank.id)
                  updateFilters({ ...filters, bankIds: next.length === banks.length ? [] : next })
                }}
              />
              {bank.name}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>题型</legend>
          {TYPE_OPTIONS.map((item) => (
            <label key={item.id} className="inline-check">
              <input
                type="checkbox"
                checked={filters.types.includes(item.id)}
                onChange={() => updateFilters({ ...filters, types: toggleValue(filters.types, item.id) })}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>状态</legend>
          {STATUS_OPTIONS.map((item) => (
            <label key={item.id} className="inline-check">
              <input
                type="checkbox"
                checked={filters.statuses.includes(item.id)}
                onChange={() => updateFilters({ ...filters, statuses: toggleValue(filters.statuses, item.id) })}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>错题本</legend>
          <label className="inline-check">
            <input
              type="radio"
              name="wrong-book-filter"
              checked={filters.wrongBook === 'any'}
              onChange={() => updateFilters({ ...filters, wrongBook: 'any' })}
            />
            不限
          </label>
          <label className="inline-check">
            <input
              type="radio"
              name="wrong-book-filter"
              checked={filters.wrongBook === 'in'}
              onChange={() => updateFilters({ ...filters, wrongBook: 'in' })}
            />
            在错题本
          </label>
          <label className="inline-check">
            <input
              type="radio"
              name="wrong-book-filter"
              checked={filters.wrongBook === 'out'}
              onChange={() => updateFilters({ ...filters, wrongBook: 'out' })}
            />
            不在错题本
          </label>
        </fieldset>
        <fieldset>
          <legend>关键词范围</legend>
          {SCOPE_OPTIONS.map((item) => (
            <label key={item.id} className="inline-check">
              <input
                type="checkbox"
                checked={filters.scopes.includes(item.id)}
                onChange={() => {
                  const next = toggleValue(filters.scopes, item.id)
                  updateFilters({ ...filters, scopes: next.length ? next : filters.scopes })
                }}
              />
              {item.label}
            </label>
          ))}
        </fieldset>
      </div>
      )}

      {!hideDropdown && open && query.trim() && (
        <ul className="search-dropdown" role="listbox">
          {matches.length === 0 ? (
            <li className="muted">没有匹配的题目</li>
          ) : (
            matches.map((record) => (
              <li key={record.question.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    onOpenQuestion(record)
                  }}
                >
                  <strong>{record.bankName}</strong>
                  <span>{record.typeLabel}</span>
                  <small>{record.summary}</small>
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </section>
  )
}
