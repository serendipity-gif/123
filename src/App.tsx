import { useEffect, useState } from 'react'
import { listBanks } from './db'
import { BankList } from './pages/BankList'
import { BankManage } from './pages/BankManage'
import { CreateBank } from './pages/CreateBank'
import { Home } from './pages/Home'
import { ModeSelect } from './pages/ModeSelect'
import { Quiz } from './pages/Quiz'
import type { QuizMode } from './types'
import './App.css'

type View =
  | { name: 'home' }
  | { name: 'banks' }
  | { name: 'create' }
  | { name: 'mode'; bankId: string }
  | { name: 'manage'; bankId: string; from: 'banks' | 'mode' }
  | { name: 'quiz'; bankId: string; mode: QuizMode; resume: boolean }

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
        onStart={(mode, resume) => setView({ name: 'quiz', bankId: view.bankId, mode, resume })}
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
      bankId={view.bankId}
      mode={view.mode}
      resume={view.resume}
      onBack={() => setView({ name: 'mode', bankId: view.bankId })}
    />
  )
}
