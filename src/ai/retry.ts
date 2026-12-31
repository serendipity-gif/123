import { isAiError } from './errors'

export interface AiRetryOptions {
  retries?: number
  delayMs?: number
  shouldRetry?: (error: unknown, attempt: number) => boolean
}

function defaultShouldRetry(error: unknown): boolean {
  if (isAiError(error)) return error.kind === 'timeout' || error.kind === 'server_error'
  return true
}

export async function withAiRetry<T>(task: () => Promise<T>, options: AiRetryOptions = {}): Promise<T> {
  const retries = Math.max(0, options.retries ?? 0)
  const delayMs = Math.max(0, options.delayMs ?? 400)
  const shouldRetry = options.shouldRetry ?? defaultShouldRetry
  let lastError: unknown
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await task()
    } catch (error) {
      lastError = error
      if (attempt >= retries || !shouldRetry(error, attempt)) break
      if (delayMs) await new Promise((resolve) => window.setTimeout(resolve, delayMs))
    }
  }
  throw lastError
}
