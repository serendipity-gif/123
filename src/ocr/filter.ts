import type { OcrLine } from './model'

const UI_LINE =
  /^(返回|收藏|分享|设置|首页|题库|错题|我的|每日一练|下一题|上一题|提交|纠错|答题|背题|语音|斩题|试题详解)$/

const UI_ANY =
  /广告|开通会员|立即开通|立即开通会员|悬浮广告|浮窗|领会员|会员专享|超值权益|精简题库|精编题库|VIP|答题次数|答题数|答题统计|本人作答|全站作答|正确率|准确率|全站正确率|全站|收藏|分享|设置|已做题|夸克|AI搜索|一步直达|5G|4G|Wi-?Fi|电量|斩题|试题详解|AMES|作答|背题|语音/

const STATUS_TIME = /^\d{1,2}:\d{2}$/
const STATUS_BATTERY = /^\d{1,3}%$/
const PROGRESS = /^\d+\s*\/\s*\d+$/

export function isPhoneUiLine(line: OcrLine, imageHeight: number): boolean {
  const text = line.text.replace(/\s+/g, ' ').trim()
  if (!text) return true
  if (UI_LINE.test(text)) return true
  if (STATUS_TIME.test(text) || PROGRESS.test(text)) return true
  if (STATUS_BATTERY.test(text) && imageHeight > 0 && line.bbox.y0 / imageHeight < 0.08) return true
  if (UI_ANY.test(text) && !/计算公式|选项|正确答案|您选择|解析/.test(text)) return true
  if (/1\s*\/\s*80|\/\s*80/.test(text)) return true
  if (/^(返回|每日一练).*(收藏|分享|设置)/.test(text)) return true
  if (/首页/.test(text) && /题库/.test(text) && /我的/.test(text)) return true
  if (/^[^\u4e00-\u9fffA-D0-9%]{1,8}$/.test(text) && !/[（(]/.test(text)) return true
  if (imageHeight > 0) {
    const top = line.bbox.y0 / imageHeight
    const bottom = line.bbox.y1 / imageHeight
    if (top < 0.07 && /15:27|4G|5G|100%|答题|背题|语音|夸克|1\/80|斩题/.test(text)) return true
    if (bottom > 0.9 && /分享|收藏|已做题|首页|题库|我的|试题详解|会员/.test(text)) return true
  }
  return false
}

export function filterQuestionLines(lines: OcrLine[], imageHeight: number): OcrLine[] {
  return lines
    .map((line) => ({ ...line, text: line.text.replace(/\s+/g, ' ').trim() }))
    .filter((line) => !isPhoneUiLine(line, imageHeight))
    .sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
}

export function findQuestionBand(lines: OcrLine[], imageHeight: number): { y0: number; y1: number } | null {
  if (!lines.length || imageHeight <= 0) return null
  const usable = lines.filter((line) => !isPhoneUiLine(line, imageHeight))
  const stem = usable.find((line) =>
    /计算公式|单选|多选|判断|连线|描述|题干|下列|请将|请简述/.test(line.text) ||
    /^(?:第\s*)?\d{1,3}\s*[.、．)）题]/.test(line.text),
  )
  const end = [...usable].reverse().find((line) => /正确答案|您选择|你选择|用户选择|参考答案|^答案\s*[:：]/.test(line.text))
  if (!stem) return null
  const y0 = Math.max(0, stem.bbox.y0 - imageHeight * 0.035)
  const fallbackEnd = usable[usable.length - 1]?.bbox.y1 ?? stem.bbox.y1 + imageHeight * 0.45
  const y1 = Math.min(imageHeight, (end?.bbox.y1 ?? fallbackEnd) + imageHeight * 0.025)
  if (y1 - y0 < imageHeight * 0.12) return null
  return { y0, y1 }
}
