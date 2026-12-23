import {
  emptyDraft,
  optionLetter,
  type DraftQuestion,
  type QuestionType,
} from '../types'

const SECTION_HEADER =
  /^\s*(?:[一二三四五六七八九十]+[、.．]\s*)?(?:选择题|判断题|连线题|匹配题|描述题|简答题|问答题)\s*[:：]?\s*$/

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

function isSectionHeader(line: string): boolean {
  return SECTION_HEADER.test(line.trim())
}

function stripSectionHeaders(block: string): string {
  return block
    .split('\n')
    .filter((line) => !isSectionHeader(line))
    .join('\n')
    .trim()
}

function splitBlocks(text: string): string[] {
  const numbered = text
    .split(/(?=(?:^|\n)\s*(?:第\s*)?\d{1,3}\s*[.、．)）题])/)
    .map((item) => item.trim())
    .filter(Boolean)

  const useful = numbered.filter((block) => {
    const stripped = stripSectionHeaders(block)
    if (!stripped) return false
    if (/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）题]/.test(stripped)) return true
    return extractOptions(stripped).length >= 2 || extractPairs(stripped).length >= 2 || /答案\s*[:：]/.test(stripped)
  })

  if (useful.length) return useful.map(stripSectionHeaders).filter(Boolean)

  const byHeader = text
    .split(/\n(?=\s*(?:[一二三四五六七八九十]+[、.．]\s*)?(?:选择题|判断题|连线题|匹配题|描述题|简答题))/)
    .map((item) => stripSectionHeaders(item))
    .filter((item) => item.replace(/\s/g, '').length >= 4)

  if (byHeader.length) return byHeader
  return text.trim() ? [stripSectionHeaders(text)] : []
}

function extractAnswerLine(block: string): { answer: string; rest: string; found: boolean } {
  const match = block.match(/(?:正确)?答案\s*[:：]\s*([^\n]+)/)
  if (!match) return { answer: '', rest: block, found: false }
  return {
    answer: match[1].trim(),
    rest: block.replace(match[0], '').trim(),
    found: true,
  }
}

function extractOptions(block: string): { key: string; text: string }[] {
  const options: { key: string; text: string }[] = []
  const regex = /(?:^|\n)\s*([A-Ha-h])\s*[.、．)）:：]\s*([^\n]+)/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(block))) {
    options.push({ key: match[1].toUpperCase(), text: match[2].trim() })
  }
  if (options.length >= 2) return dedupeOptions(options)

  const inline = [
    ...block.matchAll(/([A-Ha-h])\s*[.、．)）:：]\s*([^A-Ha-h\n]{1,80}?)(?=\s+[A-Ha-h]\s*[.、．)）:：]|$)/g),
  ]
  if (inline.length >= 2) {
    return dedupeOptions(inline.map((item) => ({ key: item[1].toUpperCase(), text: item[2].trim() })))
  }
  return []
}

function dedupeOptions(options: { key: string; text: string }[]) {
  const seen = new Set<string>()
  const result: { key: string; text: string }[] = []
  for (const option of options) {
    if (seen.has(option.key)) continue
    seen.add(option.key)
    result.push(option)
  }
  return result.sort((a, b) => a.key.localeCompare(b.key))
}

function extractPairs(block: string): { left: string; right: string }[] {
  const pairs: { left: string; right: string }[] = []
  const lines = block.split('\n')
  for (const line of lines) {
    const cleaned = line.replace(/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）]?\s*/, '').trim()
    if (!cleaned || /答案/.test(cleaned) || extractOptions(cleaned).length) continue
    const match = cleaned.match(new RegExp(`^${PAIR_SPLIT.source}$`))
    if (match) {
      pairs.push({ left: match[1].trim(), right: match[2].trim() })
    }
  }
  return pairs
}

function detectType(block: string, answer: string): { type: QuestionType; certain: boolean } {
  const options = extractOptions(block)
  const pairs = extractPairs(block)
  const head = block.slice(0, 30)

  if (options.length >= 2) return { type: 'choice', certain: true }
  if (pairs.length >= 2) return { type: 'matching', certain: true }
  if (/判断/.test(head) || /^(正确|错误|对|错)$/.test(answer.replace(/\s/g, ''))) {
    return { type: 'truefalse', certain: true }
  }
  if (/连线|匹配/.test(head)) return { type: 'matching', certain: false }
  if (/描述|简答|问答|论述/.test(head)) return { type: 'description', certain: true }
  if (/选择|单选|多选/.test(head)) return { type: 'choice', certain: false }
  if (parseBoolAnswer(answer) !== null) return { type: 'truefalse', certain: false }
  if (answer && parseChoiceAnswer(answer).length && answer.replace(/[^A-Ha-h]/g, '').length === answer.replace(/\s/g, '').length) {
    return { type: 'choice', certain: false }
  }
  if (answer.trim().length >= 4) return { type: 'description', certain: true }
  return { type: 'description', certain: false }
}

function parseChoiceAnswer(answer: string): string[] {
  const letters = answer.toUpperCase().match(/[A-H]/g) ?? []
  return unique(letters)
}

function parseBoolAnswer(answer: string): boolean | null {
  const text = answer.replace(/\s/g, '')
  if (/^(正确|对|是|√|✓|T|TRUE|Y|YES)$/i.test(text)) return true
  if (/^(错误|错|否|×|✗|F|FALSE|N|NO)$/i.test(text)) return false
  if (/正确/.test(text) && !/错误/.test(text)) return true
  if (/错误/.test(text) && !/正确/.test(text)) return false
  return null
}

function stripStem(block: string, type: QuestionType): string {
  let stem = block
    .replace(/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）题]?\s*/, '')
    .replace(/^\s*(?:[一二三四]、)?\s*(?:选择题|判断题|连线题|匹配题|描述题|简答题)\s*[:：]?\s*/, '')
    .trim()
  if (type === 'choice') {
    stem = stem.replace(/(?:^|\n)\s*[A-Ha-h]\s*[.、．)）:：]\s*[^\n]+/g, '').trim()
  }
  if (type === 'matching') {
    const lines = stem.split('\n').filter((line) => {
      const cleaned = line.replace(/^\s*(?:第\s*)?\d{1,3}\s*[.、．)）]?\s*/, '').trim()
      return !new RegExp(`^${PAIR_SPLIT.source}$`).test(cleaned)
    })
    stem = lines.join('\n').trim()
  }
  return stem
}

function markUncertain(fields: string[], field: string, uncertain: boolean) {
  if (uncertain) fields.push(field)
}

export function parseOcrText(raw: string): DraftQuestion[] {
  const text = normalizeOcrText(raw)
  if (!text) return []
  const blocks = splitBlocks(text)
  const drafts: DraftQuestion[] = []

  for (const block of blocks) {
    if (block.replace(/\s/g, '').length < 2) continue
    const { answer, rest, found } = extractAnswerLine(block)
    const detected = detectType(rest || block, answer)
    const draft = emptyDraft(detected.type)
    draft.rawText = block
    const uncertain: string[] = []
    markUncertain(uncertain, 'type', !detected.certain)

    if (detected.type === 'choice') {
      const options = extractOptions(rest)
      draft.options = options.length ? options : emptyDraft('choice').options
      draft.stem = stripStem(rest, 'choice')
      const keys = found ? parseChoiceAnswer(answer) : []
      draft.correctKeys = keys.filter((key) => draft.options.some((option) => option.key === key))
      draft.multiple = draft.correctKeys.length > 1 || /多选/.test(block)
      markUncertain(uncertain, 'options', options.length < 2)
      markUncertain(uncertain, 'answer', !found || draft.correctKeys.length === 0)
    } else if (detected.type === 'truefalse') {
      draft.stem = stripStem(rest, 'truefalse')
      draft.correctBool = found ? parseBoolAnswer(answer) : parseBoolAnswer(rest)
      markUncertain(uncertain, 'answer', draft.correctBool === null)
    } else if (detected.type === 'matching') {
      const pairs = extractPairs(rest)
      draft.pairs = pairs.length
        ? pairs.map((pair) => ({ id: crypto.randomUUID(), left: pair.left, right: pair.right }))
        : emptyDraft('matching').pairs
      draft.stem = stripStem(rest, 'matching') || '请将左右两项正确配对。'
      markUncertain(uncertain, 'pairs', pairs.length < 2)
      markUncertain(uncertain, 'answer', pairs.length < 2)
    } else {
      draft.stem = stripStem(rest, 'description')
      draft.referenceAnswer = found ? answer : ''
      markUncertain(uncertain, 'answer', !found || !draft.referenceAnswer)
    }

    markUncertain(uncertain, 'stem', !draft.stem.trim())
    if (!draft.stem.trim()) {
      draft.stem = rest.slice(0, 200)
      markUncertain(uncertain, 'stem', true)
    }
    draft.uncertainFields = unique(uncertain)
    drafts.push(draft)
  }

  return drafts
}

export function relabelOptions(draft: DraftQuestion): DraftQuestion {
  return {
    ...draft,
    options: draft.options.map((option, index) => ({ ...option, key: optionLetter(index) })),
  }
}
