export { getAiEntryState, canUseAiAnalysis, type AiEntryState } from './availability'
export {
  chatCompletionsUrl,
  peekCachedAnalysis,
  rememberAnalysis,
  requestQuestionAnalysis,
  type AnalysisResult,
} from './client'
export { buildAnalysisPrompt, questionNeedsAnalysisFallback } from './prompt'
export {
  clearAiConfig,
  ensureAiConfig,
  loadAiConfig,
  peekAiConfig,
  peekStoredAiMeta,
  saveAiConfig,
  storedConfigContainsPlainKey,
  subscribeAiConfig,
  validateAiConfig,
} from './config'
export {
  AI_ERROR_MESSAGE,
  AiError,
  aiErrorFromHttpStatus,
  classifyHttpStatus,
  isAiError,
  messageForAiError,
  type AiErrorKind,
} from './errors'
export { isNetworkOnline, refreshNetworkStatus, startNetworkWatch, subscribeNetwork } from './network'
export { withAiRetry, type AiRetryOptions } from './retry'
export {
  AI_PROVIDERS,
  AI_PROVIDER_DEFAULT_BASE_URL,
  AI_PROVIDER_DEFAULT_MODEL,
  AI_PROVIDER_LABEL,
  DEFAULT_AI_TIMEOUT_SECONDS,
  MAX_AI_TIMEOUT_SECONDS,
  MIN_AI_TIMEOUT_SECONDS,
  defaultAiConfig,
  type AiConfig,
  type AiProvider,
} from './types'
