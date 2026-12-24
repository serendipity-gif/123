import type { OcrLine } from './model'

const UI_LINE =
  /^(返回|收藏|分享|设置|首页|题库|错题|我的|每日一练|下一题|上一题|提交|纠错|答题|背题|语音|斩题|试题详解)$/

const EXAM_CHROME =
  /注意事项|答题前|绝密|启用前|考试时间|考试时长|满分\s*[:：]?\s*\d+|全卷满分|本卷满分|本试卷共|每日练\s*\d+\s*题|第\s*\d+\s*页|共\s*\d+\s*页|试卷标题|科目\s*[:：]|考试科目|数学试题|^[\u4e00-\u9fffA-Za-z0-9（）()+＋\- ]{2,24}(练习卷|模拟卷|测试卷|试卷|考试卷|摸底检测|试题)$/

const UI_ANY =
  /广告|开通会员|立即开通|立即开通会员|悬浮广告|浮窗|领会员|会员专享|超值权益|精简题库|精编题库|VIP|答题次数|答题数|答题统计|本人作答|全站作答|正确率|准确率|全站正确率|全站|收藏|分享|设置|已做题|夸克|AI搜索|一步直达|5G|4G|Wi-?Fi|电量|斩题|试题详解|AMES|作答|背题|语音/

const STATUS_TIME = /^\d{1,2}:\d{2}$/
const STATUS_BATTERY = /^\d{1,3}%$/
const PROGRESS = /^\d+\s*\/\s*\d+$/

export function isPhoneUiLine(line: OcrLine, imageHeight: number): boolean {
  const text = line.text.replace(/\s+/g, ' ').trim()
  if (!text) return true
  if (UI_LINE.test(text)) return true
  if (EXAM_CHROME.test(text)) return true
  if (/^[-—_.=]{4,}$/.test(text)) return true
  if (STATUS_TIME.test(text) || PROGRESS.test(text)) return true
  if (STATUS_BATTERY.test(text) && imageHeight > 0 && line.bbox.y0 / imageHeight < 0.08) return true
  if (UI_ANY.test(text) && !/计算公式|选项|正确答案|您选择|解析/.test(text)) return true
  if (/1\s*\/\s*80|\/\s*80/.test(text)) return true
  if (/^(返回|每日一练).*(收藏|分享|设置)/.test(text)) return true
  if (/首页/.test(text) && /题库/.test(text) && /我的/.test(text)) return true
  if (/^[^\u4e00-\u9fffA-Za-z0-9%]{1,8}$/.test(text) && !/[（(]/.test(text)) return true
  if (imageHeight > 0) {
    const top = line.bbox.y0 / imageHeight
    const bottom = line.bbox.y1 / imageHeight
    if (top < 0.08 && /15:27|4G|5G|100%|答题|背题|语音|夸克|1\/80|斩题|试卷|考试|满分|科目/.test(text)) return true
    if (bottom > 0.9 && /分享|收藏|已做题|首页|题库|我的|试题详解|会员|第\s*\d+\s*页|共\s*\d+\s*页/.test(text)) return true
  }
  return false
}

export function sortLinesByPosition(lines: OcrLine[]): OcrLine[] {
  const sorted = [...lines].sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0)
  const rows: OcrLine[][] = []
  for (const line of sorted) {
    const row = rows[rows.length - 1]
    const rowBottom = row ? Math.max(...row.map((item) => item.bbox.y1)) : 0
    const rowTop = row ? Math.min(...row.map((item) => item.bbox.y0)) : 0
    const overlap = row ? Math.min(rowBottom, line.bbox.y1) - Math.max(rowTop, line.bbox.y0) : 0
    const height = Math.max(1, line.bbox.y1 - line.bbox.y0)
    if (row && overlap > height * 0.35) row.push(line)
    else rows.push([line])
  }
  return rows.flatMap((row) => row.sort((a, b) => a.bbox.x0 - b.bbox.x0))
}

function optionLetterOf(text: string): string | null {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  const match = cleaned.match(/^([A-Ha-h])\s*[.、．)）:：]/) || cleaned.match(/^([A-Da-d])\s+/)
  return match ? match[1].toUpperCase() : null
}

function isQuestionStartLike(text: string): boolean {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  return (
    /^(?:第\s*)?\d{1,3}\s*[,，.、．)）题](?!\d)/.test(cleaned) ||
    /^[（(]\s*\d{1,3}\s*[）)]/.test(cleaned) ||
    /^[（(][^）)]{0,6}[）)]\s*\d{1,3}\s*[.、．]?/.test(cleaned) ||
    /^\d{1,2}\s+[A-Za-z\u4e00-\u9fff]/.test(cleaned)
  )
}

function isInstructionItem(text: string): boolean {
  return /^\d{1,2}\s*[.、．]/.test(text) && /答卷|答题卡|准考证|考试结束|密封线|2B铅笔|试卷和答题卡/.test(text)
}

function hasNearbyOptions(lines: OcrLine[], index: number): boolean {
  const nextStart = lines.findIndex((line, cursor) => cursor > index && isQuestionStartLike(line.text))
  const window = lines.slice(index, nextStart === -1 ? Math.min(lines.length, index + 8) : nextStart)
  return window.some(
    (line) =>
      optionLetterOf(line.text) ||
      /(?:^|\s)[A-D]\s*[.、．)）]/.test(line.text) ||
      /[A-D]\s*[.、．]/.test(line.text) ||
      /^答案\s*[:：]/.test(line.text),
  )
}

export function dropExamPreamble(lines: OcrLine[]): OcrLine[] {
  const firstReal = lines.findIndex(
    (line, index) => isQuestionStartLike(line.text) && !isInstructionItem(line.text) && hasNearbyOptions(lines, index),
  )
  const sliced = firstReal > 0 ? lines.slice(firstReal) : lines.filter((line) => !isInstructionItem(line.text))
  let end = sliced.length
  while (end > 0 && /第\s*\d+\s*页|共\s*\d+\s*页|数学试题|绝密/.test(sliced[end - 1].text)) end -= 1
  return sliced.slice(0, end)
}

export function filterQuestionLines(lines: OcrLine[], imageHeight: number, imageWidth = 0): OcrLine[] {
  const filtered = sortLinesByPosition(
    lines
      .map((line) => ({
        ...line,
        text: line.text
          .replace(/\s+/g, ' ')
          .replace(/\bCc\s*[.、．]/g, 'C.')
          .replace(/\b([A-Da-d])\s*[.、．]/g, (_, letter: string) => `${letter.toUpperCase()}.`)
          .trim(),
      }))
      .filter((line) => !isPhoneUiLine(line, imageHeight))
      .filter((line) => {
        if (imageWidth <= 0) return true
        const text = line.text.replace(/\s+/g, ' ').trim()
        const rightSide = line.bbox.x0 / imageWidth > 0.62
        const optionFragment = /^(?:[A-Da-d]\s*[.、．,，)）]?\s*)?[\d.+\-−√/]{1,8}$/.test(text)
        return !(rightSide && text.length <= 8 && !optionLetterOf(text) && !optionFragment && !/[\u4e00-\u9fff]{2,}/.test(text))
      }),
  )
  return dropExamPreamble(filtered)
}

export function findQuestionBand(lines: OcrLine[], imageHeight: number): { y0: number; y1: number } | null {
  if (!lines.length || imageHeight <= 0) return null
  const usable = dropExamPreamble(sortLinesByPosition(lines.filter((line) => !isPhoneUiLine(line, imageHeight))))
  const stem = usable.find((line) =>
    /计算公式|单选|多选|判断|连线|描述|题干|下列|请将|请简述/.test(line.text) ||
    isQuestionStartLike(line.text),
  )
  if (!stem) return null
  const y0 = Math.max(0, stem.bbox.y0 - imageHeight * 0.035)
  const fallbackEnd = usable[usable.length - 1]?.bbox.y1 ?? stem.bbox.y1 + imageHeight * 0.45
  const y1 = Math.min(imageHeight, fallbackEnd + imageHeight * 0.025)
  if (y1 - y0 < imageHeight * 0.12) return null
  return { y0, y1 }
}
