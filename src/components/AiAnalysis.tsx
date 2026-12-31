import { useEffect, useState } from 'react'
import {
  canUseAiAnalysis,
  getAiEntryState,
  peekCachedAnalysis,
  requestQuestionAnalysis,
  subscribeAiConfig,
  subscribeNetwork,
} from '../ai'
import type { Question } from '../types'

interface AiAnalysisProps {
  question: Question
  note: string
  onSaveNote: (text: string) => void
}

export function AiAnalysis({ question, note, onSaveNote }: AiAnalysisProps) {
  const [visible, setVisible] = useState(() => canUseAiAnalysis())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(() => peekCachedAnalysis(question.id))
  const [collapsed, setCollapsed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirmSave, setConfirmSave] = useState(false)

  useEffect(() => {
    const sync = () => setVisible(canUseAiAnalysis())
    sync()
    const stopConfig = subscribeAiConfig(() => sync())
    const stopNetwork = subscribeNetwork(() => sync())
    return () => {
      stopConfig()
      stopNetwork()
    }
  }, [])

  useEffect(() => {
    setLoading(false)
    setError('')
    setCopied(false)
    setConfirmSave(false)
    setCollapsed(false)
    setResult(peekCachedAnalysis(question.id))
  }, [question.id])

  async function run(regenerate: boolean) {
    if (loading || !canUseAiAnalysis()) return
    if (!regenerate && result) return
    setLoading(true)
    setError('')
    try {
      const next = await requestQuestionAnalysis(question, regenerate)
      setResult(next.text)
      setCollapsed(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : getAiEntryState().reason || 'AI 服务暂时不可用，请稍后重试。')
    } finally {
      setLoading(false)
    }
  }

  async function copyResult() {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result)
      setCopied(true)
    } catch {
      setCopied(false)
      setError('复制失败，请手动选择文本复制。')
    }
  }

  function saveNote(mode: 'append' | 'replace') {
    const next = mode === 'append' && note.trim() ? `${note.trim()}\n${result}` : result
    onSaveNote(next)
    setConfirmSave(false)
  }

  if (!visible) return null

  return (
    <section className="ai-analysis">
      <button type="button" className="btn primary" disabled={loading} onClick={() => void run(false)}>
        {loading ? '解析中...' : 'AI 解析'}
      </button>
      {result && !loading ? (
        <button type="button" className="btn" disabled={loading} onClick={() => void run(true)}>
          重新生成
        </button>
      ) : null}
      {error ? (
        <p className="notice warn" role="alert">
          {error}
        </p>
      ) : null}
      {result ? (
        <article className="ai-result-card">
          <header className="ai-result-head">
            <h4>AI 解析</h4>
            <button type="button" className="btn tiny" onClick={() => setCollapsed((value) => !value)}>
              {collapsed ? '展开' : '收起'}
            </button>
          </header>
          {collapsed ? null : (
            <>
              <pre className="ai-result-text">{result}</pre>
              <div className="choice-row">
                <button type="button" className="btn tiny" onClick={() => void copyResult()}>
                  {copied ? '已复制' : '复制'}
                </button>
                <button type="button" className="btn tiny" onClick={() => setConfirmSave(true)}>
                  保存到注释
                </button>
              </div>
            </>
          )}
        </article>
      ) : null}
      {confirmSave ? (
        <div className="overlay confirm-overlay" role="dialog" aria-modal="true">
          <div className="dialog">
            <h3>保存到注释</h3>
            <p>确认后才会写入本题注释。请选择追加到现有注释，或替换现有注释。</p>
            <div className="dialog-actions">
              <button type="button" className="btn ghost" onClick={() => setConfirmSave(false)}>
                取消
              </button>
              <button type="button" className="btn" onClick={() => saveNote('append')}>
                追加到注释
              </button>
              <button type="button" className="btn primary" onClick={() => saveNote('replace')}>
                替换注释
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
