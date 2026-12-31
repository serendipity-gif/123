import { useEffect, useMemo, useRef, useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { ImageCrop } from './ImageCrop'
import { QuestionEditor } from './QuestionEditor'
import {
  clearIntakeMemory,
  loadIntakeMemory,
  saveIntakeMemory,
  type IntakeStep,
  type ScanMode,
} from '../intakeSession'
import { restorePrintedBlanks } from '../ocr/blanks'
import { locateQuestionCrops, recognizeImages, splitAndRecognizeQuestions } from '../ocr/engine'
import type { CropRect, OcrPage } from '../ocr/model'
import { locateQuestionRegions, parseOcrPage } from '../ocr/parse'
import { emptyDraft, QUESTION_TYPES, TYPE_LABEL, type DraftQuestion, type QuestionType } from '../types'

interface QuestionIntakeProps {
  title: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: (drafts: DraftQuestion[]) => void | Promise<void>
}

function markLowConfidence(draft: DraftQuestion): DraftQuestion {
  const uncertainFields = draft.uncertainFields.includes('manual')
    ? draft.uncertainFields
    : [...draft.uncertainFields, 'manual']
  return { ...draft, needsReview: true, uncertainFields }
}

function typeLabel(draft: DraftQuestion): string {
  return draft.type === 'choice' ? (draft.multiple ? '多选题' : '单选题') : TYPE_LABEL[draft.type]
}

function QuestionRegionImage({
  page,
  region,
  alt,
}: {
  page: OcrPage
  region?: DraftQuestion['sourceRegion']
  alt: string
}) {
  const [url, setUrl] = useState(page.previewUrl || page.originalUrl)

  useEffect(() => {
    if (!region || !page.previewUrl || page.width <= 0 || page.height <= 0) {
      setUrl(page.previewUrl || page.originalUrl)
      return
    }
    let cancelled = false
    const image = new Image()
    image.onload = () => {
      if (cancelled) return
      const scaleX = image.naturalWidth / page.width
      const scaleY = image.naturalHeight / page.height
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(region.width * scaleX))
      canvas.height = Math.max(1, Math.round(region.height * scaleY))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.drawImage(
        image,
        region.x * scaleX,
        region.y * scaleY,
        region.width * scaleX,
        region.height * scaleY,
        0,
        0,
        canvas.width,
        canvas.height,
      )
      setUrl(canvas.toDataURL('image/png'))
    }
    image.src = page.previewUrl
    return () => {
      cancelled = true
    }
  }, [page, region])

  return <img src={url} alt={alt} />
}

export function QuestionIntake({ title, confirmLabel, onCancel, onConfirm }: QuestionIntakeProps) {
  const restored = loadIntakeMemory()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const replacePickRef = useRef(false)
  const [files, setFiles] = useState<File[]>(restored?.files ?? [])
  const [crops, setCrops] = useState<Array<CropRect | undefined>>(restored?.crops ?? [])
  const [cropIndex, setCropIndex] = useState(0)
  const [pages, setPages] = useState<OcrPage[]>(restored?.pages ?? [])
  const [drafts, setDrafts] = useState<DraftQuestion[]>(restored?.drafts ?? [])
  const [reviewIndex, setReviewIndex] = useState(restored?.reviewIndex ?? 0)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [step, setStep] = useState<IntakeStep>(restored?.step ?? 'choose')
  const [scanMode, setScanMode] = useState<ScanMode>(restored?.scanMode ?? 'full')
  const [defaultType, setDefaultType] = useState<QuestionType>(restored?.defaultType ?? 'choice')
  const [manualCount, setManualCount] = useState(restored?.manualCount ?? 1)
  const [pendingRemove, setPendingRemove] = useState<string | null>(null)
  const [confirmUncertain, setConfirmUncertain] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [dragFileIndex, setDragFileIndex] = useState<number | null>(null)
  const [skipped, setSkipped] = useState<boolean[]>([])

  const uncertainCount = useMemo(
    () => drafts.filter((item) => item.needsReview || item.uncertainFields.length > 0).length,
    [drafts],
  )
  const importCount = drafts.filter((item) => item.stem.trim()).length
  const currentDraft = drafts[reviewIndex]
  const currentPage = currentDraft ? pages[currentDraft.sourceImageIndex] : undefined

  useEffect(() => {
    saveIntakeMemory({
      step,
      scanMode,
      drafts,
      reviewIndex,
      crops,
      defaultType,
      manualCount,
      files,
      pages,
    })
  }, [step, scanMode, drafts, reviewIndex, crops, defaultType, manualCount, files, pages])

  useEffect(() => {
    if (step !== 'confirm' && step !== 'crop') return
    function onKey(event: KeyboardEvent) {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        if (step === 'crop') setCropIndex((index) => Math.max(0, index - 1))
        else setReviewIndex((index) => Math.max(0, index - 1))
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        if (step === 'crop') setCropIndex((index) => Math.min(Math.max(files.length - 1, 0), index + 1))
        else setReviewIndex((index) => Math.min(Math.max(drafts.length - 1, 0), index + 1))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step, drafts.length, files.length])

  function isImageFile(file: File) {
    return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)
  }

  function applyFiles(next: File[], mode: 'append' | 'replace' = 'append') {
    const images = next.filter(isImageFile)
    if (mode === 'append' && images.length === 0) return
    setFiles((prev) => (mode === 'replace' ? images : [...prev, ...images]))
    setCrops((prev) => (mode === 'replace' ? images.map(() => undefined) : [...prev, ...images.map(() => undefined)]))
    setError('')
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, fileIndex) => fileIndex !== index))
    setCrops((prev) => prev.filter((_, fileIndex) => fileIndex !== index))
  }

  function moveFile(from: number, to: number) {
    if (from === to || from < 0 || to < 0) return
    setFiles((prev) => {
      if (to >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(from, 1)
      next.splice(to, 0, item)
      return next
    })
    setCrops((prev) => {
      if (to >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(from, 1)
      next.splice(to, 0, item)
      return next
    })
  }

  async function startCropScan() {
    setBusy(true)
    setError('')
    setScanMode('crop')
    setProgress('正在自动框选题目区域…')
    try {
      const detected = await locateQuestionCrops(files, (info) => {
        setProgress(`正在自动框选第 ${info.imageIndex + 1}/${info.imageCount} 张`)
      })
      setCrops(detected)
      setSkipped(files.map(() => false))
      setCropIndex(0)
      setStep('crop')
    } catch (err) {
      setError(err instanceof Error ? err.message : '自动框选失败，请重试。')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  async function runOcr(nextCrops: Array<CropRect | undefined>, skipFlags = skipped) {
    const activeFiles = files.filter((_, index) => !skipFlags[index])
    const activeCrops = nextCrops.filter((_, index) => !skipFlags[index])
    if (!activeFiles.length) {
      setError('没有需要识别的图片。跳过的图片不会生成题目。')
      setStep('upload')
      return
    }
    setBusy(true)
    setError('')
    setStep('upload')
    try {
      const recognizedActive = await recognizeImages(activeFiles, activeCrops, (info) => {
        const pct = Math.round((info.progress || 0) * 100)
        setProgress(`正在本地处理第 ${info.imageIndex + 1}/${info.imageCount} 张（${info.status} ${pct}%）`)
      })
      let activeCursor = 0
      const recognized = files.map((file, index) => {
        if (skipFlags[index]) {
          return {
            fileName: file.name,
            originalUrl: URL.createObjectURL(file),
            previewUrl: '',
            width: 0,
            height: 0,
            lines: [],
            rawText: '',
            confidence: 0,
            error: '已跳过',
          }
        }
        const page = recognizedActive[activeCursor]
        activeCursor += 1
        return page
      })
      const parsed: DraftQuestion[] = []
      for (let index = 0; index < recognized.length; index += 1) {
        const page = recognized[index]
        if (!page || page.error) continue
        const pageItems = parseOcrPage(page, index)
        const regions = locateQuestionRegions(page)
        let items = pageItems
        if (regions.length >= 2) {
          setProgress(`正在按题目区域识别第 ${index + 1}/${recognized.length} 张`)
          const slices = await splitAndRecognizeQuestions(page, (info) => {
            const pct = Math.round((info.progress || 0) * 100)
            setProgress(`正在按题目区域识别第 ${info.imageIndex + 1}/${info.imageCount} 张（${pct}%）`)
          }, index, recognized.length)
          if (slices.length === regions.length) {
            items = []
            for (let cursor = 0; cursor < slices.length; cursor += 1) {
              const cropItems = parseOcrPage(slices[cursor].page, index)
              const cropDraft = cropItems.length <= 1
                ? cropItems[0]
                : {
                    ...cropItems[0],
                    stem: cropItems.map((item) => item.stem).filter(Boolean).join(''),
                    options: ['A', 'B', 'C', 'D'].map((key) => {
                      const hit = cropItems.flatMap((item) => item.options).find((option) => option.key === key && option.text)
                      return hit ?? { key, text: '' }
                    }),
                  }
              const pageDraft = pageItems[cursor]
              const cropFilled = cropDraft?.options.filter((option) => option.text).length ?? 0
              const pageFilled = pageDraft?.options.filter((option) => option.text).length ?? 0
              const cropGarbled = cropDraft?.options.filter((option) => /(?:^|\s)[A-D]\s*[.、．]/.test(option.text) || /[A-Za-z]{2,}\d/.test(option.text)).length ?? 0
              const pageGarbled = pageDraft?.options.filter((option) => /(?:^|\s)[A-D]\s*[.、．]/.test(option.text) || /[A-Za-z]{2,}\d/.test(option.text)).length ?? 0
              const chosen =
                cropDraft && (cropFilled > pageFilled || (cropFilled === pageFilled && cropFilled >= 3 && cropGarbled <= pageGarbled))
                  ? cropDraft
                  : pageDraft && pageFilled >= cropFilled
                    ? pageDraft
                    : cropDraft || pageDraft
              if (!chosen) continue
              const mathMarks = /[/√{}∩≤≥∈⊥|^_∑∠ŷ]/
              const cropKeepsMath = Boolean(
                cropDraft &&
                  cropFilled >= 3 &&
                  (mathMarks.test(cropDraft.stem) || /[\u4e00-\u9fff]{6,}/.test(cropDraft.stem)),
              )
              if (
                pageDraft &&
                cropDraft &&
                chosen === cropDraft &&
                !cropKeepsMath &&
                pageDraft.stem.length > cropDraft.stem.length + 8 &&
                /[\u4e00-\u9fff]{4,}/.test(pageDraft.stem)
              ) {
                chosen.stem = pageDraft.stem
              }
              chosen.sourceRegion = slices[cursor].region
              chosen.sourceImageIndex = index
              if (cropDraft && chosen === cropDraft) chosen.rawText = slices[cursor].page.rawText
              items.push(chosen)
            }
          }
        }
        if (!items.length) {
          const draft = emptyDraft()
          draft.sourceImageIndex = index
          draft.needsReview = true
          draft.uncertainFields = ['stem', 'manual']
          draft.rawText = page.rawText
          parsed.push(draft)
          continue
        }
        for (const item of items) {
          if (item.type === 'choice' && item.stem) {
            item.stem = await restorePrintedBlanks(item.stem, page.previewUrl, item.sourceRegion, page.width, page.height, page.words ?? [])
          }
          parsed.push(page.confidence < 0.6 ? markLowConfidence(item) : item)
        }
      }
      setPages(recognized)
      setDrafts(parsed)
      setReviewIndex(0)
      setStep(parsed.length ? 'confirm' : 'upload')
      const failed = recognized.filter((page) => page.error).length
      if (!parsed.length && failed === recognized.length) {
        setError('所选图片都未能识别。失败图片已单独标记，请对照原图手动补题。')
      } else if (!parsed.length) {
        setError('没有识别出可用题目。系统不会编造题目或答案，请对照原图手动添加。')
      } else if (failed) {
        setError(`有 ${failed} 张图片识别失败，已单独标记，其余结果仍可核对保存。`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '本地识别失败，请重试或改为手动录入。')
      setStep('upload')
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  function startManualSetup() {
    setPages([])
    setError('')
    setManualCount(Math.max(1, drafts.length || 1))
    setStep('manual-setup')
  }

  function generateManualForms() {
    const count = Math.max(1, Math.min(50, Math.round(manualCount) || 1))
    setManualCount(count)
    setDrafts((prev) => {
      if (prev.length === count && !pages.length) return prev
      const next = prev.slice(0, count)
      while (next.length < count) next.push(emptyDraft(defaultType))
      return next
    })
    setPages([])
    setStep('manual-edit')
  }

  function moveDraft(index: number, direction: -1 | 1) {
    const target = index + direction
    if (target < 0 || target >= drafts.length) return
    setDrafts((prev) => {
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      return next
    })
  }

  async function confirmDrafts(force = false) {
    const usable = drafts.filter((item) => item.stem.trim())
    if (!usable.length) {
      setError('至少需要一道有题干的题目。')
      return
    }
    if (uncertainCount > 0 && !force) {
      setConfirmUncertain(true)
      return
    }
    setBusy(true)
    try {
      await onConfirm(usable)
      clearIntakeMemory()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
      setConfirmUncertain(false)
    }
  }

  function goBack() {
    if (step === 'choose') {
      onCancel()
      return
    }
    if (step === 'upload' || step === 'manual-setup') {
      setStep('choose')
      return
    }
    if (step === 'crop') {
      setStep('upload')
      return
    }
    if (step === 'confirm') {
      setStep(scanMode === 'crop' ? 'crop' : 'upload')
      return
    }
    if (step === 'import') {
      setStep(pages.length ? 'confirm' : 'manual-edit')
      return
    }
    if (step === 'manual-edit') {
      setStep('manual-setup')
    }
  }

  return (
    <section className={step === 'confirm' || step === 'manual-edit' || step === 'import' ? 'wide-block' : ''}>
      <header className="topbar">
        <button type="button" className="btn ghost" onClick={goBack}>
          返回
        </button>
        <h2>{title}</h2>
        <button type="button" className="btn ghost" onClick={onCancel}>
          取消
        </button>
      </header>

      {step === 'choose' && (
        <section className="panel">
          <p>请选择添加方式。每次新增题目都可以上传图片本地识别，或手动录入。</p>
          {drafts.length > 0 && <p className="muted">已暂时保存 {drafts.length} 道未导入题目，可继续编辑。</p>}
          <div className="home-actions compact">
            <button type="button" className="home-card primary" onClick={() => setStep(drafts.length && pages.length ? 'confirm' : 'upload')}>
              <strong>上传图片识别</strong>
              <small>可一次选择或拖入多张图片。框图扫描会先自动框选并确认，再识别；全图扫描会先定位题目区域</small>
            </button>
            <button type="button" className="home-card" onClick={startManualSetup}>
              <strong>手动录入</strong>
              <small>先设定题目数量，再在同一页逐题填写并一次性导入</small>
            </button>
          </div>
        </section>
      )}

      {step === 'upload' && (
        <section className="panel">
          <div
            className={`drop-zone ${dragOver ? 'over' : ''}`}
            onDragOver={(event) => {
              event.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault()
              setDragOver(false)
              applyFiles(Array.from(event.dataTransfer.files ?? []), 'append')
            }}
          >
            <p>将题目图片拖到这里，或选择多张图片。本地识别，不联网。</p>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => {
                applyFiles(Array.from(event.target.files ?? []), replacePickRef.current ? 'replace' : 'append')
                replacePickRef.current = false
                event.target.value = ''
              }}
            />
          </div>
          {files.length > 0 && (
            <>
              <p className="muted">已选择 {files.length} 张图片</p>
              <ul className="file-pick-list">
                {files.map((file, index) => (
                  <li
                    key={`${file.name}-${file.size}-${file.lastModified}-${index}`}
                    draggable
                    onDragStart={() => setDragFileIndex(index)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault()
                      if (dragFileIndex !== null) moveFile(dragFileIndex, index)
                      setDragFileIndex(null)
                    }}
                  >
                    <span>
                      {index + 1}. {file.name}
                    </span>
                    <button type="button" className="btn tiny ghost" onClick={() => removeFile(index)}>
                      移除
                    </button>
                  </li>
                ))}
              </ul>
              <p className="hint">可拖动文件名调整识别顺序。再次选择或拖入图片会追加到当前列表。</p>
            </>
          )}
          <p className="hint">请选择扫描方式。识别按图片顺序进行，系统不会编造题目或答案。</p>
          {progress && <p className="muted">{progress}</p>}
          {error && <p className="error">{error}</p>}
          <div className="choice-row">
            <button
              type="button"
              className="btn primary"
              disabled={busy || !files.length}
              onClick={() => {
                setScanMode('full')
                const next = files.map(() => undefined)
                setCrops(next)
                void runOcr(next)
              }}
            >
              全图一键扫描
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || !files.length}
              onClick={() => {
                void startCropScan()
              }}
            >
              框图逐张扫描
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => fileInputRef.current?.click()}>
              继续选择
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                replacePickRef.current = true
                fileInputRef.current?.click()
              }}
            >
              重新选择
            </button>
          </div>
        </section>
      )}

      {step === 'crop' && files[cropIndex] && (
        <>
          {progress && <p className="muted">{progress}</p>}
          {error && <p className="error">{error}</p>}
          <ImageCrop
            file={files[cropIndex]}
            index={cropIndex}
            total={files.length}
            crop={crops[cropIndex]}
            skipped={skipped[cropIndex]}
            onBack={() => setStep('upload')}
            onChange={(crop) => {
              setCrops((prev) => {
                const next = [...prev]
                next[cropIndex] = crop
                return next
              })
              setSkipped((prev) => {
                const next = [...prev]
                next[cropIndex] = false
                return next
              })
            }}
            onPrev={() => setCropIndex((index) => Math.max(0, index - 1))}
            onNext={() => {
              if (cropIndex + 1 < files.length) setCropIndex(cropIndex + 1)
              else void runOcr(crops, skipped)
            }}
            onSkip={() => {
              const nextSkip = [...skipped]
              nextSkip[cropIndex] = true
              setSkipped(nextSkip)
              if (cropIndex + 1 < files.length) setCropIndex(cropIndex + 1)
              else void runOcr(crops, nextSkip)
            }}
          />
        </>
      )}

      {step === 'confirm' && (
        <>
          <div className="panel compact-panel">
            <p className="hint">请逐题核对识别结果。可用上一题 / 下一题或左右方向键翻页，确认后一次性导入。</p>
            <p className="muted">
              第 {Math.min(reviewIndex + 1, Math.max(drafts.length, 1))} 题 / 共 {drafts.length} 题
              {uncertainCount > 0 ? ` · ${uncertainCount} 道待人工确认` : ''}
            </p>
            {error && <p className="error">{error}</p>}
          </div>

          {currentDraft ? (
            <div className="confirm-review">
              <aside className="ocr-original">
                {currentPage ? (
                  <>
                    <p className="muted">
                      图 {currentDraft.sourceImageIndex + 1}
                      {currentDraft.sourceRegion ? ' · 本题区域' : crops[currentDraft.sourceImageIndex] ? ' · 框选区域' : ' · 原图'}
                      {currentPage.error ? ' · 识别失败' : ''}
                    </p>
                    <QuestionRegionImage
                      page={currentPage}
                      region={currentDraft.sourceRegion}
                      alt={`题目区域 ${reviewIndex + 1}`}
                    />
                    {currentPage.error && <p className="error">这张图片识别失败，已单独标记，不影响其他题目。</p>}
                  </>
                ) : (
                  <p className="muted">本题暂无原图，请直接核对识别内容。</p>
                )}
              </aside>
              <div>
                <p className="muted">
                  识别题型：{typeLabel(currentDraft)}
                  {currentDraft.needsReview || currentDraft.uncertainFields.length ? ' · 待人工确认' : ''}
                </p>
                <QuestionEditor
                  indexLabel={`第 ${reviewIndex + 1} 题`}
                  value={currentDraft}
                  onChange={(next) => setDrafts((prev) => prev.map((item) => (item.id === next.id ? next : item)))}
                  onRemove={() => setPendingRemove(currentDraft.id)}
                />
              </div>
            </div>
          ) : (
            <section className="empty">
              <p>待确认列表为空。可返回重新识别，或取消本次添加。</p>
            </section>
          )}

          <footer className="quiz-nav intake-nav">
            <button type="button" className="btn" disabled={reviewIndex === 0} onClick={() => setReviewIndex((index) => index - 1)}>
              上一题
            </button>
            <button
              type="button"
              className="btn"
              disabled={reviewIndex >= drafts.length - 1}
              onClick={() => setReviewIndex((index) => index + 1)}
            >
              下一题
            </button>
          </footer>
          <div className="choice-row sticky-actions">
            <button type="button" className="btn" onClick={() => setStep('upload')}>
              返回上传
            </button>
            <button type="button" className="btn primary" disabled={!drafts.length} onClick={() => setStep('import')}>
              完成核对
            </button>
          </div>
        </>
      )}

      {step === 'manual-setup' && (
        <section className="panel">
          <p className="hint">请逐题填写题目信息，确认后导入。</p>
          <label className="field">
            <span>默认题型</span>
            <select value={defaultType} onChange={(event) => setDefaultType(event.target.value as QuestionType)}>
              {QUESTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {TYPE_LABEL[type]}
                </option>
              ))}
            </select>
          </label>
          <div className="count-control">
            <span>题目数量</span>
            <button type="button" className="btn" onClick={() => setManualCount((count) => Math.max(1, count - 1))}>
              -
            </button>
            <input
              type="number"
              min={1}
              max={50}
              value={manualCount}
              onChange={(event) => setManualCount(Math.max(1, Math.min(50, Number(event.target.value) || 1)))}
            />
            <button type="button" className="btn" onClick={() => setManualCount((count) => Math.min(50, count + 1))}>
              +
            </button>
          </div>
          <div className="choice-row">
            <button type="button" className="btn primary" onClick={generateManualForms}>
              生成录入表单
            </button>
          </div>
        </section>
      )}

      {step === 'manual-edit' && (
        <>
          <div className="panel compact-panel">
            <p className="hint">请逐题填写题目信息，确认后导入。</p>
            {error && <p className="error">{error}</p>}
          </div>
          <div className="manual-scroll">
            {drafts.map((draft, index) => (
              <div key={draft.id} className="manual-item">
                <div className="choice-row">
                  <button type="button" className="btn tiny" disabled={index === 0} onClick={() => moveDraft(index, -1)}>
                    上移
                  </button>
                  <button
                    type="button"
                    className="btn tiny"
                    disabled={index === drafts.length - 1}
                    onClick={() => moveDraft(index, 1)}
                  >
                    下移
                  </button>
                </div>
                <QuestionEditor
                  indexLabel={`第 ${index + 1} 题`}
                  value={draft}
                  onChange={(next) => setDrafts((prev) => prev.map((item) => (item.id === next.id ? next : item)))}
                  onRemove={() => setPendingRemove(draft.id)}
                />
              </div>
            ))}
          </div>
          <div className="choice-row sticky-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                setDrafts((prev) => {
                  const next = [...prev, emptyDraft(defaultType)]
                  setManualCount(next.length)
                  return next
                })
              }
            >
              再加一道
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => setStep('import')}>
              完成填写
            </button>
          </div>
        </>
      )}

      {step === 'import' && (
        <section className="panel">
          <p>将导入 {importCount} 道题。</p>
          {uncertainCount > 0 && <p className="warn-text">有 {uncertainCount} 道题待确认，导入前请检查。</p>}
          {error && <p className="error">{error}</p>}
          <div className="choice-row">
            <button type="button" className="btn" onClick={() => setStep(pages.length ? 'confirm' : 'manual-edit')}>
              返回继续核对
            </button>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void confirmDrafts()}>
              {confirmLabel === '确认导入' ? confirmLabel : '确认导入'}
            </button>
          </div>
        </section>
      )}

      {pendingRemove && (
        <ConfirmDialog
          title="删除题目"
          message="确定删除这道尚未保存的题目吗？"
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => {
            setDrafts((prev) => {
              const next = prev.filter((item) => item.id !== pendingRemove)
              setReviewIndex((index) => Math.max(0, Math.min(index, next.length - 1)))
              setManualCount(Math.max(1, next.length || 1))
              return next
            })
            setPendingRemove(null)
          }}
        />
      )}

      {confirmUncertain && (
        <ConfirmDialog
          title="仍有待核对内容"
          message="部分题目仍标记为待确认。系统不会替你补全答案。确认这些内容已经人工检查并导入吗？"
          confirmLabel="已核对，导入"
          onCancel={() => setConfirmUncertain(false)}
          onConfirm={() => void confirmDrafts(true)}
        />
      )}
    </section>
  )
}
