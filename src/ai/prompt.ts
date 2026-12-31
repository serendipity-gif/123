import { formatCorrectAnswer } from '../quiz'
import type { Question } from '../types'

const COMMON_RULES = [
  '请用简明的简体中文作答，不要使用复杂排版。',
  '请用编号分点说明。',
  '不要重复题干原文。',
  '请解释推理过程，不要只给出结论。',
].join('')

export function questionNeedsAnalysisFallback(question: Question): boolean {
  if (question.uncertainFields.length) return true
  if (question.type === 'choice') return question.correctKeys.length === 0
  if (question.type === 'truefalse') return question.correctBool === null
  if (question.type === 'matching') {
    return question.pairs.length === 0 || question.pairs.some((pair) => !pair.left.trim() || !pair.right.trim())
  }
  return !question.referenceAnswer.trim()
}

function choiceBlock(question: Question): string {
  const options = question.options
    .map((option) => `${option.key}. ${option.text.trim() || '（选项为空）'}`)
    .join('\n')
  const kind = question.multiple ? '多选题' : '单选题'
  return [`题型：${kind}`, `题干：${question.stem}`, `全部选项：\n${options}`, `正确答案：${formatCorrectAnswer(question)}`].join('\n')
}

export function buildAnalysisPrompt(question: Question): string {
  const missing = questionNeedsAnalysisFallback(question)
  const fallback = missing ? '本题暂无标准答案，请根据题干进行分析。' : ''
  let body = ''
  if (question.type === 'choice') {
    body = [
      choiceBlock(question),
      missing
        ? '请根据题干和选项分析可能的正确选项，并说明理由。'
        : '请说明正确选项为什么对，以及其他选项为什么错。',
    ].join('\n')
  } else if (question.type === 'truefalse') {
    body = [
      '题型：判断题',
      `题干：${question.stem}`,
      `正确答案：${formatCorrectAnswer(question)}`,
      missing ? '请根据题干分析该说法是否成立，并说明依据。' : '请解释判断依据。',
    ].join('\n')
  } else if (question.type === 'matching') {
    const left = question.pairs.map((pair, index) => `${index + 1}. ${pair.left.trim() || '（左侧为空）'}`).join('\n')
    const right = question.pairs.map((pair, index) => `${index + 1}. ${pair.right.trim() || '（右侧为空）'}`).join('\n')
    body = [
      '题型：连线题',
      `题干：${question.stem}`,
      `左侧项目：\n${left}`,
      `右侧项目：\n${right}`,
      `正确配对：${formatCorrectAnswer(question)}`,
      missing ? '请根据题干和左右项目分析可能的配对，并说明理由。' : '请解释配对逻辑。',
    ].join('\n')
  } else {
    body = [
      '题型：描述题',
      `题干：${question.stem}`,
      `参考答案：${formatCorrectAnswer(question)}`,
      missing ? '请根据题干分析并分点说明。' : '请分点解释参考答案，必要时补充说明。',
    ].join('\n')
  }
  return [COMMON_RULES, fallback, body].filter(Boolean).join('\n\n')
}
