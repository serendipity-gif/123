import { clearDeviceKey, decryptSecret, encryptSecret } from './crypto'
import {
  AI_PROVIDER_DEFAULT_BASE_URL,
  AI_PROVIDER_DEFAULT_MODEL,
  DEFAULT_AI_TIMEOUT_SECONDS,
  MAX_AI_TIMEOUT_SECONDS,
  MIN_AI_TIMEOUT_SECONDS,
  defaultAiConfig,
  isAiProvider,
  type AiConfig,
  type AiProvider,
  type StoredAiConfig,
} from './types'

const CONFIG_STORAGE = 'offline-quiz-ai-config'
const CONFIG_EVENT = 'offline-quiz-ai-config-changed'

type ConfigListener = (config: AiConfig) => void

const listeners = new Set<ConfigListener>()
let memoryConfig: AiConfig = defaultAiConfig()
let loaded = false

function clampTimeout(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AI_TIMEOUT_SECONDS
  return Math.min(MAX_AI_TIMEOUT_SECONDS, Math.max(MIN_AI_TIMEOUT_SECONDS, Math.round(value)))
}

function normalizeProvider(value: unknown): AiProvider {
  return typeof value === 'string' && isAiProvider(value) ? value : 'deepseek'
}

function readStored(): StoredAiConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredAiConfig>
    const provider = normalizeProvider(parsed.provider)
    return {
      enabled: Boolean(parsed.enabled),
      provider,
      apiKeyCipher: typeof parsed.apiKeyCipher === 'string' ? parsed.apiKeyCipher : '',
      hasApiKey: Boolean(parsed.hasApiKey && parsed.apiKeyCipher),
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : AI_PROVIDER_DEFAULT_BASE_URL[provider],
      model: typeof parsed.model === 'string' ? parsed.model : AI_PROVIDER_DEFAULT_MODEL[provider],
      timeoutSeconds: clampTimeout(Number(parsed.timeoutSeconds ?? DEFAULT_AI_TIMEOUT_SECONDS)),
    }
  } catch {
    return null
  }
}

function emit(config: AiConfig) {
  memoryConfig = config
  for (const listener of listeners) listener(config)
  window.dispatchEvent(new Event(CONFIG_EVENT))
}

export function peekAiConfig(): AiConfig {
  return memoryConfig
}

export function peekStoredAiMeta(): Pick<StoredAiConfig, 'enabled' | 'hasApiKey' | 'provider' | 'model' | 'timeoutSeconds'> {
  const stored = readStored()
  if (!stored) {
    const defaults = defaultAiConfig()
    return {
      enabled: defaults.enabled,
      hasApiKey: false,
      provider: defaults.provider,
      model: defaults.model,
      timeoutSeconds: defaults.timeoutSeconds,
    }
  }
  return {
    enabled: stored.enabled,
    hasApiKey: stored.hasApiKey,
    provider: stored.provider,
    model: stored.model,
    timeoutSeconds: stored.timeoutSeconds,
  }
}

export async function loadAiConfig(): Promise<AiConfig> {
  const stored = readStored()
  if (!stored) {
    memoryConfig = defaultAiConfig()
    loaded = true
    return memoryConfig
  }
  const apiKey = stored.hasApiKey ? await decryptSecret(stored.apiKeyCipher) : ''
  memoryConfig = {
    enabled: stored.enabled,
    provider: stored.provider,
    apiKey,
    baseUrl: stored.baseUrl,
    model: stored.model,
    timeoutSeconds: stored.timeoutSeconds,
  }
  loaded = true
  return memoryConfig
}

export async function ensureAiConfig(): Promise<AiConfig> {
  if (!loaded) return loadAiConfig()
  return memoryConfig
}

export function validateAiConfig(config: AiConfig): string | null {
  if (!Number.isFinite(config.timeoutSeconds) || config.timeoutSeconds < MIN_AI_TIMEOUT_SECONDS || config.timeoutSeconds > MAX_AI_TIMEOUT_SECONDS) {
    return `超时时间需在 ${MIN_AI_TIMEOUT_SECONDS} 到 ${MAX_AI_TIMEOUT_SECONDS} 秒之间。`
  }
  if (!config.model.trim()) return '请填写模型名称。'
  if (config.provider === 'openai-compatible') {
    const url = config.baseUrl.trim()
    if (!url) return '请填写自定义 Base URL。'
    if (!/^https?:\/\//i.test(url)) return '自定义 Base URL 需以 http:// 或 https:// 开头。'
  }
  if (config.enabled && !config.apiKey.trim()) return '启用 AI 解析前请填写 API Key。'
  return null
}

export async function saveAiConfig(input: AiConfig): Promise<AiConfig> {
  const provider = normalizeProvider(input.provider)
  const next: AiConfig = {
    enabled: Boolean(input.enabled),
    provider,
    apiKey: input.apiKey.trim(),
    baseUrl: (input.baseUrl.trim() || AI_PROVIDER_DEFAULT_BASE_URL[provider]).replace(/\/+$/, ''),
    model: input.model.trim(),
    timeoutSeconds: clampTimeout(input.timeoutSeconds),
  }
  const error = validateAiConfig(next)
  if (error) throw new Error(error)
  const stored: StoredAiConfig = {
    enabled: next.enabled,
    provider: next.provider,
    apiKeyCipher: next.apiKey ? await encryptSecret(next.apiKey) : '',
    hasApiKey: Boolean(next.apiKey),
    baseUrl: next.baseUrl,
    model: next.model,
    timeoutSeconds: next.timeoutSeconds,
  }
  localStorage.setItem(CONFIG_STORAGE, JSON.stringify(stored))
  emit(next)
  loaded = true
  return next
}

export async function clearAiConfig(): Promise<AiConfig> {
  localStorage.removeItem(CONFIG_STORAGE)
  clearDeviceKey()
  const next = defaultAiConfig()
  emit(next)
  loaded = true
  return next
}

export function subscribeAiConfig(listener: ConfigListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function storedConfigContainsPlainKey(plain: string): boolean {
  if (!plain) return false
  const raw = localStorage.getItem(CONFIG_STORAGE) ?? ''
  return raw.includes(plain)
}
