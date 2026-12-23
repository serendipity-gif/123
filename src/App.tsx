import { useEffect, useState } from 'react'
import { listBanks } from './db'
import { BankList } from './pages/BankList'
import { BankManage } from './pages/BankManage'
import { CreateBank } from './pages/CreateBank'
import { FavoriteBank } from './pages/FavoriteBank'
import { FavoriteList } from './pages/FavoriteList'
import { Home } from './pages/Home'
import { ModeSelect } from './pages/ModeSelect'
import { Quiz } from './pages/Quiz'
import { WrongBookList } from './pages/WrongBookList'
import type { QuizMode, QuizSource } from './types'
import './App.css'

type View =
  | { name: 'home' }
  | { name: 'banks' }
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
      from: 'mode' | 'home' | 'favorite'
      restartId: number
    }

export default function App() {
  const [view, setView] = useState<View>({ name: 'home' })
  const [bankCount, setBankCount] = useState(0)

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
      />
    )
  }

  if (view.name === 'banks') {
    return (
      <BankList
        onBack={() => setView({ name: 'home' })}
        onCreate={() => setView({ name: 'create' })}
        onOpen={(bank) => setView({ name: 'mode', bankId: bank.id })}
        onManage={(bank) => setView({ name: 'manage', bankId: bank.id, from: 'banks' })}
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
      key={`${view.bankId}-${view.source}-${view.mode}-${view.restartId}`}
      bankId={view.bankId}
      mode={view.mode}
      resume={view.resume}
      source={view.source}
      onBack={() =>
        setView(
          view.source === 'wrong'
            ? { name: 'wrong-mode', bankId: view.bankId, from: view.from === 'favorite' ? 'home' : view.from }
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
