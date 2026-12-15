import { Fragment, useEffect, useMemo, useState, type ReactElement } from 'react'
import type {
  DistributionSlice,
  ModelAnalyticsSummary,
  SessionCallRecord,
} from '../types.js'
import { formatReasoningEffortLabel, SLOW_REQUEST_THRESHOLD_MS } from '../model-analytics.js'
import {
  ActivityHeatmapCard,
  DonutDistributionCard,
  formatDurationSec,
  formatInteger,
  formatRecordTime,
  formatZhCompact,
  HourlyTrendCard,
  shortModelName,
  type DonutCardItem,
} from './ModelAnalyticsCharts.js'

const PAGE_SIZE = 20

type RecordFilterMode = 'all' | 'error' | 'slow'

function formatDeltaBadge(value: number | null, suffix = '%'): { text: string; tone: 'pos' | 'neg' | 'flat' } | null {
  if (value === null || !Number.isFinite(value)) return null
  const rounded = Number(value.toFixed(1))
  if (rounded > 0) return { text: `+${rounded}${suffix}`, tone: 'pos' }
  if (rounded < 0) return { text: `${rounded}${suffix}`, tone: 'neg' }
  return { text: `0${suffix}`, tone: 'flat' }
}

function toDonutItems(
  slices: readonly DistributionSlice[],
  metric: 'token' | 'calls',
  formatLabel?: (slice: DistributionSlice) => string,
): readonly DonutCardItem[] {
  const sorted = slices
    .slice()
    .sort((a, b) =>
      metric === 'token' ? b.tokens - a.tokens || b.calls - a.calls : b.calls - a.calls || b.tokens - a.tokens,
    )
  return sorted.map((s) => ({
    key: s.key,
    label: formatLabel ? formatLabel(s) : s.label,
    value: metric === 'token' ? s.tokens : s.calls,
    sharePercent: metric === 'token' ? s.tokenSharePercent : s.callSharePercent,
  }))
}

function computeRowHitRate(row: SessionCallRecord): number | null {
  if (row.status === 'error') return null
  const denom = row.cacheReadTokens + row.uncachedInputTokens
  if (denom <= 0) return null
  return Number(((row.cacheReadTokens / denom) * 100).toFixed(1))
}

function hitRateTone(rate: number | null): 'high' | 'mid' | 'low' | 'none' {
  if (rate === null) return 'none'
  if (rate >= 70) return 'high'
  if (rate > 0) return 'mid'
  return 'low'
}

export function ModelAnalyticsTab({
  analytics,
  onOpenSession,
}: {
  readonly analytics?: ModelAnalyticsSummary
  readonly onOpenSession?: (sessionId: string) => void
}): ReactElement {
  const [modelMetric, setModelMetric] = useState<'token' | 'calls'>('token')
  const [projectMetric, setProjectMetric] = useState<'token' | 'calls'>('token')
  const [reasoningMetric, setReasoningMetric] = useState<'token' | 'calls'>('token')
  const [compMode, setCompMode] = useState<'token' | 'source'>('token')

  const [selectedModel, setSelectedModel] = useState<string | null>(null)
  const [selectedProject, setSelectedProject] = useState<string | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [recordFilter, setRecordFilter] = useState<RecordFilterMode>('all')
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc')
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null)
  const [page, setPage] = useState(1)

  useEffect(() => {
    setPage(1)
  }, [searchQuery, recordFilter, selectedModel, selectedProject, sortOrder, analytics?.range])

  const slowThreshold = analytics?.slowThresholdMs ?? SLOW_REQUEST_THRESHOLD_MS

  const filteredRecords = useMemo(() => {
    const records = analytics?.records ?? []
    const needle = searchQuery.trim().toLowerCase()

    const matched = records.filter((row) => {
      if (selectedModel && row.model !== selectedModel) return false
      if (selectedProject && row.project !== selectedProject) return false
      if (recordFilter === 'error' && row.status !== 'error') return false
      if (recordFilter === 'slow' && (row.durationMs === null || row.durationMs < slowThreshold)) {
        return false
      }
      if (needle) {
        const hay = [
          row.sessionTitle,
          row.model,
          row.project,
          row.errorMessage ?? '',
          row.errorCode ?? '',
        ]
          .join('\n')
          .toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })

    if (sortOrder === 'asc') {
      return matched.slice().sort((a, b) => a.timestampMs - b.timestampMs)
    }
    return matched
  }, [analytics?.records, searchQuery, recordFilter, selectedModel, selectedProject, sortOrder, slowThreshold])

  const totalFiltered = filteredRecords.length
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const startOffset = (safePage - 1) * PAGE_SIZE
  const visibleRows = filteredRecords.slice(startOffset, startOffset + PAGE_SIZE)

  if (!analytics || analytics.kpis.totalCalls === 0) {
    return (
      <div className="wb-ma-root" data-wb-panel="models">
        <div className="wb-card wb-ma-empty-state">
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>暂无模型调用分析数据</div>
          <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
            当前时间范围内尚未记录到模型请求与 Token 消耗；发起对话后这里将展示小时趋势、分时活跃、分布构成与请求明细。
          </div>
        </div>
      </div>
    )
  }

  const { kpis } = analytics

  const totalDelta = formatDeltaBadge(kpis.deltas.totalTokensPct)
  const inputDelta = formatDeltaBadge(kpis.deltas.inputTokensPct)
  const outputDelta = formatDeltaBadge(kpis.deltas.outputTokensPct)
  const cacheDelta = formatDeltaBadge(kpis.deltas.cacheTokensPct)
  const hitDelta = formatDeltaBadge(kpis.deltas.cacheHitRatePts)

  const modelDonutItems = toDonutItems(analytics.modelDistribution, modelMetric, (s) =>
    shortModelName(s.label),
  )
  const projectDonutItems = toDonutItems(analytics.projectDistribution, projectMetric)
  const reasoningDonutItems = toDonutItems(analytics.reasoningDistribution, reasoningMetric)

  const comp = analytics.tokenComposition
  const compSum =
    comp.cacheReadTokens +
    comp.uncachedInputTokens +
    comp.replyOutputTokens +
    comp.reasoningOutputTokens +
    comp.cacheWriteTokens

  const tokenCompositionItems: DonutCardItem[] =
    compMode === 'token'
      ? [
          {
            key: 'cacheRead',
            label: '缓存读取',
            value: comp.cacheReadTokens,
            sharePercent: compSum > 0 ? Number(((comp.cacheReadTokens / compSum) * 100).toFixed(1)) : 0,
            color: '#3b82f6',
          },
          {
            key: 'uncachedInput',
            label: '未缓存输入',
            value: comp.uncachedInputTokens,
            sharePercent: compSum > 0 ? Number(((comp.uncachedInputTokens / compSum) * 100).toFixed(1)) : 0,
            color: '#cbd5e1',
          },
          {
            key: 'replyOutput',
            label: '回复输出',
            value: comp.replyOutputTokens,
            sharePercent: compSum > 0 ? Number(((comp.replyOutputTokens / compSum) * 100).toFixed(1)) : 0,
            color: '#10b981',
          },
          {
            key: 'reasoningOutput',
            label: '思考输出',
            value: comp.reasoningOutputTokens,
            sharePercent: compSum > 0 ? Number(((comp.reasoningOutputTokens / compSum) * 100).toFixed(1)) : 0,
            color: '#8b5cf6',
          },
          ...(comp.cacheWriteTokens > 0
            ? [
                {
                  key: 'cacheWrite',
                  label: '缓存写入',
                  value: comp.cacheWriteTokens,
                  sharePercent:
                    compSum > 0 ? Number(((comp.cacheWriteTokens / compSum) * 100).toFixed(1)) : 0,
                  color: '#f59e0b',
                },
              ]
            : []),
        ].filter((item) => item.value > 0 || item.key !== 'cacheWrite')
      : toDonutItems(analytics.sourceDistribution, 'token').slice()

  return (
    <div className="wb-ma-root" data-wb-panel="models">
      {/* Row 1: 5 KPI Cards */}
      <div className="wb-ma-kpi-grid" data-wb-ma-kpis="true">
        <div className="wb-card wb-ma-kpi-card" title={`${kpis.totalTokens.toLocaleString('en-US')} tokens`}>
          <div className="wb-ma-kpi-head">
            <span className="wb-ma-kpi-label">总 Token</span>
            {totalDelta && (
              <span className="wb-ma-delta" data-tone={totalDelta.tone}>
                {totalDelta.text}
              </span>
            )}
          </div>
          <div className="wb-ma-kpi-value">{formatZhCompact(kpis.totalTokens)}</div>
          <div className="wb-ma-kpi-sub">
            {`${formatInteger(kpis.totalCalls)} 次 · ${formatInteger(kpis.conversationCount)} 对话`}
          </div>
        </div>

        <div
          className="wb-card wb-ma-kpi-card"
          title={`${kpis.uncachedInputTokens.toLocaleString('en-US')} tokens`}
        >
          <div className="wb-ma-kpi-head">
            <span className="wb-ma-kpi-label">输入 Token</span>
            {inputDelta && (
              <span className="wb-ma-delta" data-tone={inputDelta.tone}>
                {inputDelta.text}
              </span>
            )}
          </div>
          <div className="wb-ma-kpi-value">{formatZhCompact(kpis.uncachedInputTokens)}</div>
          <div className="wb-ma-kpi-sub">{`占总量 ${kpis.inputSharePercent}%`}</div>
        </div>

        <div className="wb-card wb-ma-kpi-card" title={`${kpis.outputTokens.toLocaleString('en-US')} tokens`}>
          <div className="wb-ma-kpi-head">
            <span className="wb-ma-kpi-label">输出 Token</span>
            {outputDelta && (
              <span className="wb-ma-delta" data-tone={outputDelta.tone}>
                {outputDelta.text}
              </span>
            )}
          </div>
          <div className="wb-ma-kpi-value">{formatZhCompact(kpis.outputTokens)}</div>
          <div className="wb-ma-kpi-sub">
            {kpis.reasoningTokens > 0
              ? `含思考 ${formatZhCompact(kpis.reasoningTokens)} (${kpis.reasoningShareOfOutputPercent}%)`
              : `回复输出 ${formatZhCompact(kpis.replyOutputTokens)}`}
          </div>
        </div>

        <div
          className="wb-card wb-ma-kpi-card"
          title={`${kpis.cacheReadTokens.toLocaleString('en-US')} tokens`}
        >
          <div className="wb-ma-kpi-head">
            <span className="wb-ma-kpi-label">缓存 Token</span>
            {cacheDelta && (
              <span className="wb-ma-delta" data-tone={cacheDelta.tone}>
                {cacheDelta.text}
              </span>
            )}
          </div>
          <div className="wb-ma-kpi-value">{formatZhCompact(kpis.cacheReadTokens)}</div>
          <div className="wb-ma-kpi-sub">{`非缓存 ${formatZhCompact(kpis.nonCachedTokens)}`}</div>
        </div>

        <div className="wb-card wb-ma-kpi-card">
          <div className="wb-ma-kpi-head">
            <span className="wb-ma-kpi-label">缓存命中率</span>
            {hitDelta && (
              <span className="wb-ma-delta" data-tone={hitDelta.tone}>
                {hitDelta.text}
              </span>
            )}
          </div>
          <div className="wb-ma-kpi-value">
            {kpis.cacheHitRatePercent !== null ? `${kpis.cacheHitRatePercent}%` : '—'}
          </div>
          <div className="wb-ma-kpi-sub">
            {`${kpis.avgTokensPerSec !== null ? `${kpis.avgTokensPerSec} tok/s` : '— tok/s'} · 首字 ${formatDurationSec(kpis.avgTtftMs)}`}
          </div>
        </div>
      </div>

      {/* Row 2: Hourly Trend + Activity Heatmap */}
      <div className="wb-ma-grid-2">
        <HourlyTrendCard points={analytics.hourlyTrend} />
        <ActivityHeatmapCard
          heatmap={analytics.activityHeatmap}
          calendar={analytics.calendarActivity}
        />
      </div>

      {/* Row 3: Model Distribution + Project Distribution */}
      <div className="wb-ma-grid-2">
        <DonutDistributionCard
          dataTestId="model-distribution"
          title="模型分布"
          centerTitle={modelMetric === 'token' ? 'Token' : '调用'}
          centerValue={
            modelMetric === 'token'
              ? formatZhCompact(kpis.totalTokens)
              : formatInteger(kpis.totalCalls)
          }
          items={modelDonutItems}
          toggleOptions={[
            { id: 'token', label: 'Token' },
            { id: 'calls', label: '调用' },
          ]}
          activeToggle={modelMetric}
          onToggleChange={(id) => setModelMetric(id === 'calls' ? 'calls' : 'token')}
          activeFilterKey={selectedModel}
          onSelectKey={(key) => setSelectedModel((prev) => (prev === key ? null : key))}
          icon={
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="4" y="4" width="8" height="8" rx="1.5" />
              <path d="M6 1.5V4M10 1.5V4M6 12v2.5M10 12v2.5M1.5 6H4M1.5 10H4M12 6h2.5M12 10h2.5" />
            </svg>
          }
        />

        <DonutDistributionCard
          dataTestId="project-distribution"
          title="项目分布"
          centerTitle={projectMetric === 'token' ? 'Token' : '调用'}
          centerValue={
            projectMetric === 'token'
              ? formatZhCompact(kpis.totalTokens)
              : formatInteger(kpis.totalCalls)
          }
          items={projectDonutItems}
          toggleOptions={[
            { id: 'token', label: 'Token' },
            { id: 'calls', label: '调用' },
          ]}
          activeToggle={projectMetric}
          onToggleChange={(id) => setProjectMetric(id === 'calls' ? 'calls' : 'token')}
          activeFilterKey={selectedProject}
          onSelectKey={(key) => setSelectedProject((prev) => (prev === key ? null : key))}
          icon={
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12z" />
            </svg>
          }
        />
      </div>

      {/* Row 4: Reasoning Effort Distribution + Token Composition */}
      <div className="wb-ma-grid-2">
        <DonutDistributionCard
          dataTestId="reasoning-distribution"
          title="推理强度分布"
          centerTitle={reasoningMetric === 'token' ? 'Token' : '调用'}
          centerValue={
            reasoningMetric === 'token'
              ? formatZhCompact(kpis.totalTokens)
              : formatInteger(kpis.totalCalls)
          }
          items={reasoningDonutItems}
          toggleOptions={[
            { id: 'token', label: 'Token' },
            { id: 'calls', label: '调用' },
          ]}
          activeToggle={reasoningMetric}
          onToggleChange={(id) => setReasoningMetric(id === 'calls' ? 'calls' : 'token')}
          icon={
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 5h7M12.5 5h1M2.5 11h3M8.5 11h5" />
              <circle cx="11" cy="5" r="1.5" />
              <circle cx="7" cy="11" r="1.5" />
            </svg>
          }
        />

        <DonutDistributionCard
          dataTestId="token-composition"
          title="Token 构成"
          centerTitle={compMode === 'token' ? 'Token' : '来源'}
          centerValue={formatZhCompact(compMode === 'token' ? compSum : kpis.totalTokens)}
          items={tokenCompositionItems}
          toggleOptions={[
            { id: 'token', label: 'Token' },
            { id: 'source', label: '来源' },
          ]}
          activeToggle={compMode}
          onToggleChange={(id) => setCompMode(id === 'source' ? 'source' : 'token')}
          icon={
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 2 14 5.5 8 9 2 5.5z" />
              <path d="m2 8.2 6 3.5 6-3.5M2 11l6 3.5 6-3.5" />
            </svg>
          }
        />
      </div>

      {/* Row 5: Detailed Records Table */}
      <div className="wb-card wb-ma-records-card" data-wb-ma-records="true">
        <div className="wb-ma-records-head">
          <div className="wb-ma-records-controls">
            <h3 className="wb-ma-card-title" style={{ marginRight: 6 }}>
              详细记录
            </h3>
            <input
              type="search"
              className="wb-input wb-ma-search"
              placeholder="筛选对话、模型、项目或报错..."
              aria-label="筛选详细记录"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <div className="wb-ma-pills" role="group" aria-label="记录筛选">
              <button
                type="button"
                className="wb-ma-pill"
                data-active={recordFilter === 'all' ? 'true' : 'false'}
                onClick={() => setRecordFilter('all')}
              >
                全部
              </button>
              <button
                type="button"
                className="wb-ma-pill"
                data-active={recordFilter === 'error' ? 'true' : 'false'}
                onClick={() => setRecordFilter('error')}
              >
                {`仅异常 ${formatInteger(analytics.errorRecordCount)}`}
              </button>
              <button
                type="button"
                className="wb-ma-pill"
                data-active={recordFilter === 'slow' ? 'true' : 'false'}
                onClick={() => setRecordFilter('slow')}
              >
                {`慢请求 ${formatInteger(analytics.slowRecordCount)}`}
              </button>
            </div>

            {selectedModel && (
              <button
                type="button"
                className="wb-ma-filter-chip"
                onClick={() => setSelectedModel(null)}
                title="点击清除模型筛选"
              >
                {`模型: ${shortModelName(selectedModel)} ×`}
              </button>
            )}
            {selectedProject && (
              <button
                type="button"
                className="wb-ma-filter-chip"
                onClick={() => setSelectedProject(null)}
                title="点击清除项目筛选"
              >
                {`项目: ${selectedProject} ×`}
              </button>
            )}
          </div>

          <span className="wb-ma-records-count">
            {totalFiltered > 0
              ? `显示 ${startOffset + 1}–${Math.min(startOffset + PAGE_SIZE, totalFiltered)} 条，共 ${formatInteger(
                  analytics.totalRecordCount > totalFiltered && !searchQuery && recordFilter === 'all' && !selectedModel && !selectedProject
                    ? analytics.totalRecordCount
                    : totalFiltered,
                )} 条`
              : '共 0 条'}
          </span>
        </div>

        <p className="wb-ma-records-hint">
          点击任意行可查看单次请求的延迟拆分、思考/回复输出与原始报错
        </p>

        <div className="wb-table-wrap">
          <table className="wb-table wb-ma-table">
            <colgroup>
              <col style={{ width: '118px' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '25%' }} />
              <col style={{ width: '88px' }} />
              <col style={{ width: '84px' }} />
              <col style={{ width: '88px' }} />
              <col style={{ width: '74px' }} />
              <col style={{ width: '92px' }} />
            </colgroup>
            <thead>
              <tr>
                <th>
                  <button
                    type="button"
                    className="wb-ma-sort-btn"
                    onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
                  >
                    {`时间 ${sortOrder === 'desc' ? '↓' : '↑'}`}
                  </button>
                </th>
                <th>模型</th>
                <th>项目 / 对话</th>
                <th className="wb-ma-num-col">输入 TOKEN</th>
                <th className="wb-ma-num-col">输出 TOKEN</th>
                <th className="wb-ma-num-col">缓存 TOKEN</th>
                <th className="wb-ma-num-col">命中率</th>
                <th className="wb-ma-num-col">耗时 / 状态</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const isExpanded = expandedRowId === row.id
                const hitRate = computeRowHitRate(row)
                const rateTone = hitRateTone(hitRate)
                const isSlow = row.durationMs !== null && row.durationMs >= slowThreshold
                const displayModel = shortModelName(row.model)

                return (
                  <Fragment key={row.id}>
                    <tr
                      className="wb-ma-row"
                      data-expanded={isExpanded ? 'true' : 'false'}
                      data-status={row.status}
                      onClick={() => setExpandedRowId((prev) => (prev === row.id ? null : row.id))}
                    >
                      <td className="wb-ma-time-cell">{formatRecordTime(row.timestampMs)}</td>
                      <td title={row.model} style={{ fontWeight: 600 }}>
                        {displayModel}
                      </td>
                      <td title={`${row.project} · ${row.sessionTitle}`}>
                        <span className="wb-ma-proj-name">{row.project}</span>
                        <span className="wb-ma-proj-sep"> · </span>
                        <span className="wb-ma-sess-title">{row.sessionTitle || row.sessionId}</span>
                      </td>
                      <td className="wb-ma-num-col">{formatInteger(row.uncachedInputTokens)}</td>
                      <td className="wb-ma-num-col" style={{ fontWeight: 600 }}>
                        {formatInteger(row.outputTokens)}
                      </td>
                      <td className="wb-ma-num-col">{formatInteger(row.cacheReadTokens)}</td>
                      <td className="wb-ma-num-col">
                        <span className="wb-ma-hit-rate" data-tone={rateTone}>
                          {hitRate !== null ? `${hitRate}%` : '—'}
                        </span>
                      </td>
                      <td className="wb-ma-num-col">
                        {row.status === 'error' ? (
                          <span className="wb-ma-err-badge" title={row.errorMessage}>
                            {row.errorStatus ? `异常 ${row.errorStatus}` : '异常'}
                          </span>
                        ) : (
                          <span className={isSlow ? 'wb-ma-slow-text' : undefined}>
                            {formatDurationSec(row.durationMs)}
                          </span>
                        )}
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="wb-ma-detail-row">
                        <td colSpan={8}>
                          <div className="wb-ma-detail-panel">
                            <div className="wb-ma-detail-grid">
                              <div>
                                <div className="wb-ma-detail-label">延迟与速率拆分</div>
                                <div className="wb-ma-detail-chips">
                                  <span>{`首字 TTFT: ${formatDurationSec(row.ttftMs)}`}</span>
                                  <span>{`思考耗时: ${formatDurationSec(row.thinkingMs)}`}</span>
                                  <span>{`回复生成: ${formatDurationSec(row.generationMs)}`}</span>
                                  <span>{`总耗时: ${formatDurationSec(row.durationMs)}`}</span>
                                  <span>
                                    {`输出速度: ${row.tokensPerSec !== null ? `${row.tokensPerSec} tok/s` : '—'}`}
                                  </span>
                                  <span>{`推理强度: ${formatReasoningEffortLabel(row.reasoningEffort)}`}</span>
                                  <span>
                                    {`调用来源: ${row.sourceKind === 'compaction' ? '上下文压缩' : '主对话'}`}
                                  </span>
                                </div>
                              </div>

                              <div>
                                <div className="wb-ma-detail-label">Token 明细</div>
                                <div className="wb-ma-detail-chips">
                                  <span>{`未缓存输入: ${formatInteger(row.uncachedInputTokens)}`}</span>
                                  <span>{`缓存读取: ${formatInteger(row.cacheReadTokens)}`}</span>
                                  <span>{`缓存写入: ${formatInteger(row.cacheWriteTokens)}`}</span>
                                  <span>{`回复输出: ${formatInteger(row.replyOutputTokens)}`}</span>
                                  <span>{`思考输出: ${formatInteger(row.reasoningTokens)}`}</span>
                                </div>
                              </div>
                            </div>

                            {(row.reasoningPreview || row.replyPreview) && (
                              <div className="wb-ma-detail-snippets">
                                {row.reasoningPreview && (
                                  <div className="wb-ma-snippet">
                                    <strong>思考摘要：</strong>
                                    <span>{row.reasoningPreview}</span>
                                  </div>
                                )}
                                {row.replyPreview && (
                                  <div className="wb-ma-snippet">
                                    <strong>回复摘要：</strong>
                                    <span>{row.replyPreview}</span>
                                  </div>
                                )}
                              </div>
                            )}

                            {row.status === 'error' && (
                              <div className="wb-ma-error-box">
                                <strong>
                                  {`原始报错${row.errorCode ? ` (${row.errorCode})` : ''}${
                                    row.errorStatus ? ` · HTTP ${row.errorStatus}` : ''
                                  }`}
                                </strong>
                                <div>{row.errorMessage || '未知请求错误'}</div>
                              </div>
                            )}

                            {onOpenSession && (
                              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                  type="button"
                                  className="wb-link-btn"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    onOpenSession(row.sessionId)
                                  }}
                                >
                                  打开原对话 →
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}

              {visibleRows.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    style={{ textAlign: 'center', color: 'var(--wb-text-muted)', padding: '22px 10px' }}
                  >
                    没有符合当前筛选条件的请求记录
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="wb-ma-pagination">
            <button
              type="button"
              className="wb-btn"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </button>
            <span style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
              {`第 ${safePage} / ${totalPages} 页`}
            </span>
            <button
              type="button"
              className="wb-btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一页
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
