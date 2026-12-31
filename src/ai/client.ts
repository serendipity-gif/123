import { ensureAiConfig } from './config'
import { AiError, aiErrorFromHttpStatus, messageForAiError } from './errors'
import { isNetworkOnline } from './network'
import { buildAnalysisPrompt } from './prompt'
import { withAiRetry } from './retry'
import type { Question } from '../types'

export interface AnalysisResult {
  questionId: string
  text: string
}

const resultCache = new Map<string, string>()

export function peekCachedAnalysis(questionId: string): string {
  return resultCache.get(questionId) ?? ''
}

export function rememberAnalysis(questionId: string, text: string) {
  resultCache.set(questionId, text)
}

export function chatCompletionsUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!base) throw new AiError('server_error')
  if (base.endsWith('/chat/completions')) return base
  return `${base}/chat/completions`
}

function extractContent(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return ''
  const choices = (payload as { choices?: Array<{ message?: { content?: unknown } }> }).choices
  const content = choices?.[0]?.message?.content
  if (typeof content === 'string') return content.trim()
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && 'text' in part) return String((part as { text: unknown }).text ?? '')
        return ''
      })
      .join('')
      .trim()
  }
  return ''
}

async function requestOnce(question: Question): Promise<string> {
  if (!isNetworkOnline()) throw new AiError('offline')
  const config = await ensureAiConfig()
  if (!config.enabled || !config.apiKey.trim()) throw new AiError('invalid_api_key')
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), Math.max(1, config.timeoutSeconds) * 1000)
  try {
    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
        'X-AI-Target-Url': chatCompletionsUrl(config.baseUrl),
        'X-AI-Timeout-Ms': String(Math.max(1, config.timeoutSeconds) * 1000),
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content: '你是一名耐心的中文教师。请用简体中文分点解释题目，说明推理过程，不要编造题目中没有的条件。',
          },
          { role: 'user', content: buildAnalysisPrompt(question) },
        ],
      }),
      signal: controller.signal,
    })
    if (response.status === 504) throw new AiError('timeout')
    if (!response.ok) throw aiErrorFromHttpStatus(response.status)
    const payload = (await response.json()) as unknown
    const text = extractContent(payload)
    if (!text) throw new AiError('server_error')
    return text
  } catch (error) {
    if (error instanceof AiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') throw new AiError('timeout')
    if (!isNetworkOnline()) throw new AiError('offline')
    throw new AiError('server_error')
  } finally {
    window.clearTimeout(timer)
  }
}

export async function requestQuestionAnalysis(question: Question, regenerate = false): Promise<AnalysisResult> {
  if (!regenerate) {
    const cached = peekCachedAnalysis(question.id)
    if (cached) return { questionId: question.id, text: cached }
  }
  try {
    const text = await withAiRetry(() => requestOnce(question), { retries: 0 })
    rememberAnalysis(question.id, text)
    return { questionId: question.id, text }
  } catch (error) {
    throw new Error(messageForAiError(error))
  }
}
