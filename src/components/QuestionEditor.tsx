import { clampNote, countChars } from '../quiz'
import { optionLetter, TYPE_LABEL, QUESTION_TYPES, type DraftQuestion, type QuestionType } from '../types'

interface QuestionEditorProps {
  value: DraftQuestion
  onChange: (next: DraftQuestion) => void
  onRemove?: () => void
  indexLabel?: string
}

export function QuestionEditor({ value, onChange, onRemove, indexLabel }: QuestionEditorProps) {
  const uncertain = new Set(value.uncertainFields)

  function patch(partial: Partial<DraftQuestion>) {
    const uncertainFields = value.uncertainFields.filter((field) => {
      if (field === 'stem' && partial.stem !== undefined) return false
      if (field === 'type' && partial.type !== undefined) return false
      if (field === 'options' && partial.options !== undefined) return false
      if (field === 'answer' && (partial.correctKeys || partial.correctBool !== undefined || partial.referenceAnswer !== undefined || partial.pairs)) return false
      if (field === 'pairs' && partial.pairs !== undefined) return false
      return true
    })
    onChange({
      ...value,
      ...partial,
      uncertainFields,
      needsReview: partial.needsReview ?? uncertainFields.length > 0,
    })
  }

  function togglePending() {
    if (value.needsReview || value.uncertainFields.length) {
      onChange({ ...value, needsReview: false, uncertainFields: [] })
      return
    }
    onChange({ ...value, needsReview: true, uncertainFields: [...value.uncertainFields, 'manual'] })
  }

  function setType(type: QuestionType) {
    patch({ type })
  }

  return (
    <article className={`editor-card ${value.needsReview || value.uncertainFields.length ? 'needs-review' : ''}`}>
      <header className="editor-head">
        <strong>{indexLabel ?? '题目'}</strong>
        {(value.needsReview || value.uncertainFields.length > 0) && (
          <span className="badge warn">
            待人工确认{value.uncertainFields.length ? `：${value.uncertainFields.map(fieldLabel).join('、')}` : ''}
          </span>
        )}
        <button type="button" className="btn tiny" onClick={togglePending}>
          {value.needsReview || value.uncertainFields.length ? '取消待人工确认' : '标记待人工确认'}
        </button>
        {onRemove && (
          <button type="button" className="btn tiny danger" onClick={onRemove}>
            删除题目
          </button>
        )}
      </header>

      <label className="field">
        <span>题型 {uncertain.has('type') && <em>待核对</em>}</span>
        <select value={value.type} onChange={(event) => setType(event.target.value as QuestionType)}>
          {QUESTION_TYPES.map((type) => (
            <option key={type} value={type}>
              {TYPE_LABEL[type]}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span>题干 {uncertain.has('stem') && <em>待核对</em>}</span>
        <textarea
          rows={3}
          value={value.stem}
          onChange={(event) => patch({ stem: event.target.value })}
          placeholder="请输入题干"
        />
      </label>

      {value.type === 'choice' && (
        <div className="field">
          <span>选项与正确答案 {uncertain.has('options') || uncertain.has('answer') ? <em>待核对</em> : null}</span>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={value.multiple}
              onChange={(event) => patch({ multiple: event.target.checked, correctKeys: event.target.checked ? value.correctKeys : value.correctKeys.slice(0, 1) })}
            />
            多选题
          </label>
          {value.options.map((option, index) => (
            <div className="option-edit" key={`${option.key}-${index}`}>
              <label className="inline-check">
                <input
                  type={value.multiple ? 'checkbox' : 'radio'}
                  name={`correct-${value.id}`}
                  checked={value.correctKeys.includes(option.key)}
                  onChange={() => {
                    if (value.multiple) {
                      const next = value.correctKeys.includes(option.key)
                        ? value.correctKeys.filter((key) => key !== option.key)
                        : [...value.correctKeys, option.key]
                      patch({ correctKeys: next })
                    } else {
                      patch({ correctKeys: [option.key] })
                    }
                  }}
                />
                <b>{option.key}</b>
              </label>
              <input
                value={option.text}
                onChange={(event) => {
                  const options = value.options.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, text: event.target.value } : item,
                  )
                  patch({ options })
                }}
                placeholder={`选项 ${option.key}`}
              />
              <button
                type="button"
                className="btn tiny ghost"
                disabled={value.options.length <= 2}
                onClick={() => {
                  const options = value.options
                    .filter((_, itemIndex) => itemIndex !== index)
                    .map((item, itemIndex) => ({ ...item, key: optionLetter(itemIndex) }))
                  const correctKeys = value.correctKeys
                    .map((key) => {
                      const oldIndex = value.options.findIndex((item) => item.key === key)
                      if (oldIndex === index) return ''
                      const newIndex = oldIndex > index ? oldIndex - 1 : oldIndex
                      return optionLetter(newIndex)
                    })
                    .filter(Boolean)
                  patch({ options, correctKeys })
                }}
              >
                删
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn tiny"
            disabled={value.options.length >= 8}
            onClick={() =>
              patch({
                options: [...value.options, { key: optionLetter(value.options.length), text: '' }],
              })
            }
          >
            添加选项
          </button>
        </div>
      )}

      {value.type === 'truefalse' && (
        <div className="field">
          <span>正确答案 {uncertain.has('answer') && <em>待核对</em>}</span>
          <div className="choice-row">
            <button
              type="button"
              className={`btn ${value.correctBool === true ? 'primary' : ''}`}
              onClick={() => patch({ correctBool: true })}
            >
              正确
            </button>
            <button
              type="button"
              className={`btn ${value.correctBool === false ? 'primary' : ''}`}
              onClick={() => patch({ correctBool: false })}
            >
              错误
            </button>
          </div>
        </div>
      )}

      {value.type === 'matching' && (
        <div className="field">
          <span>对应关系 {uncertain.has('pairs') || uncertain.has('answer') ? <em>待核对</em> : null}</span>
          {value.pairs.map((pair, index) => (
            <div className="pair-edit" key={pair.id}>
              <input
                value={pair.left}
                placeholder={`左侧 ${index + 1}`}
                onChange={(event) => {
                  const pairs = value.pairs.map((item) =>
                    item.id === pair.id ? { ...item, left: event.target.value } : item,
                  )
                  patch({ pairs })
                }}
              />
              <span>——</span>
              <input
                value={pair.right}
                placeholder={`右侧 ${index + 1}`}
                onChange={(event) => {
                  const pairs = value.pairs.map((item) =>
                    item.id === pair.id ? { ...item, right: event.target.value } : item,
                  )
                  patch({ pairs })
                }}
              />
              <button
                type="button"
                className="btn tiny ghost"
                disabled={value.pairs.length <= 2}
                onClick={() => patch({ pairs: value.pairs.filter((item) => item.id !== pair.id) })}
              >
                删
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn tiny"
            onClick={() =>
              patch({
                pairs: [...value.pairs, { id: crypto.randomUUID(), left: '', right: '' }],
              })
            }
          >
            添加一组
          </button>
        </div>
      )}

      {(value.userAnswer || value.explanation || value.confidence > 0) && (
        <div className="ocr-meta">
          {value.userAnswer && <p>识别到的用户选择：{value.userAnswer}（不会当作正确答案）</p>}
          {value.explanation && <p>解析：{value.explanation}</p>}
          {value.confidence > 0 && <p>识别置信度：{Math.round(value.confidence * 100)}%</p>}
        </div>
      )}

      {value.type === 'description' && (
        <label className="field">
          <span>参考答案 {uncertain.has('answer') && <em>待核对</em>}</span>
          <textarea
            rows={3}
            value={value.referenceAnswer}
            onChange={(event) => patch({ referenceAnswer: event.target.value })}
            placeholder="请输入参考答案，识别不到时请人工填写"
          />
        </label>
      )}

      <label className="field">
        <span>
          本题注释 <small>{countChars(value.note)}/100</small>
        </span>
        <textarea
          rows={3}
          value={value.note}
          onChange={(event) => patch({ note: clampNote(event.target.value) })}
          placeholder="可选，1至100字，确认前可修改或清空"
        />
      </label>

      {value.rawText && (
        <details className="raw-ocr">
          <summary>查看识别原文</summary>
          <pre>{value.rawText}</pre>
        </details>
      )}
    </article>
  )
}

function fieldLabel(field: string): string {
  const map: Record<string, string> = {
    type: '题型',
    stem: '题干',
    options: '选项',
    answer: '答案',
    pairs: '配对',
    userAnswer: '用户选择',
    manual: '人工标记',
  }
  return map[field] ?? field
}
