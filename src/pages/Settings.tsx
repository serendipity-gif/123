import { useEffect, useState } from 'react'
import { ConfirmDialog } from '../components/ConfirmDialog'
import {
  AI_PROVIDERS,
  AI_PROVIDER_DEFAULT_BASE_URL,
  AI_PROVIDER_DEFAULT_MODEL,
  AI_PROVIDER_LABEL,
  DEFAULT_AI_TIMEOUT_SECONDS,
  MAX_AI_TIMEOUT_SECONDS,
  MIN_AI_TIMEOUT_SECONDS,
  clearAiConfig,
  defaultAiConfig,
  loadAiConfig,
  refreshNetworkStatus,
  saveAiConfig,
  subscribeNetwork,
  type AiConfig,
  type AiProvider,
} from '../ai'

interface SettingsProps {
  onBack: () => void
}

export function Settings({ onBack }: SettingsProps) {
  const [form, setForm] = useState<AiConfig>(defaultAiConfig)
  const [showKey, setShowKey] = useState(false)
  const [online, setOnline] = useState(() => refreshNetworkStatus())
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [savedKey, setSavedKey] = useState(false)

  useEffect(() => {
    void loadAiConfig().then((config) => {
      setForm(config)
      setSavedKey(Boolean(config.apiKey))
    })
    setOnline(refreshNetworkStatus())
    return subscribeNetwork(setOnline)
  }, [])

  function update<K extends keyof AiConfig>(key: K, value: AiConfig[K]) {
    setForm((current) => ({ ...current, [key]: value }))
    setStatus('')
    setError('')
  }

  function changeProvider(provider: AiProvider) {
    setForm((current) => {
      const previousDefaultModel = AI_PROVIDER_DEFAULT_MODEL[current.provider]
      const nextModel =
        !current.model.trim() || current.model === previousDefaultModel
          ? AI_PROVIDER_DEFAULT_MODEL[provider]
          : current.model
      const nextUrl =
        provider === 'openai-compatible'
          ? current.provider === 'openai-compatible'
            ? current.baseUrl
            : ''
          : AI_PROVIDER_DEFAULT_BASE_URL[provider]
      return { ...current, provider, model: nextModel, baseUrl: nextUrl }
    })
    setStatus('')
    setError('')
  }

  async function onSave() {
    setError('')
    setStatus('')
    try {
      const saved = await saveAiConfig(form)
      setForm(saved)
      setSavedKey(Boolean(saved.apiKey))
      setShowKey(false)
      setStatus('AI 解析设置已保存，立即生效。')
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请检查填写内容。')
    }
  }

  async function onClear() {
    const next = await clearAiConfig()
    setForm(next)
    setSavedKey(false)
    setShowKey(false)
    setConfirmClear(false)
    setError('')
    setStatus('已清除 AI 配置。')
  }

  const offlineNotice = form.enabled && !online

  return (
    <main className="page">
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={onBack}>
          返回
        </button>
        <h2>设置</h2>
        <span className="muted">{status}</span>
      </header>

      <section className="panel settings-panel">
        <h3>AI 解析</h3>
        <p className="muted">可选功能。关闭、未填写密钥或当前无网络时，答题页不显示解析按钮。题库、识别、答题、错题本、收藏、注释和搜索仍可照常使用。</p>

        <label className="switch-row">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(event) => update('enabled', event.target.checked)}
          />
          <span>启用 AI 解析</span>
        </label>

        {offlineNotice ? (
          <p className="notice warn" role="status">
            当前无网络，AI 解析功能不可用
          </p>
        ) : null}

        <div className="settings-network">
          <span className="muted">{online ? '当前网络可用' : '当前无网络'}</span>
          <button
            type="button"
            className="btn tiny"
            onClick={() => {
              setOnline(refreshNetworkStatus())
            }}
          >
            重新检测网络
          </button>
        </div>

        <label className="field">
          <span>服务商</span>
          <select value={form.provider} onChange={(event) => changeProvider(event.target.value as AiProvider)}>
            {AI_PROVIDERS.map((provider) => (
              <option key={provider} value={provider}>
                {AI_PROVIDER_LABEL[provider]}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>API Key</span>
          <div className="secret-row">
            <input
              type={showKey ? 'text' : 'password'}
              value={form.apiKey}
              autoComplete="off"
              spellCheck={false}
              placeholder={savedKey ? '已保存，可直接修改' : '请输入 API Key'}
              onChange={(event) => update('apiKey', event.target.value)}
            />
            <button type="button" className="btn" onClick={() => setShowKey((value) => !value)}>
              {showKey ? '隐藏' : '显示'}
            </button>
          </div>
        </label>

        {form.provider === 'openai-compatible' ? (
          <label className="field">
            <span>自定义 Base URL</span>
            <input
              type="url"
              value={form.baseUrl}
              placeholder="https://example.com/v1"
              onChange={(event) => update('baseUrl', event.target.value)}
            />
          </label>
        ) : null}

        <label className="field">
          <span>模型名称</span>
          <input
            type="text"
            value={form.model}
            placeholder="deepseek-chat 或 qwen-plus"
            onChange={(event) => update('model', event.target.value)}
          />
        </label>

        <label className="field">
          <span>超时时间（秒）</span>
          <input
            type="number"
            min={MIN_AI_TIMEOUT_SECONDS}
            max={MAX_AI_TIMEOUT_SECONDS}
            value={form.timeoutSeconds}
            onChange={(event) => update('timeoutSeconds', Number(event.target.value) || DEFAULT_AI_TIMEOUT_SECONDS)}
          />
        </label>

        {error ? (
          <p className="notice warn" role="alert">
            {error}
          </p>
        ) : null}

        <div className="settings-actions">
          <button type="button" className="btn primary" onClick={() => void onSave()}>
            保存
          </button>
          <button type="button" className="btn danger" onClick={() => setConfirmClear(true)}>
            清除 AI 配置
          </button>
        </div>
      </section>

      {confirmClear ? (
        <ConfirmDialog
          title="清除 AI 配置"
          message="将删除已保存的 API Key 和相关设置。题库数据不会受影响。"
          confirmLabel="确认清除"
          onConfirm={() => void onClear()}
          onCancel={() => setConfirmClear(false)}
        />
      ) : null}
    </main>
  )
}
