export const AI_PROVIDERS = ['deepseek', 'qwen', 'openai-compatible'] as const

export type AiProvider = (typeof AI_PROVIDERS)[number]

export const AI_PROVIDER_LABEL: Record<AiProvider, string> = {
  deepseek: 'DeepSeek',
  qwen: '通义千问（阿里云）',
  'openai-compatible': 'OpenAI 兼容接口（自定义 Base URL）',
}

export const AI_PROVIDER_DEFAULT_MODEL: Record<AiProvider, string> = {
  deepseek: 'deepseek-chat',
  qwen: 'qwen-plus',
  'openai-compatible': '',
}

export const AI_PROVIDER_DEFAULT_BASE_URL: Record<AiProvider, string> = {
  deepseek: 'https://api.deepseek.com',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  'openai-compatible': '',
}

export interface AiConfig {
  enabled: boolean
  provider: AiProvider
  apiKey: string
  baseUrl: string
  model: string
  timeoutSeconds: number
}

export interface StoredAiConfig {
  enabled: boolean
  provider: AiProvider
  apiKeyCipher: string
  hasApiKey: boolean
  baseUrl: string
  model: string
  timeoutSeconds: number
}

export const DEFAULT_AI_TIMEOUT_SECONDS = 30
export const MIN_AI_TIMEOUT_SECONDS = 5
export const MAX_AI_TIMEOUT_SECONDS = 120

export function defaultAiConfig(): AiConfig {
  return {
    enabled: false,
    provider: 'deepseek',
    apiKey: '',
    baseUrl: AI_PROVIDER_DEFAULT_BASE_URL.deepseek,
    model: AI_PROVIDER_DEFAULT_MODEL.deepseek,
    timeoutSeconds: DEFAULT_AI_TIMEOUT_SECONDS,
  }
}

export function isAiProvider(value: string): value is AiProvider {
  return (AI_PROVIDERS as readonly string[]).includes(value)
}
