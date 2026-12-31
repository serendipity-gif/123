import {
  emptyDraft,
  optionLetter,
  type DraftQuestion,
  type QuestionType,
} from '../types'
import { filterQuestionLines } from './filter'
import type { OcrLine, OcrPage } from './model'

const PAIR_SPLIT = /(.{1,40}?)\s*(?:——|—|–|-|~|～|→|=|=>|一一|－－)\s*(.{1,40})/

export function normalizeOcrText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/([\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])/g, '$1')
    .replace(/[Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim()
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)]
}

function cleanLine(text: string): string {
  return normalizeOcrText(text).replace(/\s+/g, ' ').trim()
}

function joinPieces(parts: string[]): string {
  return parts.reduce((acc, part) => {
    const next = part.trim()
    if (!acc) return next
    if (!next) return acc
    const left = acc[acc.length - 1]
    const right = next[0]
    const glue = /[A-Za-z0-9%]$/.test(left) && /^[A-Za-z0-9%]/.test(right) ? '' : ''
    return `${acc}${glue}${next}`
  }, '')
}

function normalizeFormula(text: string): string {
  return text
    .replace(/[〈【\[]/g, '（')
    .replace(/[〉】\]]/g, '）')
    .replace(/\(/g, '（')
    .replace(/\)/g, '）')
    .replace(/([）)])\s*[xX×<]\s*1?00%/g, '）×100%')
    .replace(/([）)])\s*[xX×<]\s*100(?!%)/g, '）×100%')
    .replace(/×\s*100%/g, '×100%')
    .replace(/([^\sA-D])\s*[A-D]\s+(?=[\u4e00-\u9fff])/g, '$1')
    .replace(/[;；]+$/g, '')
    .replace(/数目(?=应向)/g, '数目/')
    .replace(/数量(?=统计期内发生)/g, '数量/')
    .replace(/次数(?=设备健康)/g, '次数/')
    .replace(/数量(?=统计期内需要)/g, '数量/')
    .replace(/,$/, '')
    .replace(/（\s+/g, '（')
    .replace(/\s+）/g, '）')
    .replace(/\s*\/\s*/g, '/')
    .replace(/([%％])[。．.]+$/g, '$1')
    .trim()
    .replace(/^(?![（(])(.+[）)].*)$/, '（$1')
}

function linesFromText(text: string): OcrLine[] {
  return normalizeOcrText(text)
    .split('\n')
    .map((line, index) => ({
      text: cleanLine(line),
      bbox: { x0: 0, y0: index * 20, x1: 100, y1: index * 20 + 16 },
      confidence: 80,
    }))
    .filter((line) => line.text)
}

function isTypeLabel(text: string): boolean {
  return /^(?:[一二三四五六七八九十]+[、.．]\s*)?(单选题|单项选择|多选题|多项选择|选择题|判断题|连线题|配对题|匹配题|描述题|简答题)/.test(text)
}

function isSectionHeader(text: string): boolean {
  return /^(?:[一二三四五六七八九十]+[、.．]\s*)?(?:单项选择题|多项选择题|选择题|判断题|连线题|匹配题|描述题|简答题|单选题|多选题)/.test(text)
}

function isAnswerLine(text: string): boolean {
  return /正确答案|您选择|你选择|用户选择|参考答案|^答案\s*[:：]/.test(text)
}

function isExplainLine(text: string): boolean {
  return /^解析\s*[:：]?/.test(text) || /^(?:RET|RAAT|RARAT)\s*[:：]?/.test(text) || /交付及时率按准时实施/.test(text)
}

function stripIconPrefix(text: string): string {
  return text
    .replace(/^\[?[xX×✗√✓©@●○]\]?\s*/, '')
    .replace(/^[外四]\s+/, '')
    .replace(/^[~～\-—<]+\s*/, '')
    .replace(/^[、.．]\s*/, '')
    .trim()
}

function optionLetterOf(text: string): string | null {
  const cleaned = stripIconPrefix(text)
  const match =
    cleaned.match(/^([A-Ha-h])\s*[.、．,，)）:：]/) ||
    cleaned.match(/^([A-Da-d])\s*[（(]/) ||
    cleaned.match(/^([A-D])\s+(?=[A-Za-z0-9\u4e00-\u9fff+\-−√{])/) ||
    cleaned.match(/^([Pp])\s*[.、．,，)）]/)
  if (!match) return null
  const letter = match[1].toUpperCase()
  return letter === 'P' ? 'D' : letter
}

function isBrokenOptionStart(text: string): boolean {
  const cleaned = stripIconPrefix(text)
  if (isQuestionStart(cleaned)) return false
  if (/^[（(〈【]/.test(cleaned) && /数目|数量|次数|实施|审核|递交|[%％]|×|\/|健康检查/.test(cleaned)) return true
  return /^\d\s*[.、．]\s*[（(〈【]/.test(cleaned)
}

function optionClosed(parts: string[]): boolean {
  const text = parts.join('')
  if (/[%％]/.test(text)) return true
  if (/[（(〈【\/]/.test(text) || /[\u4e00-\u9fff]{8,}/.test(text)) return false
  return text.trim().length > 0
}

function looksLikeOptionBody(text: string): boolean {
  const cleaned = stripIconPrefix(text)
  if (/计算公式|正确答案|您选择|解析|交付及时率按准时实施/.test(cleaned)) return false
  if (/[:：]/.test(cleaned) && !/[（(〈【\/]|×100%|[%％]/.test(cleaned)) return false
  return /[\u4e00-\u9fff]{8,}/.test(cleaned)
}

function isQuestionStart(text: string): boolean {
  return (
    /^(?:第\s*)?\d{1,3}\s*[,，.、．)）题](?!\d)/.test(text) ||
    /^[（(]\s*\d{1,3}\s*[）)]/.test(text) ||
    /^[（(][^）)]{0,6}[）)]\s*\d{1,3}\s*[.、．]?/.test(text) ||
    /^\d{1,2}\s+[A-Za-z\u4e00-\u9fff]/.test(text)
  )
}

function isDividerLine(text: string): boolean {
  return /^[-—_.=]{4,}$/.test(text)
}

const OPTION_MARK = /(?:^|\s)(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]/

function expandInlineOptions(lines: OcrLine[]): OcrLine[] {
  const next: OcrLine[] = []
  for (const line of lines) {
    const matches = [...line.text.matchAll(new RegExp(OPTION_MARK.source, 'g'))]
    if (matches.length < 2) {
      next.push(line)
      continue
    }
    const parts = line.text.split(/(?=(?:^|\s)(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）])/).map((part) => part.trim()).filter(Boolean)
    const width = Math.max(1, line.bbox.x1 - line.bbox.x0)
    parts.forEach((part, index) => {
      next.push({
        ...line,
        text: part,
        bbox: {
          ...line.bbox,
          x0: line.bbox.x0 + (width * index) / parts.length,
          x1: line.bbox.x0 + (width * (index + 1)) / parts.length,
        },
      })
    })
  }
  return next
}

function detectExplicitType(text: string): { type: QuestionType; multiple: boolean; certain: boolean } | null {
  if (/多选|多项选择/.test(text)) return { type: 'choice', multiple: true, certain: true }
  if (/单选|单项选择/.test(text)) return { type: 'choice', multiple: false, certain: true }
  if (/判断|正确或错误/.test(text)) return { type: 'truefalse', multiple: false, certain: true }
  if (/连线|配对|匹配/.test(text)) return { type: 'matching', multiple: false, certain: true }
  if (/描述|简答|问答|论述/.test(text)) return { type: 'description', multiple: false, certain: true }
  if (/选择题/.test(text)) return { type: 'choice', multiple: false, certain: true }
  return null
}

function parseChoiceKeys(text: string): string[] {
  return unique((text.toUpperCase().match(/[A-H]/g) ?? []))
}

function parseBoolAnswer(answer: string): boolean | null {
  const text = answer.replace(/\s/g, '')
  if (/^(正确|对|是|√|✓|T|TRUE|Y|YES)$/i.test(text)) return true
  if (/^(错误|错|否|×|✗|F|FALSE|N|NO)$/i.test(text)) return false
  if (/正确/.test(text) && !/错误/.test(text)) return true
  if (/错误/.test(text) && !/正确/.test(text)) return false
  return null
}

function extractAnswers(lines: string[]): { correct: string; user: string; explanation: string; rest: string[] } {
  let correct = ''
  let user = ''
  let explanation = ''
  const rest: string[] = []
  for (const line of lines) {
    const combined = line.match(/正确答案\s*[:：]?\s*([A-H正确错误对错]+)\s*[，,、]?\s*(?:您选择|你选择|用户选择)\s*[:：]?\s*([A-H正确错误对错]+)/)
    if (combined) {
      correct = combined[1]
      user = combined[2]
      continue
    }
    const correctOnly = line.match(/正确答案\s*[:：]?\s*([^\n]+)/)
    if (correctOnly && !/您选择|你选择|用户选择/.test(line)) {
      correct = correctOnly[1].trim()
      continue
    }
    const userOnly = line.match(/(?:您选择|你选择|用户选择)\s*[:：]?\s*([A-H正确错误对错]+)/)
    if (userOnly) {
      user = userOnly[1]
      continue
    }
    const oldAnswer = line.match(/^答案\s*[:：]\s*(.+)$/)
    if (oldAnswer) {
      correct = oldAnswer[1].trim()
      continue
    }
    if (isExplainLine(line)) {
      explanation = line.replace(/^(?:解析|RET|RAAT|RARAT)\s*[:：]?\s*/, '').trim()
      continue
    }
    rest.push(line)
  }
  return { correct, user, explanation, rest }
}

interface OptionGroup {
  letter: string | null
  parts: string[]
  y0: number
  confidence: number
  samples: number
}

const LOW_CONFIDENCE = 55

function collectChoiceOptions(lines: OcrLine[]): { stemLines: string[]; options: OptionGroup[] } {
  const stemLines: string[] = []
  const options: OptionGroup[] = []
  let current: OptionGroup | null = null

  for (const line of lines) {
    const text = line.text
    if (isAnswerLine(text) || isExplainLine(text)) {
      current = null
      break
    }
    if (isTypeLabel(text)) {
      current = null
      continue
    }
    if (isQuestionStart(text)) {
      current = null
      stemLines.push(text)
      continue
    }
    const letter = optionLetterOf(text)
    const formulaStart = isBrokenOptionStart(text)
    const unlabeledBody = Boolean(current && optionClosed(current.parts) && looksLikeOptionBody(text))
    const canStart = Boolean(letter) || formulaStart || unlabeledBody
    const currentOpen = Boolean(current && !optionClosed(current.parts))
    if (canStart && (!currentOpen || Boolean(letter))) {
      current = {
        letter,
        parts: [stripIconPrefix(text).replace(/^([A-Ha-hPp]|Cc)\s*[.、．,，)）:：]?\s*/, '').replace(/^\d{1,2}\s*[.、．]\s*(?=[（(A-Da-d])/, '')],
        y0: line.bbox.y0,
        confidence: line.confidence,
        samples: 1,
      }
      options.push(current)
      continue
    }
    if (current && options.length >= 4 && current === options[options.length - 1] && !/[%％]|×100|[（(〈【\/]/.test(text)) {
      current = null
      if (!optionLetterOf(text) && !isQuestionStart(text) && text.length <= 12) continue
    }
    if (current && !optionLetterOf(text) && !isQuestionStart(text)) {
      const continuation = stripIconPrefix(text).replace(/^([A-D])\s+(?=[\u4e00-\u9fff])/, '')
      if (!current.letter) {
        const embedded = text.match(/(?:^|\s)([A-D])\s+[\u4e00-\u9fff]/)
        if (embedded) current.letter = embedded[1]
      }
      current.parts.push(continuation.replace(/[”"']/g, ''))
      current.confidence += line.confidence
      current.samples += 1
      continue
    }
    stemLines.push(text)
  }
  return { stemLines, options }
}

function normalizeOptionText(text: string): string {
  if (/[%％]|×\s*100|[（(].*[）)]/.test(text) && /[\u4e00-\u9fff]/.test(text)) return normalizeFormula(text)
  return text.replace(/\s+/g, ' ').trim()
}

function optionTextUncertain(text: string, confidence: number): boolean {
  const body = text.replace(/\s+/g, '')
  if (!body) return true
  if (confidence > 0 && confidence < 55) return true
  const open = (body.match(/\{/g) || []).length
  const close = (body.match(/\}/g) || []).length
  if (open !== close) return true
  if (/^[=+\-−_~.|]+$/.test(body)) return true
  if (/[上下人了]/.test(body) && body.length <= 8) return true
  if (/[vV]\d/.test(body) && !/√/.test(body)) return true
  if (/\d\+\d/.test(body) && !/i/.test(body) && /\//.test(body)) return true
  if (/[Il|]/.test(body) && /\d/.test(body) && /[\/√]/.test(body)) return true
  return false
}

function restoreLetters(groups: OptionGroup[]): { key: string; text: string; confidence: number }[] {
  return groups.map((group, index) => ({
    key: group.letter ?? optionLetter(index),
    text: normalizeOptionText(joinPieces(group.parts)),
    confidence: group.samples ? group.confidence / group.samples : 0,
  }))
}

function extractPairs(lines: string[]): { left: string; right: string }[] {
  const pairs: { left: string; right: string }[] = []
  for (const line of lines) {
    const cleaned = line.replace(/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）]?\s*/, '').trim()
    const match = cleaned.match(new RegExp(`^${PAIR_SPLIT.source}$`))
    if (match) {
      pairs.push({ left: match[1].trim(), right: match[2].trim() })
      continue
    }
    const spaced = cleaned.match(/^([\u4e00-\u9fffA-Za-z]{1,12})\s+([\u4e00-\u9fffA-Za-z]{1,12})$/)
    if (spaced && !optionLetterOf(cleaned) && !isQuestionStart(cleaned)) {
      pairs.push({ left: spaced[1], right: spaced[2] })
    }
  }
  return pairs
}

function extractColumnPairs(lines: OcrLine[]): { left: string; right: string }[] {
  const pairs: { left: string; right: string }[] = []
  const rows: OcrLine[][] = []
  for (const line of lines) {
    const row = rows[rows.length - 1]
    const rowBottom = row ? Math.max(...row.map((item) => item.bbox.y1)) : 0
    if (row && line.bbox.y0 < rowBottom - 4) row.push(line)
    else rows.push([line])
  }
  for (const row of rows) {
    const ordered = [...row].sort((a, b) => a.bbox.x0 - b.bbox.x0)
    if (ordered.length >= 2 && !optionLetterOf(ordered[0].text) && !isQuestionStart(ordered[0].text)) {
      pairs.push({ left: ordered[0].text, right: ordered[ordered.length - 1].text })
    }
  }
  return pairs
}

function medianLineHeight(lines: OcrLine[]): number {
  const heights = lines.map((line) => Math.max(1, line.bbox.y1 - line.bbox.y0)).sort((a, b) => a - b)
  return heights[Math.floor(heights.length / 2)] || 16
}

function splitQuestionBlocks(lines: OcrLine[]): Array<{ lines: OcrLine[]; sectionType: string }> {
  const expanded = expandInlineOptions(lines)
  const starts: number[] = []
  let seenOption = false
  let sawAnswer = false
  const gap = medianLineHeight(expanded) * 1.8

  for (let i = 0; i < expanded.length; i += 1) {
    const text = expanded[i].text
    if (isSectionHeader(text) || isDividerLine(text)) {
      seenOption = false
      continue
    }
    if (isAnswerLine(text)) {
      sawAnswer = true
      seenOption = false
      continue
    }
    const letter = optionLetterOf(text)
    const prev = expanded[i - 1]
    const largeGap = Boolean(prev && expanded[i].bbox.y0 - prev.bbox.y1 > gap)
    if (isQuestionStart(text)) {
      starts.push(i)
      seenOption = false
      sawAnswer = false
      continue
    }
    if (letter === 'A' && (seenOption || largeGap || sawAnswer) && (starts.length || sawAnswer)) {
      if (!starts.length) starts.push(0)
      starts.push(i)
      seenOption = true
      sawAnswer = false
      continue
    }
    if (letter) seenOption = true
  }

  if (!starts.length) return expanded.length ? [{ lines: expanded, sectionType: '' }] : []

  const blocks: Array<{ lines: OcrLine[]; sectionType: string }> = []
  for (let i = 0; i < starts.length; i += 1) {
    const from = starts[i]
    const to = i + 1 < starts.length ? starts[i + 1] : expanded.length
    let sectionType = ''
    for (let j = from - 1; j >= 0; j -= 1) {
      if (isSectionHeader(expanded[j].text) || isTypeLabel(expanded[j].text)) {
        sectionType = expanded[j].text
        break
      }
      if (isQuestionStart(expanded[j].text)) break
    }
    const slice = expanded.slice(from, to).filter((line) => !isDividerLine(line.text) && !isSectionHeader(line.text))
    while (
      slice.length &&
      !isQuestionStart(slice[0].text) &&
      !optionLetterOf(slice[0].text) &&
      !isAnswerLine(slice[0].text) &&
      !/[?？]/.test(slice[0].text) &&
      slice[0].text.length <= 12
    ) {
      slice.shift()
    }
    if (sectionType) {
      slice.unshift({
        text: sectionType,
        bbox: slice[0]?.bbox ?? expanded[from].bbox,
        confidence: 90,
      })
    }
    if (slice.length) blocks.push({ lines: slice, sectionType })
  }
  return blocks
}

function contentLines(lines: OcrLine[]): OcrLine[] {
  return lines.filter((line) => !isSectionHeader(line.text) && !isTypeLabel(line.text) && !isDividerLine(line.text))
}

function blockRegion(lines: OcrLine[], pageWidth: number, pageHeight: number, nextTop?: number) {
  const usable = contentLines(lines)
  if (!usable.length || pageWidth <= 0 || pageHeight <= 0) return undefined
  const y0 = Math.max(0, Math.min(...usable.map((line) => line.bbox.y0)) - 8)
  const contentBottom = Math.max(...usable.map((line) => line.bbox.y1))
  const y1 = Math.min(
    pageHeight,
    nextTop != null ? Math.max(contentBottom + 8, nextTop - 6) : Math.max(contentBottom + 8, Math.min(pageHeight, contentBottom + pageHeight * 0.08)),
  )
  return { x: 0, y: y0, width: Math.max(1, pageWidth), height: Math.max(1, y1 - y0) }
}

function isDenominatorLine(text: string): boolean {
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned || optionLetterOf(cleaned) || isQuestionStart(cleaned)) return false
  const tokens = cleaned.split(' ').filter(Boolean)
  return tokens.length >= 3 && tokens.length <= 6 && tokens.every((token) => /^[\dA-Za-z+\-−]{1,4}$/.test(token))
}

export function attachFractionDenominators(lines: OcrLine[]): OcrLine[] {
  const next: OcrLine[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const marks = [...line.text.matchAll(new RegExp(OPTION_MARK.source, 'g'))]
    const following = lines[i + 1]
    if (marks.length >= 2 && following && isDenominatorLine(following.text)) {
      const dens = following.text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
      const parts = line.text.split(/(?=(?:^|\s)(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）])/).map((part) => part.trim()).filter(Boolean)
      if (parts.length >= 2 && dens.length >= parts.length) {
        const merged = parts
          .map((part, index) => {
            const body = part.replace(/^(?:[A-Da-d]|[Pp]|Cc)\s*[.、．,，)）]?\s*/, '').trim()
            const den = dens[index]
            if (!body || !den || body.includes('/')) return part
            return `${part.replace(body, `${body}/${den}`)}`
          })
          .join('    ')
        next.push({
          ...line,
          text: merged,
          bbox: {
            ...line.bbox,
            y1: Math.max(line.bbox.y1, following.bbox.y1),
          },
        })
        i += 1
        continue
      }
    }
    next.push(line)
  }
  return next
}

export function locateQuestionRegions(page: OcrPage): Array<{ lines: OcrLine[]; region: { x: number; y: number; width: number; height: number } }> {
  const filtered = attachFractionDenominators(filterQuestionLines(page.lines, page.height, page.width))
  const blocks = splitQuestionBlocks(filtered)
  if (blocks.length < 2) return []
  const starts = blocks.map((block) => {
    const usable = contentLines(block.lines)
    return usable.length ? Math.min(...usable.map((line) => line.bbox.y0)) : 0
  })
  return blocks.map((block, index) => {
    const nextTop = index + 1 < starts.length ? starts[index + 1] : page.height * 0.965
    const region = blockRegion(block.lines, page.width, page.height, nextTop) ?? {
      x: 0,
      y: 0,
      width: page.width,
      height: page.height,
    }
    return { lines: block.lines, region }
  })
}

function averageConfidence(lines: OcrLine[]): number {
  if (!lines.length) return 0
  return lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length / 100
}

function mark(fields: string[], field: string, bad: boolean) {
  if (bad) fields.push(field)
}

function buildDraft(lines: OcrLine[], sourceImageIndex: number, pageWidth = 0, pageHeight = 0): DraftQuestion | null {
  const texts = lines.map((line) => line.text).filter(Boolean)
  if (!texts.length) return null
  const cleaned = texts.filter(
    (line) =>
      !/^计算机基础练习$/.test(line) &&
      !/注意事项|答题前|每日练\s*\d+\s*题|第\s*\d+\s*页|考试时间|满分\s*[:：]?\s*\d+|科目\s*[:：]/.test(line) &&
      !/^[\u4e00-\u9fffA-Za-z0-9]{2,16}(练习卷|模拟卷|测试卷|试卷|考试卷)$/.test(line),
  )
  const joined = cleaned.join('\n')
  const explicit = detectExplicitType(cleaned.filter((line) => isSectionHeader(line) || isTypeLabel(line)).slice(0, 2).join('\n') || cleaned.slice(0, 3).join('\n') || joined)
  const answers = extractAnswers(cleaned)
  const working = answers.rest.filter((line) => !isSectionHeader(line) && !/^计算机基础练习$/.test(line))
  const workingLines = working.map((text, index) => {
    const found = lines.find((line) => line.text === text || cleanLine(line.text) === text)
    return (
      found ?? {
        text,
        bbox: { x0: 0, y0: index * 20, x1: 100, y1: index * 20 + 16 },
        confidence: 80,
      }
    )
  })
  const optionScan = collectChoiceOptions(workingLines)
  const restored = restoreLetters(optionScan.options).filter((item) => item.text)
  const pairs = extractPairs(working)
  const hasOptionLetters = working.some((line) => optionLetterOf(line))
  const columnPairs =
    pairs.length >= 2 || hasOptionLetters
      ? pairs
      : extractColumnPairs(workingLines.filter((line) => !isTypeLabel(line.text) && !isQuestionStart(line.text)))
  const resolvedPairs = pairs.length >= 2 ? pairs : columnPairs
  const hasTrueFalseChoices = working.some((line) => /^(正确|错误|对|错)$/.test(line))
  const pairedTrueFalse = /正确/.test(joined) && /错误/.test(joined) || /(?:^|\s)对(?:\s|$)/.test(joined) && /(?:^|\s)错(?:\s|$)/.test(joined)
  const looksLikeChoice =
    restored.length >= 2 ||
    working.some((line) => optionLetterOf(line) || isBrokenOptionStart(line)) ||
    (/正确答案/.test(joined) && /您选择|你选择|用户选择/.test(joined))

  let type: QuestionType = 'choice'
  let certain = false
  let multiple = false

  if (restored.length >= 2) {
    type = 'choice'
    multiple = explicit?.multiple ?? parseChoiceKeys(answers.correct).length > 1
    certain = true
  } else if (resolvedPairs.length >= 2 && !looksLikeChoice && !working.some((line) => optionLetterOf(line))) {
    type = 'matching'
    certain = true
  } else if (hasTrueFalseChoices || pairedTrueFalse || parseBoolAnswer(answers.correct) !== null) {
    type = 'truefalse'
    certain = Boolean(hasTrueFalseChoices || pairedTrueFalse || parseBoolAnswer(answers.correct) !== null)
  } else if (explicit) {
    type = explicit.type
    multiple = explicit.multiple
    certain = explicit.certain && (explicit.type !== 'choice' || restored.length >= 2)
  } else if (looksLikeChoice) {
    type = 'choice'
    certain = restored.length >= 2
  } else if (working.length && !looksLikeChoice && pairs.length === 0) {
    const incompleteChoice = /[A-D][\.、．]/.test(joined) || /选项/.test(joined)
    const clearDescription = /请简述|请说明|简答|论述|描述题/.test(joined)
    if (incompleteChoice) {
      type = 'choice'
      certain = false
    } else if (clearDescription) {
      type = 'description'
      certain = Boolean(answers.correct)
    } else {
      type = 'choice'
      certain = false
    }
  }

  if (type === 'description' && (looksLikeChoice || explicit?.type === 'choice' || /单选|多选|选择题/.test(joined))) {
    type = 'choice'
    certain = false
  }

  const draft = emptyDraft(type)
  draft.sourceImageIndex = sourceImageIndex
  draft.rawText = joined
  draft.multiple = multiple || (type === 'choice' && parseChoiceKeys(answers.correct).length > 1)
  draft.userAnswer = answers.user
  draft.explanation = answers.explanation
  draft.confidence = averageConfidence(lines)
  const uncertain: string[] = []

  const stemConfidence = averageConfidence(lines.filter((line) => optionScan.stemLines.includes(line.text)))

  if (type === 'choice') {
    draft.options = restored.length
      ? ['A', 'B', 'C', 'D'].map((key) => {
          const item = restored.find((option) => option.key === key)
          return { key, text: item?.text ?? '' }
        })
      : emptyDraft('choice').options
    const stemCandidate = optionScan.stemLines.filter((line) => !isTypeLabel(line) && /[\u4e00-\u9fffA-Za-z0-9=+\-−√∑∩≤≥∈⊥{}|^_]/.test(line))
    const formulaStem = stemCandidate.find((line) => /计算公式|为[:：]$/.test(line))
    draft.stem = (formulaStem ? [formulaStem] : stemCandidate)
      .join('')
      .replace(/^题干\s*[:：]?\s*/, '')
      .replace(/^mF\s*/, '')
      .replace(/^[A-Za-z0-9|<>]+\s+(?=[\u4e00-\u9fff])/, '')
      .replace(/^[A-Za-z]+(?=[\u4e00-\u9fff])/, '')
      .replace(/为[:：;；]$/, '为：')
      .trim()
    if (!draft.stem) {
      draft.stem = working.filter((line) => !optionLetterOf(line) && !isBrokenOptionStart(line)).join('')
    }
    const keys = parseChoiceKeys(answers.correct)
    draft.correctKeys = keys.filter((key) => draft.options.some((option) => option.key === key))
    if (stemConfidence > 0 && stemConfidence < LOW_CONFIDENCE / 100 && !/[/√iI{}∩|^_]/.test(draft.stem)) draft.stem = ''
    mark(
      uncertain,
      'options',
      restored.length < 4 ||
        draft.options.some((item) => !item.text) ||
        restored.some((item) => optionTextUncertain(item.text, item.confidence)),
    )
    mark(uncertain, 'answer', draft.correctKeys.length === 0)
  } else if (type === 'truefalse') {
    draft.stem = working
      .filter((line) => !isTypeLabel(line) && !/^(正确|错误|对|错)([“"'\s]*(正确|错误|对|错))*$/.test(line.replace(/\s+/g, '')))
      .join('')
      .replace(/正确[“"”']?错误$/, '')
      .replace(/对[“"”']?错$/, '')
    draft.correctBool = parseBoolAnswer(answers.correct)
    mark(uncertain, 'answer', draft.correctBool === null)
  } else if (type === 'matching') {
    draft.pairs = resolvedPairs.length
      ? resolvedPairs.map((pair) => ({ id: crypto.randomUUID(), left: pair.left, right: pair.right }))
      : emptyDraft('matching').pairs
    const pairTexts = new Set(resolvedPairs.flatMap((pair) => [pair.left, pair.right]))
    draft.stem =
      working
        .filter((line) => !isTypeLabel(line) && !extractPairs([line]).length && !pairTexts.has(line))
        .join('') || '请将左右两项正确配对。'
    mark(uncertain, 'pairs', resolvedPairs.length < 2)
    mark(uncertain, 'answer', resolvedPairs.length < 2)
  } else {
    draft.stem = working.filter((line) => !isTypeLabel(line)).join('')
    draft.referenceAnswer = answers.correct
    mark(uncertain, 'answer', !draft.referenceAnswer)
  }

  draft.stem = draft.stem
    .replace(/^[（(][^）)]{0,6}[）)]\s*/, '')
    .replace(/^\s*(?:第\s*)?\d{1,3}\s*[,，.、．)）题]?\s*/, '')
    .replace(/^\(?[A-Za-z]{0,3}\d{1,2}\s*[.、．]\s*(?=[A-Za-z])/, '')
    .replace(/^[A-Za-z]+(?=[\u4e00-\u9fff])/, '')
    .trim()
  if (/广告|正确率|本人作答|全站作答|开通会员|试题详解|收藏|分享/.test(draft.stem)) {
    draft.stem = ''
  }
  draft.options = draft.options.map((option) =>
    /广告|正确率|本人作答|全站作答|开通会员|试题详解/.test(option.text) ? { ...option, text: '' } : option,
  )
  mark(
    uncertain,
    'stem',
    !draft.stem ||
      /==/.test(draft.stem) ||
      /\/\(?-?\d{2,}[+＋]/.test(draft.stem) ||
      /[+＋][iI1]\d/.test(draft.stem) ||
      (/\/[^/\s]+/.test(draft.stem) && /复数|虚部|共轭/.test(draft.stem) && !/i/.test(draft.stem)),
  )
  mark(uncertain, 'type', !certain)
  if (draft.confidence < 0.7) mark(uncertain, 'stem', true)
  if (!certain) mark(uncertain, 'manual', true)
  draft.uncertainFields = unique(uncertain)
  draft.needsReview = draft.uncertainFields.length > 0
  draft.sourceRegion = blockRegion(lines, pageWidth, pageHeight)
  return draft
}

export function parseOcrPage(page: OcrPage, sourceImageIndex = 0): DraftQuestion[] {
  const filtered = attachFractionDenominators(filterQuestionLines(page.lines, page.height, page.width))
  const blocks = splitQuestionBlocks(filtered)
  const starts = blocks.map((block) => {
    const usable = contentLines(block.lines)
    return usable.length ? Math.min(...usable.map((line) => line.bbox.y0)) : 0
  })
  return blocks
    .map((block, index) => {
      const draft = buildDraft(block.lines, sourceImageIndex, page.width, page.height)
      if (!draft) return null
      const nextTop = blocks.length >= 2 ? (index + 1 < starts.length ? starts[index + 1] : page.height * 0.965) : undefined
      draft.sourceRegion = blockRegion(block.lines, page.width, page.height, nextTop) ?? draft.sourceRegion
      return draft
    })
    .filter((item): item is DraftQuestion => Boolean(item && (item.stem || item.options.some((option) => option.text) || item.pairs.some((pair) => pair.left || pair.right))))
}

export function parseOcrText(raw: string): DraftQuestion[] {
  const page: OcrPage = {
    fileName: 'text',
    originalUrl: '',
    previewUrl: '',
    width: 0,
    height: 0,
    lines: linesFromText(raw),
    rawText: raw,
    confidence: 0.8,
  }
  return parseOcrPage(page, 0)
}

export function relabelOptions(draft: DraftQuestion): DraftQuestion {
  return {
    ...draft,
    options: draft.options.map((option, index) => ({ ...option, key: optionLetter(index) })),
  }
}
