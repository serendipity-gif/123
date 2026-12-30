import { useEffect, useState } from 'react'
import { loadAiConfig, startNetworkWatch } from './ai'
import { listBanks } from './db'
import { BankList } from './pages/BankList'
import { BankManage } from './pages/BankManage'
import { CreateBank } from './pages/CreateBank'
import { FavoriteBank } from './pages/FavoriteBank'
import { FavoriteList } from './pages/FavoriteList'
import { Home } from './pages/Home'
import { ModeSelect } from './pages/ModeSelect'
import { Quiz } from './pages/Quiz'
import { SearchResults } from './pages/SearchResults'
import { Settings } from './pages/Settings'
import { WrongBookList } from './pages/WrongBookList'
import type { SearchRecord } from './search'
import type { QuizMode, QuizSource } from './types'
import './App.css'

type View =
  | { name: 'home' }
  | { name: 'settings' }
  | { name: 'banks' }
  | { name: 'search'; query: string }
  | { name: 'create' }
  | { name: 'mode'; bankId: string }
  | { name: 'manage'; bankId: string; from: 'banks' | 'mode' }
  | { name: 'wrong-banks' }
  | { name: 'wrong-mode'; bankId: string; from: 'home' | 'mode' }
  | { name: 'favorite-banks' }
  | { name: 'favorite-bank'; bankId: string }
  | {
      name: 'quiz'
      bankId: string
      mode: QuizMode
      resume: boolean
      source: QuizSource
      from: 'mode' | 'home' | 'favorite' | 'search'
      restartId: number
      practiceQuestionId?: string
      searchQuery?: string
    }

export default function App() {
  const [view, setView] = useState<View>({ name: 'home' })
  const [bankCount, setBankCount] = useState(0)

  useEffect(() => {
    startNetworkWatch()
    void loadAiConfig()
  }, [])

  useEffect(() => {
    void listBanks().then((banks) => setBankCount(banks.length))
  }, [view])

  if (view.name === 'home') {
    return (
      <Home
        bankCount={bankCount}
        onStart={() => setView({ name: 'banks' })}
        onCreate={() => setView({ name: 'create' })}
        onWrongBook={() => setView({ name: 'wrong-banks' })}
        onFavorites={() => setView({ name: 'favorite-banks' })}
        onSettings={() => setView({ name: 'settings' })}
      />
    )
  }

  if (view.name === 'settings') {
    return <Settings onBack={() => setView({ name: 'home' })} />
  }

  if (view.name === 'banks') {
    return (
      <BankList
        onBack={() => setView({ name: 'home' })}
        onCreate={() => setView({ name: 'create' })}
        onOpen={(bank) => setView({ name: 'mode', bankId: bank.id })}
        onManage={(bank) => setView({ name: 'manage', bankId: bank.id, from: 'banks' })}
        onSearchQuestion={(record) =>
          setView({
            name: 'quiz',
            bankId: record.question.bankId,
            mode: 'sequential',
            resume: false,
            source: 'practice',
            from: 'search',
            restartId: 0,
            practiceQuestionId: record.question.id,
          })
        }
        onSearchResults={(query) => setView({ name: 'search', query })}
      />
    )
  }

  if (view.name === 'search') {
    return (
      <SearchResults
        query={view.query}
        onBack={() => setView({ name: 'banks' })}
        onOpenQuestion={(record: SearchRecord) =>
          setView({
            name: 'quiz',
            bankId: record.question.bankId,
            mode: 'sequential',
            resume: false,
            source: 'practice',
            from: 'search',
            restartId: 0,
            practiceQuestionId: record.question.id,
            searchQuery: view.query,
          })
        }
      />
    )
  }

  if (view.name === 'create') {
    return (
      <CreateBank
        onBack={() => setView({ name: 'home' })}
        onSaved={(bankId) => setView({ name: 'manage', bankId, from: 'banks' })}
      />
    )
  }

  if (view.name === 'mode') {
    return (
      <ModeSelect
        bankId={view.bankId}
        onBack={() => setView({ name: 'banks' })}
        onManage={() => setView({ name: 'manage', bankId: view.bankId, from: 'mode' })}
        onWrongBook={() => setView({ name: 'wrong-mode', bankId: view.bankId, from: 'mode' })}
        onStart={(mode, resume) =>
          setView({ name: 'quiz', bankId: view.bankId, mode, resume, source: 'bank', from: 'mode', restartId: 0 })
        }
      />
    )
  }

  if (view.name === 'wrong-banks') {
    return (
      <WrongBookList
        onBack={() => setView({ name: 'home' })}
        onOpen={(bank) => setView({ name: 'wrong-mode', bankId: bank.id, from: 'home' })}
      />
    )
  }

  if (view.name === 'wrong-mode') {
    return (
      <ModeSelect
        bankId={view.bankId}
        source="wrong"
        onBack={() => setView(view.from === 'mode' ? { name: 'mode', bankId: view.bankId } : { name: 'wrong-banks' })}
        onStart={(mode) =>
          setView({
            name: 'quiz',
            bankId: view.bankId,
            mode,
            resume: false,
            source: 'wrong',
            from: view.from,
            restartId: 0,
          })
        }
      />
    )
  }

  if (view.name === 'favorite-banks') {
    return (
      <FavoriteList
        onBack={() => setView({ name: 'home' })}
        onOpen={(bank) => setView({ name: 'favorite-bank', bankId: bank.id })}
      />
    )
  }

  if (view.name === 'favorite-bank') {
    return (
      <FavoriteBank
        bankId={view.bankId}
        onBack={() => setView({ name: 'favorite-banks' })}
        onStart={(mode) =>
          setView({
            name: 'quiz',
            bankId: view.bankId,
            mode,
            resume: false,
            source: 'favorite',
            from: 'favorite',
            restartId: 0,
          })
        }
      />
    )
  }

  if (view.name === 'manage') {
    return (
      <BankManage
        bankId={view.bankId}
        onBack={() =>
          setView(view.from === 'mode' ? { name: 'mode', bankId: view.bankId } : { name: 'banks' })
        }
      />
    )
  }

  return (
    <Quiz
      key={`${view.bankId}-${view.source}-${view.mode}-${view.restartId}-${view.practiceQuestionId ?? ''}`}
      bankId={view.bankId}
      mode={view.mode}
      resume={view.resume}
      source={view.source}
      practiceQuestionId={view.practiceQuestionId}
      onBack={() =>
        setView(
          view.source === 'practice'
            ? view.searchQuery !== undefined
              ? { name: 'search', query: view.searchQuery }
              : { name: 'banks' }
            : view.source === 'wrong'
              ? { name: 'wrong-mode', bankId: view.bankId, from: view.from === 'favorite' || view.from === 'search' ? 'home' : view.from }
              : view.source === 'favorite'
                ? { name: 'favorite-bank', bankId: view.bankId }
                : { name: 'mode', bankId: view.bankId },
        )
      }
      onHome={() => setView({ name: 'home' })}
      onRestart={() =>
        setView({
          ...view,
          resume: false,
          restartId: view.restartId + 1,
        })
      }
    />
  )
}
