import { peekStoredAiMeta } from './config'
import { isNetworkOnline } from './network'

export interface AiEntryState {
  hidden: boolean
  disabled: boolean
  reason: string
}

export function getAiEntryState(): AiEntryState {
  const meta = peekStoredAiMeta()
  if (!meta.enabled) {
    return { hidden: true, disabled: true, reason: '未启用 AI 解析' }
  }
  if (!meta.hasApiKey) {
    return { hidden: false, disabled: true, reason: '尚未保存有效的 API Key' }
  }
  if (!isNetworkOnline()) {
    return { hidden: false, disabled: true, reason: '当前无网络，AI 解析功能不可用' }
  }
  return { hidden: false, disabled: false, reason: '' }
}

export function canUseAiAnalysis(): boolean {
  const state = getAiEntryState()
  return !state.hidden && !state.disabled
}
