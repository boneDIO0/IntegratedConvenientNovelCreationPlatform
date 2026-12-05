'use client'

import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  GitMerge,
  PencilLine,
  X,
} from 'lucide-react'
import {
  buildMergedDocument,
  buildThreeWayMergeHunks,
  extractBlocksPlainText,
  extractNodePlainText,
  getDefaultResolutions,
  getInitialCustomText,
  getMergeSummary,
  hasSharedBaseForInlineMerge,
  resolveHunkBlocks,
  smartMergeThreeWayText,
  type ChapterSnapshot,
  type ChangeSubType,
  type HunkResolution,
  type MergeHunk,
  type TiptapDoc,
  type TiptapNode,
} from '@/lib/chapter-merge'

interface ChapterConflictModalProps {
  isOpen: boolean
  baseSnapshot: ChapterSnapshot
  localSnapshot: ChapterSnapshot
  remoteSnapshot: ChapterSnapshot & {
    updatedAt: string | null
    authorName: string
  }
  isSubmitting: boolean
  isBackingUp: boolean
  backupSuccessMessage?: string | null
  errorMessage?: string | null
  onClose: () => void
  onBackupSnapshotOnly: () => Promise<void>
  onConfirmMerge: (mergedTitle: string, mergedContent: TiptapDoc) => Promise<void>
}

type TitleResolution = 'local' | 'remote' | 'custom' | null

function formatTime(iso: string | null | undefined): string {
  if (!iso) return '剛剛'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '剛剛'
  return d.toLocaleString('zh-TW', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function getSubTypeLabel(subType: ChangeSubType | undefined): string {
  switch (subType) {
    case 'added':
      return '新增段落'
    case 'deleted':
      return '刪除段落'
    default:
      return '修改段落'
  }
}

function hasActiveTextSelection(): boolean {
  if (typeof window === 'undefined') return false
  return Boolean(window.getSelection()?.toString())
}

function getResolutionLabel(choice: HunkResolution, isInlineSharedBase = false): string {
  switch (choice) {
    case 'local':
      return '保留我的版本'
    case 'remote':
      return '採用遠端版本'
    case 'both_local_first':
      return isInlineSharedBase ? '智慧合併雙方修改（我前遠後）' : '兩段保留（我前遠後）'
    case 'both_remote_first':
      return isInlineSharedBase ? '智慧合併雙方修改（遠前我後）' : '兩段保留（遠前我後）'
    case 'custom':
      return '手動融合改寫'
    default:
      return '尚未選擇'
  }
}

function renderBlockList(blocks: TiptapNode[], emptyLabel: string, tone: 'neutral' | 'local' | 'remote' | 'deleted' = 'neutral') {
  if (blocks.length === 0) {
    return (
      <p className="text-xs italic text-slate-400 py-1 select-none">
        {emptyLabel}
      </p>
    )
  }

  const lineClass =
    tone === 'deleted'
      ? 'text-slate-500 line-through decoration-rose-400/70'
      : tone === 'remote'
      ? 'text-emerald-950'
      : tone === 'local'
      ? 'text-blue-950'
      : 'text-slate-700'

  return (
    <div className="space-y-2">
      {blocks.map((block, index) => {
        const text = extractNodePlainText(block)
        return (
          <p
            key={index}
            className={`text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ${lineClass}`}
          >
            {text === '' ? <span className="text-slate-300 italic">（空白段落）</span> : text}
          </p>
        )
      })}
    </div>
  )
}

export function ChapterConflictModal({
  isOpen,
  baseSnapshot,
  localSnapshot,
  remoteSnapshot,
  isSubmitting,
  isBackingUp,
  backupSuccessMessage,
  errorMessage,
  onClose,
  onBackupSnapshotOnly,
  onConfirmMerge,
}: ChapterConflictModalProps) {
  const hunks = useMemo(
    () => buildThreeWayMergeHunks(baseSnapshot.content, localSnapshot.content, remoteSnapshot.content),
    [baseSnapshot.content, localSnapshot.content, remoteSnapshot.content]
  )

  const [resolutions, setResolutions] = useState<Record<string, HunkResolution>>(() =>
    getDefaultResolutions(hunks)
  )
  const [customTexts, setCustomTexts] = useState<Record<string, string>>({})
  const [expandedContextIds, setExpandedContextIds] = useState<Record<string, boolean>>({})
  const [expandedBaseIds, setExpandedBaseIds] = useState<Record<string, boolean>>({})
  const [activeTab, setActiveTab] = useState<'diff' | 'preview'>('diff')

  const hasTitleDiff = localSnapshot.title !== remoteSnapshot.title
  const isTrueTitleConflict =
    hasTitleDiff &&
    localSnapshot.title !== baseSnapshot.title &&
    remoteSnapshot.title !== baseSnapshot.title

  const [titleResolution, setTitleResolution] = useState<TitleResolution>(() => {
    if (!hasTitleDiff) return 'local'
    if (isTrueTitleConflict) return null
    return remoteSnapshot.title !== baseSnapshot.title ? 'remote' : 'local'
  })
  const [customTitle, setCustomTitle] = useState<string>(localSnapshot.title)

  const summary = useMemo(() => getMergeSummary(hunks, resolutions), [hunks, resolutions])

  const conflictIndexById = useMemo(() => {
    const map: Record<string, number> = {}
    let order = 0
    for (const hunk of hunks) {
      if (hunk.kind === 'conflict') {
        order += 1
        map[hunk.id] = order
      }
    }
    return map
  }, [hunks])

  const unresolvedTitleCount = hasTitleDiff && titleResolution === null ? 1 : 0
  const totalUnresolved = summary.unresolvedConflictCount + unresolvedTitleCount

  const resolvedTitle = useMemo(() => {
    if (!hasTitleDiff) return localSnapshot.title
    if (titleResolution === 'remote') return remoteSnapshot.title
    if (titleResolution === 'custom') return customTitle.trim() || localSnapshot.title
    return localSnapshot.title
  }, [hasTitleDiff, titleResolution, localSnapshot.title, remoteSnapshot.title, customTitle])

  const mergedDoc = useMemo(
    () => buildMergedDocument(hunks, resolutions, customTexts),
    [hunks, resolutions, customTexts]
  )

  const mergedCharCount = useMemo(() => {
    return mergedDoc.content.reduce((acc, node) => acc + extractNodePlainText(node).length, 0)
  }, [mergedDoc])

  const hasAnyContentDiff =
    summary.conflictCount > 0 || summary.remoteChangeCount > 0 || summary.localChangeCount > 0

  if (!isOpen) return null

  const selectHunkResolution = (hunk: MergeHunk, choice: HunkResolution) => {
    setResolutions((prev) => ({ ...prev, [hunk.id]: choice }))
    if (choice === 'custom' && customTexts[hunk.id] === undefined) {
      setCustomTexts((prev) => ({
        ...prev,
        [hunk.id]: getInitialCustomText(hunk),
      }))
    }
  }

  const applyBatchConflictChoice = (choice: 'local' | 'remote' | 'both_local_first') => {
    setResolutions((prev) => {
      const next = { ...prev }
      for (const hunk of hunks) {
        if (hunk.kind === 'conflict') {
          next[hunk.id] = choice
        }
      }
      return next
    })
  }

  const jumpToNextUnresolved = () => {
    setActiveTab('diff')
    if (unresolvedTitleCount > 0) {
      document.getElementById('conflict-title-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    const nextHunk = hunks.find((h) => h.kind === 'conflict' && !resolutions[h.id])
    if (nextHunk) {
      document.getElementById(`conflict-hunk-${nextHunk.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  const handleConfirm = async () => {
    if (totalUnresolved > 0 || isSubmitting || isBackingUp) return
    await onConfirmMerge(resolvedTitle, mergedDoc)
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
    >
      <div className="flex flex-col w-full max-w-5xl max-h-[94dvh] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* 頂部標題與統計摘要 */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/90 shrink-0">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="size-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 border border-amber-200">
                <GitMerge className="size-5" />
              </div>
              <div className="min-w-0">
                <h2 id="conflict-modal-title" className="text-base sm:text-lg font-bold text-slate-900">
                  版本衝突與段落合併管理
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                  <span className="font-semibold text-slate-800">{remoteSnapshot.authorName}</span> 於{' '}
                  <span className="font-mono text-xs">{formatTime(remoteSnapshot.updatedAt)}</span> 儲存了較新版本。
                  下方已按故事順序標示所有段落差異，請逐一檢視後完成合併。
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting || isBackingUp}
              aria-label="關閉衝突管理視窗"
              className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            >
              <X className="size-5" />
            </button>
          </div>

          {/* 統計標籤 + 檢視模式切換 */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-bold border ${
                  totalUnresolved > 0
                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {totalUnresolved > 0 ? (
                  <>
                    <AlertTriangle className="size-3.5" />
                    重疊衝突 {summary.conflictCount + (isTrueTitleConflict ? 1 : 0)} 處（尚餘 {totalUnresolved} 處待選）
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="size-3.5" />
                    衝突已全部確認
                  </>
                )}
              </span>

              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                遠端變動 {summary.remoteChangeCount}
              </span>

              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold bg-blue-50 text-blue-800 border border-blue-200">
                我的變動 {summary.localChangeCount}
              </span>
            </div>

            <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveTab('diff')}
                className={`px-3 py-1.5 rounded-md transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'diff'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <GitMerge className="size-3.5" />
                差異與衝突審查
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('preview')}
                className={`px-3 py-1.5 rounded-md transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'preview'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Eye className="size-3.5" />
                合併後全文預覽
              </button>
            </div>
          </div>

          {/* 快捷批次操作列 */}
          {activeTab === 'diff' && (summary.conflictCount > 0 || totalUnresolved > 0) && (
            <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 font-medium mr-1">重疊衝突批次選擇：</span>
                <button
                  type="button"
                  onClick={() => applyBatchConflictChoice('local')}
                  className="px-2.5 py-1 rounded-md bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-semibold transition-colors cursor-pointer"
                >
                  衝突皆保留我的
                </button>
                <button
                  type="button"
                  onClick={() => applyBatchConflictChoice('remote')}
                  className="px-2.5 py-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-semibold transition-colors cursor-pointer"
                >
                  衝突皆採用遠端
                </button>
                <button
                  type="button"
                  onClick={() => applyBatchConflictChoice('both_local_first')}
                  className="px-2.5 py-1 rounded-md bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 font-semibold transition-colors cursor-pointer"
                >
                  衝突皆合併雙方
                </button>
              </div>

              {totalUnresolved > 0 && (
                <button
                  type="button"
                  onClick={jumpToNextUnresolved}
                  className="px-2.5 py-1 rounded-md bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold transition-colors cursor-pointer"
                >
                  前往下一個待選衝突 →
                </button>
              )}
            </div>
          )}
        </div>

        {/* 主內容區域 */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-4 bg-slate-50/40">
          {activeTab === 'diff' ? (
            <>
              {/* 標題差異卡片 */}
              {hasTitleDiff && (
                <div
                  id="conflict-title-card"
                  className={`rounded-xl border p-4 bg-white shadow-xs ${
                    titleResolution === null
                      ? 'border-rose-300 ring-2 ring-rose-100'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold px-2 py-0.5 rounded-md ${
                          isTrueTitleConflict
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        章節標題差異
                      </span>
                      {titleResolution === null ? (
                        <span className="text-xs font-bold text-rose-600">請選擇最終標題</span>
                      ) : (
                        <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                          <Check className="size-3.5" /> 已選擇：{resolvedTitle}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                    <div
                      role="button"
                      tabIndex={0}
                      aria-pressed={titleResolution === 'local'}
                      onClick={() => {
                        if (hasActiveTextSelection()) return
                        setTitleResolution('local')
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setTitleResolution('local')
                        }
                      }}
                      className={`group rounded-lg border p-3 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-400 ${
                        titleResolution === 'local'
                          ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-200 shadow-xs'
                          : 'border-slate-200 bg-slate-50/60 hover:border-blue-300 hover:bg-blue-50/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[11px] font-bold text-blue-700">我的標題</span>
                        <span
                          className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                            titleResolution === 'local'
                              ? 'text-blue-700'
                              : 'text-slate-400 group-hover:text-blue-600'
                          }`}
                        >
                          {titleResolution === 'local' ? (
                            <>
                              <Check className="size-3" /> 已選取
                            </>
                          ) : (
                            '點擊選取'
                          )}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 break-words">
                        {localSnapshot.title || '（無標題）'}
                      </div>
                    </div>

                    <div
                      role="button"
                      tabIndex={0}
                      aria-pressed={titleResolution === 'remote'}
                      onClick={() => {
                        if (hasActiveTextSelection()) return
                        setTitleResolution('remote')
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          setTitleResolution('remote')
                        }
                      }}
                      className={`group rounded-lg border p-3 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                        titleResolution === 'remote'
                          ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-200 shadow-xs'
                          : 'border-slate-200 bg-slate-50/60 hover:border-emerald-300 hover:bg-emerald-50/30'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[11px] font-bold text-emerald-700">
                          遠端標題（{remoteSnapshot.authorName}）
                        </span>
                        <span
                          className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                            titleResolution === 'remote'
                              ? 'text-emerald-700'
                              : 'text-slate-400 group-hover:text-emerald-600'
                          }`}
                        >
                          {titleResolution === 'remote' ? (
                            <>
                              <Check className="size-3" /> 已選取
                            </>
                          ) : (
                            '點擊選取'
                          )}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900 break-words">
                        {remoteSnapshot.title || '（無標題）'}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTitleResolution('local')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        titleResolution === 'local'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      保留我的標題
                    </button>
                    <button
                      type="button"
                      onClick={() => setTitleResolution('remote')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                        titleResolution === 'remote'
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                      }`}
                    >
                      採用遠端標題
                    </button>
                    <button
                      type="button"
                      onClick={() => setTitleResolution('custom')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1 ${
                        titleResolution === 'custom'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                      }`}
                    >
                      <PencilLine className="size-3.5" />
                      自訂標題
                    </button>
                  </div>

                  {titleResolution === 'custom' && (
                    <input
                      type="text"
                      value={customTitle}
                      onChange={(e) => setCustomTitle(e.target.value)}
                      placeholder="輸入合併後的章節標題..."
                      className="mt-3 w-full rounded-lg border border-indigo-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    />
                  )}
                </div>
              )}

              {/* 無文字差異提示 */}
              {!hasAnyContentDiff && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-900 flex items-center gap-2.5">
                  <CheckCircle2 className="size-5 text-emerald-600 shrink-0" />
                  <span>
                    內文段落與遠端最新版本完全一致{hasTitleDiff ? '（僅章節標題不同）' : ''}，確認後可直接儲存同步最新修訂版號。
                  </span>
                </div>
              )}

              {/* 故事順序段落 Diff 串流 */}
              {hunks.map((hunk) => {
                // 1. 未變更上下文段落（過長時仿 GitHub 折疊中間段落）
                if (hunk.kind === 'unchanged') {
                  const blocks = hunk.localBlocks
                  const isExpanded = Boolean(expandedContextIds[hunk.id])
                  const shouldFold = blocks.length > 4 && !isExpanded
                  const headBlocks = shouldFold ? blocks.slice(0, 2) : blocks
                  const tailBlocks = shouldFold ? blocks.slice(blocks.length - 2) : []
                  const hiddenCount = shouldFold ? blocks.length - 4 : 0

                  return (
                    <div
                      key={hunk.id}
                      className="rounded-xl border border-slate-200/80 bg-white/75 px-4 py-3 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
                        <span>未變更前後文（{blocks.length} 段）</span>
                        {blocks.length > 4 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedContextIds((prev) => ({
                                ...prev,
                                [hunk.id]: !prev[hunk.id],
                              }))
                            }
                            className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp className="size-3.5" /> 折疊中間段落
                              </>
                            ) : (
                              <>
                                <ChevronDown className="size-3.5" /> 展開全部
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {renderBlockList(headBlocks, '', 'neutral')}

                      {shouldFold && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedContextIds((prev) => ({ ...prev, [hunk.id]: true }))
                          }
                          className="w-full py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-xs font-semibold text-slate-600 transition-colors cursor-pointer"
                        >
                          ⋯ 展開中間 {hiddenCount} 段未變更段落 ⋯
                        </button>
                      )}

                      {tailBlocks.length > 0 && renderBlockList(tailBlocks, '', 'neutral')}
                    </div>
                  )
                }

                // 2. 遠端單邊變動（新增／修改／刪除）— 絕不靜默合併，明確呈現並支援微調或忽略
                if (hunk.kind === 'remote_change') {
                  const choice = resolutions[hunk.id] ?? 'remote'
                  const subLabel = getSubTypeLabel(hunk.subType)

                  return (
                    <div
                      key={hunk.id}
                      className="rounded-xl border border-emerald-300 bg-white shadow-xs overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-emerald-50/90 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-emerald-600 text-white">
                            遠端{subLabel}
                          </span>
                          <span className="text-xs text-emerald-900 font-medium">
                            來自 {remoteSnapshot.authorName}（可能影響上下文連貫，請確認是否納入）
                          </span>
                        </div>
                        <span className="text-xs font-bold text-emerald-800">
                          目前決定：{choice === 'remote' ? '納入遠端變動' : choice === 'local' ? '保留原狀（略過對方）' : '手動調整'}
                        </span>
                      </div>

                      <div className="p-4 space-y-3">
                        {hunk.subType === 'modified' && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div
                              role="button"
                              tabIndex={0}
                              aria-pressed={choice === 'local'}
                              onClick={() => {
                                if (hasActiveTextSelection()) return
                                selectHunkResolution(hunk, 'local')
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  selectHunkResolution(hunk, 'local')
                                }
                              }}
                              className={`group rounded-lg border p-3 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-400 ${
                                choice === 'local'
                                  ? 'border-slate-700 bg-slate-100/80 ring-2 ring-slate-300 shadow-xs'
                                  : 'border-slate-200 bg-slate-50/80 hover:border-slate-400 hover:bg-slate-100/60'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[11px] font-bold text-slate-600">
                                  修改前原文（你目前畫面）
                                </span>
                                <span
                                  className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                    choice === 'local'
                                      ? 'text-slate-800'
                                      : 'text-slate-400 group-hover:text-slate-700'
                                  }`}
                                >
                                  {choice === 'local' ? (
                                    <>
                                      <Check className="size-3" /> 已選取
                                    </>
                                  ) : (
                                    '點擊選取'
                                  )}
                                </span>
                              </div>
                              {renderBlockList(hunk.baseBlocks, '（原無內容）', 'neutral')}
                            </div>
                            <div
                              role="button"
                              tabIndex={0}
                              aria-pressed={choice === 'remote'}
                              onClick={() => {
                                if (hasActiveTextSelection()) return
                                selectHunkResolution(hunk, 'remote')
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  selectHunkResolution(hunk, 'remote')
                                }
                              }}
                              className={`group rounded-lg border p-3 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                                choice === 'remote'
                                  ? 'border-emerald-500 bg-emerald-50/80 ring-2 ring-emerald-200 shadow-xs'
                                  : 'border-emerald-200/80 bg-emerald-50/40 hover:border-emerald-400 hover:bg-emerald-50/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[11px] font-bold text-emerald-700">
                                  {remoteSnapshot.authorName} 修改後
                                </span>
                                <span
                                  className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                    choice === 'remote'
                                      ? 'text-emerald-700'
                                      : 'text-emerald-500/70 group-hover:text-emerald-700'
                                  }`}
                                >
                                  {choice === 'remote' ? (
                                    <>
                                      <Check className="size-3" /> 已選取
                                    </>
                                  ) : (
                                    '點擊選取'
                                  )}
                                </span>
                              </div>
                              {renderBlockList(hunk.remoteBlocks, '（空內容）', 'remote')}
                            </div>
                          </div>
                        )}

                        {hunk.subType === 'added' && (
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                            <div className="text-[11px] font-bold text-emerald-700 mb-1.5">
                              + {remoteSnapshot.authorName} 在此處新增了 {hunk.remoteBlocks.length} 段文字
                            </div>
                            {renderBlockList(hunk.remoteBlocks, '（空段落）', 'remote')}
                          </div>
                        )}

                        {hunk.subType === 'deleted' && (
                          <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                            <div className="text-[11px] font-bold text-rose-700 mb-1.5">
                              - {remoteSnapshot.authorName} 刪除了以下 {hunk.baseBlocks.length} 段文字
                            </div>
                            {renderBlockList(hunk.baseBlocks, '（空段落）', 'deleted')}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => selectHunkResolution(hunk, 'remote')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              choice === 'remote'
                                ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'
                            }`}
                          >
                            納入遠端{subLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => selectHunkResolution(hunk, 'local')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              choice === 'local'
                                ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {hunk.subType === 'deleted' ? '保留原段（不刪除）' : '保留原狀（不採用此段）'}
                          </button>
                          <button
                            type="button"
                            onClick={() => selectHunkResolution(hunk, 'custom')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1 ${
                              choice === 'custom'
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                            }`}
                          >
                            <PencilLine className="size-3.5" />
                            手動微調此處
                          </button>
                        </div>

                        {choice === 'custom' && (
                          <div className="space-y-1.5 pt-1">
                            <label className="block text-[11px] font-bold text-indigo-700">
                              手動調整此處內文（每一行會存成一個段落；清空代表移除此處段落）
                            </label>
                            <textarea
                              rows={Math.min(10, Math.max(3, (customTexts[hunk.id] ?? '').split('\n').length + 1))}
                              value={customTexts[hunk.id] ?? ''}
                              onChange={(e) =>
                                setCustomTexts((prev) => ({ ...prev, [hunk.id]: e.target.value }))
                              }
                              className="w-full rounded-lg border border-indigo-300 bg-white p-3 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )
                }

                // 3. 本地單邊變動（新增／修改／刪除）— 可直接保留、捨棄，或因應上方遠端新增來手動微調
                if (hunk.kind === 'local_change') {
                  const choice = resolutions[hunk.id] ?? 'local'
                  const subLabel = getSubTypeLabel(hunk.subType)

                  return (
                    <div
                      key={hunk.id}
                      className="rounded-xl border border-blue-300 bg-white shadow-xs overflow-hidden"
                    >
                      <div className="px-4 py-2.5 bg-blue-50/90 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-blue-600 text-white">
                            我的{subLabel}
                          </span>
                          <span className="text-xs text-blue-900 font-medium">
                            你在此處的改動（若受對方新增情節影響，可直接點擊「手動微調」）
                          </span>
                        </div>
                        <span className="text-xs font-bold text-blue-800">
                          目前決定：{choice === 'local' ? '保留我的變動' : choice === 'remote' ? '捨棄此改動' : '手動微調'}
                        </span>
                      </div>

                      <div className="p-4 space-y-3">
                        {hunk.subType === 'modified' && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div
                              role="button"
                              tabIndex={0}
                              aria-pressed={choice === 'remote'}
                              onClick={() => {
                                if (hasActiveTextSelection()) return
                                selectHunkResolution(hunk, 'remote')
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  selectHunkResolution(hunk, 'remote')
                                }
                              }}
                              className={`group rounded-lg border p-3 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-400 ${
                                choice === 'remote'
                                  ? 'border-slate-700 bg-slate-100/80 ring-2 ring-slate-300 shadow-xs'
                                  : 'border-slate-200 bg-slate-50/80 hover:border-slate-400 hover:bg-slate-100/60'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[11px] font-bold text-slate-600">
                                  修改前原文（遠端維持原樣）
                                </span>
                                <span
                                  className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                    choice === 'remote'
                                      ? 'text-slate-800'
                                      : 'text-slate-400 group-hover:text-slate-700'
                                  }`}
                                >
                                  {choice === 'remote' ? (
                                    <>
                                      <Check className="size-3" /> 已選取
                                    </>
                                  ) : (
                                    '點擊選取'
                                  )}
                                </span>
                              </div>
                              {renderBlockList(hunk.baseBlocks, '（原無內容）', 'neutral')}
                            </div>
                            <div
                              role="button"
                              tabIndex={0}
                              aria-pressed={choice === 'local'}
                              onClick={() => {
                                if (hasActiveTextSelection()) return
                                selectHunkResolution(hunk, 'local')
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  selectHunkResolution(hunk, 'local')
                                }
                              }}
                              className={`group rounded-lg border p-3 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-400 ${
                                choice === 'local'
                                  ? 'border-blue-500 bg-blue-50/80 ring-2 ring-blue-200 shadow-xs'
                                  : 'border-blue-200/80 bg-blue-50/40 hover:border-blue-400 hover:bg-blue-50/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="text-[11px] font-bold text-blue-700">我修改後的內容</span>
                                <span
                                  className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                                    choice === 'local'
                                      ? 'text-blue-700'
                                      : 'text-blue-500/70 group-hover:text-blue-700'
                                  }`}
                                >
                                  {choice === 'local' ? (
                                    <>
                                      <Check className="size-3" /> 已選取
                                    </>
                                  ) : (
                                    '點擊選取'
                                  )}
                                </span>
                              </div>
                              {renderBlockList(hunk.localBlocks, '（空內容）', 'local')}
                            </div>
                          </div>
                        )}

                        {hunk.subType === 'added' && (
                          <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3">
                            <div className="text-[11px] font-bold text-blue-700 mb-1.5">
                              + 我在此處新增了 {hunk.localBlocks.length} 段文字
                            </div>
                            {renderBlockList(hunk.localBlocks, '（空段落）', 'local')}
                          </div>
                        )}

                        {hunk.subType === 'deleted' && (
                          <div className="rounded-lg border border-rose-200 bg-rose-50/50 p-3">
                            <div className="text-[11px] font-bold text-rose-700 mb-1.5">
                              - 我刪除了以下 {hunk.baseBlocks.length} 段文字
                            </div>
                            {renderBlockList(hunk.baseBlocks, '（空段落）', 'deleted')}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => selectHunkResolution(hunk, 'local')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              choice === 'local'
                                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                            }`}
                          >
                            保留我的{subLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => selectHunkResolution(hunk, 'remote')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              choice === 'remote'
                                ? 'bg-slate-800 text-white border-slate-800 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            {hunk.subType === 'deleted' ? '還原原段（取消刪除）' : '捨棄我的此段改動'}
                          </button>
                          <button
                            type="button"
                            onClick={() => selectHunkResolution(hunk, 'custom')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1 ${
                              choice === 'custom'
                                ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                            }`}
                          >
                            <PencilLine className="size-3.5" />
                            手動微調此處
                          </button>
                        </div>

                        {choice === 'custom' && (
                          <div className="space-y-1.5 pt-1">
                            <label className="block text-[11px] font-bold text-indigo-700">
                              手動調整此處內文（每一行會存成一個段落；清空代表移除此處段落）
                            </label>
                            <textarea
                              rows={Math.min(10, Math.max(3, (customTexts[hunk.id] ?? '').split('\n').length + 1))}
                              value={customTexts[hunk.id] ?? ''}
                              onChange={(e) =>
                                setCustomTexts((prev) => ({ ...prev, [hunk.id]: e.target.value }))
                              }
                              className="w-full rounded-lg border border-indigo-300 bg-white p-3 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )
                }

                // 4. 真正的重疊衝突區塊（雙方在相同位置各自修改或各自新增）
                const conflictOrder = conflictIndexById[hunk.id] ?? 1
                const choice = resolutions[hunk.id]
                const isResolved = choice !== null && choice !== undefined
                const showBase = Boolean(expandedBaseIds[hunk.id])
                const useSmartInlineMerge = hasSharedBaseForInlineMerge(hunk)
                const smartMergeLocalFirst = useSmartInlineMerge
                  ? smartMergeThreeWayText(
                      extractBlocksPlainText(hunk.baseBlocks),
                      extractBlocksPlainText(hunk.localBlocks),
                      extractBlocksPlainText(hunk.remoteBlocks),
                      'local_first'
                    )
                  : null
                const smartMergeRemoteFirst = useSmartInlineMerge
                  ? smartMergeThreeWayText(
                      extractBlocksPlainText(hunk.baseBlocks),
                      extractBlocksPlainText(hunk.localBlocks),
                      extractBlocksPlainText(hunk.remoteBlocks),
                      'remote_first'
                    )
                  : null
                const smartMergeIsOrderIndependent =
                  useSmartInlineMerge && smartMergeLocalFirst === smartMergeRemoteFirst

                return (
                  <div
                    key={hunk.id}
                    id={`conflict-hunk-${hunk.id}`}
                    className={`rounded-xl border bg-white shadow-sm overflow-hidden transition-all ${
                      isResolved
                        ? 'border-emerald-300'
                        : 'border-rose-300 ring-2 ring-rose-100'
                    }`}
                  >
                    <div
                      className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${
                        isResolved
                          ? 'bg-emerald-50/70 border-emerald-200'
                          : 'bg-rose-50/90 border-rose-200'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-md ${
                            isResolved
                              ? 'bg-emerald-600 text-white'
                              : 'bg-rose-600 text-white'
                          }`}
                        >
                          重疊衝突 #{conflictOrder}
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            isResolved ? 'text-emerald-800' : 'text-rose-800'
                          }`}
                        >
                          {isResolved
                            ? `已選擇：${
                                smartMergeIsOrderIndependent &&
                                (choice === 'both_local_first' || choice === 'both_remote_first')
                                  ? '智慧合併雙方修改（不重複原文）'
                                  : getResolutionLabel(choice, useSmartInlineMerge)
                              }`
                            : '雙方在同一位置有不同修改，請選擇要保留的版本'}
                        </span>
                      </div>

                      {hunk.baseBlocks.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBaseIds((prev) => ({
                              ...prev,
                              [hunk.id]: !prev[hunk.id],
                            }))
                          }
                          className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline underline-offset-2 cursor-pointer"
                        >
                          {showBase ? '隱藏修改前共同原文' : '查看修改前共同原文'}
                        </button>
                      )}
                    </div>

                    <div className="p-4 space-y-3">
                      {showBase && hunk.baseBlocks.length > 0 && (
                        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                          <div className="text-[11px] font-bold text-slate-500 mb-1.5">
                            修改前的共同基準段落（Base）
                          </div>
                          {renderBlockList(hunk.baseBlocks, '', 'neutral')}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div
                          role="button"
                          tabIndex={0}
                          aria-pressed={
                            choice === 'local' ||
                            choice === 'both_local_first' ||
                            choice === 'both_remote_first'
                          }
                          onClick={() => {
                            if (hasActiveTextSelection()) return
                            selectHunkResolution(hunk, 'local')
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              selectHunkResolution(hunk, 'local')
                            }
                          }}
                          className={`group rounded-xl border p-3.5 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-400 ${
                            choice === 'local' || choice === 'both_local_first' || choice === 'both_remote_first'
                              ? 'border-blue-500 bg-blue-50/80 ring-2 ring-blue-200 shadow-xs'
                              : 'border-blue-200/80 bg-blue-50/30 hover:border-blue-400 hover:bg-blue-50/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-xs font-bold text-blue-800">
                              我的版本（本地編輯）
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-blue-600/80 font-medium">
                                {hunk.localBlocks.length} 段
                              </span>
                              <span
                                className={`text-[11px] font-semibold inline-flex items-center gap-0.5 ${
                                  choice === 'local' ||
                                  choice === 'both_local_first' ||
                                  choice === 'both_remote_first'
                                    ? 'text-blue-700'
                                    : 'text-blue-500/70 group-hover:text-blue-700'
                                }`}
                              >
                                {choice === 'local' ||
                                choice === 'both_local_first' ||
                                choice === 'both_remote_first' ? (
                                  <>
                                    <Check className="size-3" /> 已選取
                                  </>
                                ) : (
                                  '點擊選取'
                                )}
                              </span>
                            </div>
                          </div>
                          {renderBlockList(hunk.localBlocks, '（你在這裡刪除了原本的段落）', 'local')}
                        </div>

                        <div
                          role="button"
                          tabIndex={0}
                          aria-pressed={
                            choice === 'remote' ||
                            choice === 'both_local_first' ||
                            choice === 'both_remote_first'
                          }
                          onClick={() => {
                            if (hasActiveTextSelection()) return
                            selectHunkResolution(hunk, 'remote')
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              selectHunkResolution(hunk, 'remote')
                            }
                          }}
                          className={`group rounded-xl border p-3.5 transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-emerald-400 ${
                            choice === 'remote' || choice === 'both_local_first' || choice === 'both_remote_first'
                              ? 'border-emerald-500 bg-emerald-50/80 ring-2 ring-emerald-200 shadow-xs'
                              : 'border-emerald-200/80 bg-emerald-50/30 hover:border-emerald-400 hover:bg-emerald-50/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <span className="text-xs font-bold text-emerald-800">
                              遠端最新版本（{remoteSnapshot.authorName}）
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-emerald-600/80 font-medium">
                                {hunk.remoteBlocks.length} 段
                              </span>
                              <span
                                className={`text-[11px] font-semibold inline-flex items-center gap-0.5 ${
                                  choice === 'remote' ||
                                  choice === 'both_local_first' ||
                                  choice === 'both_remote_first'
                                    ? 'text-emerald-700'
                                    : 'text-emerald-500/70 group-hover:text-emerald-700'
                                }`}
                              >
                                {choice === 'remote' ||
                                choice === 'both_local_first' ||
                                choice === 'both_remote_first' ? (
                                  <>
                                    <Check className="size-3" /> 已選取
                                  </>
                                ) : (
                                  '點擊選取'
                                )}
                              </span>
                            </div>
                          </div>
                          {renderBlockList(hunk.remoteBlocks, '（對方在這裡刪除了原本的段落）', 'remote')}
                        </div>
                      </div>

                      {/* 衝突決策按鈕群 */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => selectHunkResolution(hunk, 'local')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            choice === 'local'
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50'
                          }`}
                        >
                          保留我的
                        </button>
                        <button
                          type="button"
                          onClick={() => selectHunkResolution(hunk, 'remote')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                            choice === 'remote'
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                          }`}
                        >
                          採用遠端
                        </button>
                        {hunk.localBlocks.length > 0 && hunk.remoteBlocks.length > 0 && (
                          smartMergeIsOrderIndependent ? (
                            <button
                              type="button"
                              onClick={() => selectHunkResolution(hunk, 'both_local_first')}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                                choice === 'both_local_first' || choice === 'both_remote_first'
                                  ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                  : 'bg-white text-purple-700 border-purple-200 hover:bg-purple-50'
                              }`}
                            >
                              合併雙方修改（不重複原文）
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => selectHunkResolution(hunk, 'both_local_first')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                                  choice === 'both_local_first'
                                    ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                    : 'bg-white text-purple-700 border-purple-200 hover:bg-purple-50'
                                }`}
                              >
                                {useSmartInlineMerge ? '合併雙方（我前遠後）' : '兩段都保留（我前遠後）'}
                              </button>
                              <button
                                type="button"
                                onClick={() => selectHunkResolution(hunk, 'both_remote_first')}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                                  choice === 'both_remote_first'
                                    ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                    : 'bg-white text-purple-700 border-purple-200 hover:bg-purple-50'
                                }`}
                              >
                                {useSmartInlineMerge ? '合併雙方（遠前我後）' : '兩段都保留（遠前我後）'}
                              </button>
                            </>
                          )
                        )}
                        <button
                          type="button"
                          onClick={() => selectHunkResolution(hunk, 'custom')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer flex items-center gap-1 ${
                            choice === 'custom'
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                          }`}
                        >
                          <PencilLine className="size-3.5" />
                          手動融合改寫
                        </button>
                      </div>

                      {(choice === 'both_local_first' || choice === 'both_remote_first') && (
                        <div className="rounded-lg border border-purple-200 bg-purple-50/60 p-3 space-y-1.5">
                          <div className="text-[11px] font-bold text-purple-700">
                            {useSmartInlineMerge
                              ? '合併後段落預覽（已自動去除重複原文）'
                              : '合併後段落預覽'}
                          </div>
                          {renderBlockList(resolveHunkBlocks(hunk, choice, customTexts), '（空段落）', 'neutral')}
                        </div>
                      )}

                      {choice === 'custom' && (
                        <div className="space-y-1.5 pt-1">
                          <label className="block text-[11px] font-bold text-indigo-700">
                            手動融合此衝突段落（已預填雙方文字供編輯；每一行會存成一個獨立段落）
                          </label>
                          <textarea
                            rows={Math.min(12, Math.max(4, (customTexts[hunk.id] ?? '').split('\n').length + 1))}
                            value={customTexts[hunk.id] ?? ''}
                            onChange={(e) =>
                              setCustomTexts((prev) => ({ ...prev, [hunk.id]: e.target.value }))
                            }
                            className="w-full rounded-lg border border-indigo-300 bg-white p-3 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
            </>
          ) : (
            /* 合併後全文預覽分頁 */
            <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200">
                <div>
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                    合併後章節預覽
                  </span>
                  <h3 className="text-xl font-bold text-slate-900 mt-1">
                    {resolvedTitle || '（未命名章節）'}
                  </h3>
                </div>
                <span className="text-xs font-semibold text-slate-600 bg-slate-100 px-3 py-1 rounded-full border border-slate-200">
                  約 {mergedCharCount} 字
                </span>
              </div>

              {totalUnresolved > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 font-medium flex items-center justify-between gap-2">
                  <span>目前尚有 {totalUnresolved} 處重疊衝突尚未選擇（預覽中暫以你的版本顯示）。</span>
                  <button
                    type="button"
                    onClick={jumpToNextUnresolved}
                    className="font-bold text-amber-800 underline underline-offset-2 shrink-0 cursor-pointer"
                  >
                    回去選擇
                  </button>
                </div>
              )}

              <div className="space-y-4">
                {hunks.map((hunk) => {
                  const choice = resolutions[hunk.id]
                  const accentClass =
                    hunk.kind === 'unchanged'
                      ? ''
                      : hunk.kind === 'conflict' && !choice
                      ? 'border-l-4 border-rose-400 pl-3 bg-rose-50/40 py-2 rounded-r-lg'
                      : choice === 'remote'
                      ? 'border-l-4 border-emerald-400 pl-3 bg-emerald-50/30 py-1.5 rounded-r-lg'
                      : choice === 'local'
                      ? 'border-l-4 border-blue-400 pl-3 bg-blue-50/30 py-1.5 rounded-r-lg'
                      : 'border-l-4 border-purple-400 pl-3 bg-purple-50/30 py-1.5 rounded-r-lg'

                  const previewBlocks = resolveHunkBlocks(hunk, choice, customTexts)

                  if (previewBlocks.length === 0) return null

                  return (
                    <div key={hunk.id} className={accentClass}>
                      {hunk.kind !== 'unchanged' && (
                        <div className="text-[11px] font-bold text-slate-400 mb-1">
                          {hunk.kind === 'conflict' && !choice
                            ? '⚠️ 待決衝突（暫顯示我的版本）'
                            : `${hunk.kind === 'conflict' ? '衝突合併' : hunk.kind === 'remote_change' ? '遠端變動' : '我的變動'} · ${getResolutionLabel(choice, hasSharedBaseForInlineMerge(hunk))}`}
                        </div>
                      )}
                      {renderBlockList(previewBlocks, '', 'neutral')}
                    </div>
                  )
                })}
              </div>

              {extractBlocksPlainText(mergedDoc.content).trim() === '' && (
                <p className="text-sm text-slate-400 italic text-center py-8">
                  （合併後的章節目前沒有內文）
                </p>
              )}
            </div>
          )}
        </div>

        {/* 錯誤或備份成功提示條 */}
        {(errorMessage || backupSuccessMessage) && (
          <div className="px-4 sm:px-6 py-2.5 border-t border-slate-200 bg-white shrink-0 space-y-1.5">
            {errorMessage && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-800 flex items-center gap-2">
                <AlertTriangle className="size-4 text-rose-600 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            )}
            {backupSuccessMessage && (
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800 flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
                <span>{backupSuccessMessage}</span>
              </div>
            )}
          </div>
        )}

        {/* 底部操作列 */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void onBackupSnapshotOnly()}
            disabled={isSubmitting || isBackingUp}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Archive className="size-4 text-indigo-600" />
            {isBackingUp ? '備份中...' : '先將我的草稿存成歷史快照（不覆蓋主文）'}
          </button>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting || isBackingUp}
              className="px-4 py-2 rounded-lg text-sm font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              取消返回編輯
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={totalUnresolved > 0 || isSubmitting || isBackingUp}
              className="inline-flex items-center justify-center gap-2 px-5 py-2 rounded-lg text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <GitMerge className="size-4" />
              {isSubmitting
                ? '儲存合併結果中...'
                : totalUnresolved > 0
                ? `尚餘 ${totalUnresolved} 處衝突待選`
                : '完成合併並儲存'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
