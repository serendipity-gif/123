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
  return /^(?:[一二三四五六七八九十]+[、.．]\s*)?(?:选择题|判断题|连线题|匹配题|描述题|简答题|单选题|多选题)\s*$/.test(text)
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
  const match = cleaned.match(/^([A-Ha-h])\s*[.、．)）:：]/) || cleaned.match(/^([A-Da-d])\s*[（(]/)
  return match ? match[1].toUpperCase() : null
}

function isBrokenOptionStart(text: string): boolean {
  const cleaned = stripIconPrefix(text)
  return /^[（(〈【]/.test(cleaned) || /^\d\s*[.、．]\s*[（(〈【]/.test(cleaned)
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
  return /^(?:第\s*)?\d{1,3}\s*[.、．)）题]/.test(text)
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
    const letter = optionLetterOf(text)
    const formulaStart = isBrokenOptionStart(text)
    const unlabeledBody = Boolean(current && optionClosed(current.parts) && looksLikeOptionBody(text))
    const canStart = Boolean(letter) || formulaStart || unlabeledBody
    const currentOpen = Boolean(current && !optionClosed(current.parts))
    if (canStart && (!currentOpen || Boolean(letter))) {
      current = {
        letter,
        parts: [stripIconPrefix(text).replace(/^([A-Ha-h])\s*[.、．)）:：]?\s*/, '').replace(/^\d\s*[.、．]\s*/, '')],
        y0: line.bbox.y0,
        confidence: line.confidence,
        samples: 1,
      }
      options.push(current)
      continue
    }
    if (current && !optionClosed(current.parts)) {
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

function restoreLetters(groups: OptionGroup[]): { key: string; text: string; confidence: number }[] {
  return groups.map((group, index) => ({
    key: group.letter ?? optionLetter(index),
    text: normalizeFormula(joinPieces(group.parts)),
    confidence: group.samples ? group.confidence / group.samples : 0,
  }))
}

function extractPairs(lines: string[]): { left: string; right: string }[] {
  const pairs: { left: string; right: string }[] = []
  for (const line of lines) {
    const cleaned = line.replace(/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）]?\s*/, '').trim()
    const match = cleaned.match(new RegExp(`^${PAIR_SPLIT.source}$`))
    if (match) pairs.push({ left: match[1].trim(), right: match[2].trim() })
  }
  return pairs
}

function splitQuestionBlocks(lines: OcrLine[]): OcrLine[][] {
  const numbered = lines
    .map((line, index) => (isQuestionStart(line.text) ? index : -1))
    .filter((index) => index >= 0)
  if (numbered.length >= 1) {
    const blocks: OcrLine[][] = []
    for (let i = 0; i < numbered.length; i += 1) {
      let from = numbered[i]
      while (from > 0 && isSectionHeader(lines[from - 1].text)) from -= 1
      if (i === 0) from = 0
      const to = i + 1 < numbered.length ? numbered[i + 1] : lines.length
      let end = to
      while (end > from && isSectionHeader(lines[end - 1].text)) end -= 1
      blocks.push(lines.slice(from, end))
    }
    return blocks.filter((block) => block.length)
  }
  return [lines]
}

function averageConfidence(lines: OcrLine[]): number {
  if (!lines.length) return 0
  return lines.reduce((sum, line) => sum + line.confidence, 0) / lines.length / 100
}

function mark(fields: string[], field: string, bad: boolean) {
  if (bad) fields.push(field)
}

function buildDraft(lines: OcrLine[], sourceImageIndex: number): DraftQuestion | null {
  const texts = lines.map((line) => line.text).filter(Boolean)
  if (!texts.length) return null
  const cleaned = texts.filter((line) => !/^计算机基础练习$/.test(line))
  const joined = cleaned.join('\n')
  const explicit = detectExplicitType(cleaned.filter((line) => !isSectionHeader(line)).slice(0, 3).join('\n') || joined)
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
  const hasTrueFalseChoices = working.some((line) => /^(正确|错误)$/.test(line))
  const looksLikeChoice =
    restored.length >= 2 ||
    working.some((line) => optionLetterOf(line) || isBrokenOptionStart(line)) ||
    (/正确答案/.test(joined) && /您选择|你选择|用户选择/.test(joined))

  let type: QuestionType = 'choice'
  let certain = false
  let multiple = false

  if (looksLikeChoice && (!explicit || explicit.type === 'choice' || explicit.type === 'description')) {
    type = 'choice'
    multiple = explicit?.multiple ?? parseChoiceKeys(answers.correct).length > 1
    certain = restored.length >= 2
  } else if (explicit) {
    type = explicit.type
    multiple = explicit.multiple
    certain = explicit.certain
  } else if (looksLikeChoice) {
    type = 'choice'
    certain = restored.length >= 2
  } else if (pairs.length >= 2) {
    type = 'matching'
    certain = true
  } else if (hasTrueFalseChoices || parseBoolAnswer(answers.correct) !== null) {
    type = 'truefalse'
    certain = parseBoolAnswer(answers.correct) !== null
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
      ? restored.map((item) => ({
          key: item.key,
          text: item.confidence < LOW_CONFIDENCE ? '' : item.text,
        }))
      : emptyDraft('choice').options
    const stemCandidate = optionScan.stemLines.filter((line) => !isTypeLabel(line) && /[\u4e00-\u9fff]/.test(line))
    const formulaStem = stemCandidate.find((line) => /计算公式|为[:：]$/.test(line))
    draft.stem = (formulaStem ? [formulaStem] : stemCandidate)
      .join('')
      .replace(/^题干\s*[:：]?\s*/, '')
      .replace(/^mF\s*/, '')
      .replace(/^[A-Za-z0-9|<>]+\s+(?=[\u4e00-\u9fff])/, '')
      .replace(/为[:：;；]$/, '为：')
      .trim()
    if (!draft.stem) {
      draft.stem = working.filter((line) => !optionLetterOf(line) && !isBrokenOptionStart(line)).join('')
    }
    const keys = parseChoiceKeys(answers.correct)
    draft.correctKeys = keys.filter((key) => draft.options.some((option) => option.key === key))
    if (stemConfidence > 0 && stemConfidence < LOW_CONFIDENCE / 100) draft.stem = ''
    mark(uncertain, 'options', restored.length < 4 || draft.options.some((item) => !item.text))
    mark(uncertain, 'answer', draft.correctKeys.length === 0)
  } else if (type === 'truefalse') {
    draft.stem = working.filter((line) => !isTypeLabel(line) && !/^(正确|错误)$/.test(line)).join('')
    draft.correctBool = parseBoolAnswer(answers.correct)
    mark(uncertain, 'answer', draft.correctBool === null)
  } else if (type === 'matching') {
    draft.pairs = pairs.length
      ? pairs.map((pair) => ({ id: crypto.randomUUID(), left: pair.left, right: pair.right }))
      : emptyDraft('matching').pairs
    draft.stem = working.filter((line) => !isTypeLabel(line) && !extractPairs([line]).length).join('') || '请将左右两项正确配对。'
    mark(uncertain, 'pairs', pairs.length < 2)
    mark(uncertain, 'answer', pairs.length < 2)
  } else {
    draft.stem = working.filter((line) => !isTypeLabel(line)).join('')
    draft.referenceAnswer = answers.correct
    mark(uncertain, 'answer', !draft.referenceAnswer)
  }

  draft.stem = draft.stem.replace(/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）题]?\s*/, '').trim()
  if (/广告|正确率|本人作答|全站作答|开通会员|试题详解|收藏|分享/.test(draft.stem)) {
    draft.stem = ''
  }
  draft.options = draft.options.map((option) =>
    /广告|正确率|本人作答|全站作答|开通会员|试题详解/.test(option.text) ? { ...option, text: '' } : option,
  )
  mark(uncertain, 'stem', !draft.stem)
  mark(uncertain, 'type', !certain)
  if (draft.confidence < 0.7) mark(uncertain, 'stem', true)
  if (!certain) mark(uncertain, 'manual', true)
  draft.uncertainFields = unique(uncertain)
  draft.needsReview = draft.uncertainFields.length > 0
  return draft
}

export function parseOcrPage(page: OcrPage, sourceImageIndex = 0): DraftQuestion[] {
  const filtered = filterQuestionLines(page.lines, page.height)
  const blocks = splitQuestionBlocks(filtered)
  return blocks
    .map((block) => buildDraft(block, sourceImageIndex))
    .filter((item): item is DraftQuestion => Boolean(item && (item.stem || item.options.some((option) => option.text))))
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
