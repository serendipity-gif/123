export const AI_ERROR_KINDS = [
  'timeout',
  'offline',
  'invalid_api_key',
  'insufficient_balance',
  'server_error',
] as const

export type AiErrorKind = (typeof AI_ERROR_KINDS)[number]

export const AI_ERROR_MESSAGE: Record<AiErrorKind, string> = {
  timeout: 'AI 解析超时，请稍后重试或在设置中增加超时时间。',
  offline: '当前无网络，AI 解析功能不可用',
  invalid_api_key: 'API Key 无效，请在设置中检查后重试。',
  insufficient_balance: '账户余额不足，请充值后再试。',
  server_error: 'AI 服务暂时不可用，请稍后重试。',
}

export class AiError extends Error {
  readonly kind: AiErrorKind

  constructor(kind: AiErrorKind) {
    super(AI_ERROR_MESSAGE[kind])
    this.name = 'AiError'
    this.kind = kind
  }
}

export function isAiError(error: unknown): error is AiError {
  return error instanceof AiError
}

export function messageForAiError(error: unknown): string {
  if (isAiError(error)) return error.message
  if (error instanceof DOMException && error.name === 'AbortError') return AI_ERROR_MESSAGE.timeout
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return AI_ERROR_MESSAGE.offline
  return AI_ERROR_MESSAGE.server_error
}

export function classifyHttpStatus(status: number): AiErrorKind {
  if (status === 401 || status === 403) return 'invalid_api_key'
  if (status === 402 || status === 429) return 'insufficient_balance'
  return 'server_error'
}

export function aiErrorFromHttpStatus(status: number): AiError {
  return new AiError(classifyHttpStatus(status))
}
