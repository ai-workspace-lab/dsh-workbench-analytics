import { useState, type ReactElement } from 'react'
import type {
  DailyActivityCell,
  DistributionSlice,
  HeatmapMonthLabel,
  HourlyHeatmapCell,
  HourlyTrendPoint,
} from '../types.js'

export function formatZhCompact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0'
  if (value >= 100_000_000) {
    return `${(value / 100_000_000).toFixed(1).replace(/\.0$/, '')}亿`
  }
  if (value >= 10_000) {
    return `${(value / 10_000).toFixed(1).replace(/\.0$/, '')}万`
  }
  return Math.round(value).toLocaleString('en-US')
}

export function formatInteger(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return Math.round(value).toLocaleString('en-US')
}

export function formatDurationSec(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

export function formatRecordTime(ms: number): string {
  const d = new Date(ms)
  const month = d.getMonth() + 1
  const day = d.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${month}月${day}日 ${hh}:${mm}`
}

export function shortModelName(full: string): string {
  const parts = full.split('/')
  if (parts.length >= 3) {
    return parts.slice(1).join('/')
  }
  return full
}

type TrendMetricMode = 'token' | 'calls' | 'hitRate' | 'speed'

const TREND_MODES: readonly { id: TrendMetricMode; label: string }[] = [
  { id: 'token', label: 'Token' },
  { id: 'calls', label: '调用' },
  { id: 'hitRate', label: '命中率' },
  { id: 'speed', label: '速度' },
]

export function HourlyTrendCard({
  points,
}: {
  readonly points: readonly HourlyTrendPoint[]
}): ReactElement {
  const [mode, setMode] = useState<TrendMetricMode>('token')
  const [hoverHour, setHoverHour] = useState<number | null>(null)

  const width = 560
  const height = 186
  const padLeft = 52
  const padRight = 14
  const padTop = 14
  const padBottom = 26
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const getValue = (p: HourlyTrendPoint): number => {
    switch (mode) {
      case 'token':
        return p.cacheReadTokens + p.uncachedInputTokens + p.outputTokens
      case 'calls':
        return p.calls
      case 'hitRate':
        return p.cacheHitRatePercent ?? 0
      case 'speed':
        return p.avgTokensPerSec ?? 0
    }
  }

  const rawMax = Math.max(0, ...points.map(getValue))
  const yMax = mode === 'hitRate' ? 100 : Math.max(1, rawMax)

  const formatYAxis = (val: number): string => {
    if (val === 0) return '0'
    if (mode === 'hitRate') return `${Math.round(val)}%`
    if (mode === 'speed') return `${Math.round(val)}`
    return formatZhCompact(val)
  }

  const slotW = plotW / 24
  const barW = Math.max(8, Math.min(14, slotW - 5))
  const hovered = hoverHour !== null ? points.find((p) => p.hour === hoverHour) : undefined
  const xTicks = new Set([0, 4, 8, 12, 16, 20, 23])

  return (
    <div className="wb-card wb-ma-panel" data-wb-ma-chart="hourly-trend">
      <div className="wb-ma-card-head">
        <div className="wb-ma-card-title-row">
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ color: 'var(--wb-text-muted)' }}
          >
            <path d="M1.5 11.5 5.5 7.5 8.5 10.5 14.5 4.5" />
            <path d="M11 4.5h3.5V8" />
          </svg>
          <h3 className="wb-ma-card-title">小时趋势</h3>
          {mode === 'token' && (
            <div className="wb-ma-inline-legend">
              <span className="wb-ma-legend-chip">
                <i style={{ background: '#f59e0b' }} />
                输出
              </span>
              <span className="wb-ma-legend-chip">
                <i style={{ background: '#10b981' }} />
                输入
              </span>
              <span className="wb-ma-legend-chip">
                <i style={{ background: '#60a5fa' }} />
                缓存
              </span>
            </div>
          )}
        </div>
        <div className="wb-ma-pills" role="group" aria-label="小时趋势指标">
          {TREND_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              className="wb-ma-pill"
              data-active={mode === m.id ? 'true' : 'false'}
              onClick={() => setMode(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="wb-ma-chart-wrap" style={{ position: 'relative' }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', height: 192, display: 'block' }}
          onMouseLeave={() => setHoverHour(null)}
        >
          {[0, 0.5, 1].map((frac) => {
            const y = padTop + plotH * (1 - frac)
            const tickVal = yMax * frac
            return (
              <g key={frac}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="var(--wb-border)"
                  strokeWidth="1"
                  strokeDasharray={frac === 0 ? undefined : '2 3'}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--wb-text-muted)"
                  fontSize="10"
                >
                  {formatYAxis(tickVal)}
                </text>
              </g>
            )
          })}

          {points.map((p, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2
            const x = cx - barW / 2
            const baseY = padTop + plotH
            const totalVal = getValue(p)
            const isHovered = hoverHour === p.hour

            if (mode === 'token') {
              const cacheH = rawMax > 0 ? (p.cacheReadTokens / yMax) * plotH : 0
              const inputH = rawMax > 0 ? (p.uncachedInputTokens / yMax) * plotH : 0
              const outputH = rawMax > 0 ? (p.outputTokens / yMax) * plotH : 0
              const yCache = baseY - cacheH
              const yInput = yCache - inputH
              const yOutput = yInput - outputH

              return (
                <g
                  key={p.hour}
                  style={{ cursor: 'pointer' }}
                  onMouseEnter={() => setHoverHour(p.hour)}
                >
                  <rect
                    x={padLeft + idx * slotW}
                    y={padTop}
                    width={slotW}
                    height={plotH}
                    fill={isHovered ? 'var(--wb-surface-muted)' : 'transparent'}
                    rx={4}
                  />
                  {cacheH > 0.5 && (
                    <rect
                      x={x}
                      y={yCache}
                      width={barW}
                      height={cacheH}
                      rx={inputH <= 0.5 && outputH <= 0.5 ? 2 : 0}
                      fill="#78a9fa"
                    />
                  )}
                  {inputH > 0.5 && (
                    <rect
                      x={x}
                      y={yInput}
                      width={barW}
                      height={inputH}
                      rx={outputH <= 0.5 ? 2 : 0}
                      fill="#10b981"
                    />
                  )}
                  {outputH > 0.5 && (
                    <rect
                      x={x}
                      y={yOutput}
                      width={barW}
                      height={outputH}
                      rx={2}
                      fill="#f59e0b"
                    />
                  )}
                </g>
              )
            }

            const barH = totalVal > 0 ? Math.max(2, (totalVal / yMax) * plotH) : 0
            const barColor =
              mode === 'calls' ? '#3b82f6' : mode === 'hitRate' ? '#10b981' : '#8b5cf6'

            return (
              <g
                key={p.hour}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoverHour(p.hour)}
              >
                <rect
                  x={padLeft + idx * slotW}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill={isHovered ? 'var(--wb-surface-muted)' : 'transparent'}
                  rx={4}
                />
                {barH > 0 && (
                  <rect
                    x={x}
                    y={baseY - barH}
                    width={barW}
                    height={barH}
                    rx={2.5}
                    fill={barColor}
                  />
                )}
              </g>
            )
          })}

          {points.map((p, idx) => {
            if (!xTicks.has(p.hour)) return null
            const cx = padLeft + idx * slotW + slotW / 2
            return (
              <text
                key={`x-${p.hour}`}
                x={cx}
                y={height - 6}
                textAnchor="middle"
                fill="var(--wb-text-muted)"
                fontSize="10"
              >
                {p.label}
              </text>
            )
          })}
        </svg>

        {hovered && (
          <div className="wb-ma-tooltip" role="status">
            <strong>{hovered.label}</strong>
            <span>{` · ${formatInteger(hovered.calls)} 次调用`}</span>
            {mode === 'token' && (
              <span>
                {` · 缓存 ${formatZhCompact(hovered.cacheReadTokens)} · 输入 ${formatZhCompact(hovered.uncachedInputTokens)} · 输出 ${formatZhCompact(hovered.outputTokens)}`}
              </span>
            )}
            {mode === 'hitRate' && (
              <span>
                {` · 命中率 ${hovered.cacheHitRatePercent !== null ? `${hovered.cacheHitRatePercent}%` : '—'}`}
              </span>
            )}
            {mode === 'speed' && (
              <span>
                {` · 平均速度 ${hovered.avgTokensPerSec !== null ? `${hovered.avgTokensPerSec} tok/s` : '—'}`}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

const WEEKDAYS_FULL = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const

export function ActivityHeatmapCard({
  heatmap,
  calendar,
}: {
  readonly heatmap: {
    readonly cells: readonly HourlyHeatmapCell[]
    readonly peakWindowLabel: string
    readonly peakWindowCalls: number
    readonly totalCalls: number
  }
  readonly calendar: {
    readonly months: readonly HeatmapMonthLabel[]
    readonly cells: readonly DailyActivityCell[]
  }
}): ReactElement {
  const [viewMode, setViewMode] = useState<'hourly' | 'calendar'>('hourly')
  const [hoveredHourly, setHoveredHourly] = useState<HourlyHeatmapCell | null>(null)
  const [hoveredDay, setHoveredDay] = useState<DailyActivityCell | null>(null)

  const cellLookup = new Map<string, HourlyHeatmapCell>()
  for (const c of heatmap.cells) {
    cellLookup.set(`${c.dayOfWeek}-${c.hour}`, c)
  }

  const calWeeks =
    calendar.cells.length > 0
      ? Math.max(...calendar.cells.map((c) => c.weekIndex)) + 1
      : 12

  return (
    <div className="wb-card wb-ma-panel" data-wb-ma-chart="activity-heatmap">
      <div className="wb-ma-card-head">
        <div className="wb-ma-card-title-row">
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{ color: 'var(--wb-text-muted)' }}
          >
            <rect x="2" y="3" width="12" height="11" rx="2" />
            <path d="M5 1.5v2M11 1.5v2M2 6.5h12" />
          </svg>
          <h3 className="wb-ma-card-title">分时活跃</h3>
        </div>
        <div className="wb-ma-pills" role="group" aria-label="分时活跃视图">
          <button
            type="button"
            className="wb-ma-pill"
            data-active={viewMode === 'hourly' ? 'true' : 'false'}
            onClick={() => setViewMode('hourly')}
          >
            分时
          </button>
          <button
            type="button"
            className="wb-ma-pill"
            data-active={viewMode === 'calendar' ? 'true' : 'false'}
            onClick={() => setViewMode('calendar')}
          >
            日历
          </button>
        </div>
      </div>

      {viewMode === 'hourly' ? (
        <div
          className="wb-ma-heatmap-wrap"
          style={{ position: 'relative' }}
          onMouseLeave={() => setHoveredHourly(null)}
        >
          <div className="wb-ma-hour-grid">
            {WEEKDAYS_FULL.map((dayLabel, dow) => (
              <div key={dayLabel} style={{ display: 'contents' }}>
                <span className="wb-ma-hour-row-label">{dayLabel}</span>
                {Array.from({ length: 24 }, (_, hour) => {
                  const cell = cellLookup.get(`${dow}-${hour}`) ?? {
                    dayOfWeek: dow,
                    hour,
                    calls: 0,
                    tokens: 0,
                    level: 0 as const,
                  }
                  const isHovered =
                    hoveredHourly?.dayOfWeek === dow && hoveredHourly?.hour === hour
                  return (
                    <span
                      key={`${dow}-${hour}`}
                      className="wb-ma-heat-cell"
                      data-level={cell.level}
                      data-hovered={isHovered ? 'true' : 'false'}
                      title={`${dayLabel} ${String(hour).padStart(2, '0')}:00 · ${
                        cell.calls === 0
                          ? '无活动'
                          : `${cell.calls} 次调用 · ${formatZhCompact(cell.tokens)} Token`
                      }`}
                      onMouseEnter={() => setHoveredHourly(cell)}
                    />
                  )
                })}
              </div>
            ))}
          </div>

          <div className="wb-ma-hour-axis">
            <span />
            {Array.from({ length: 24 }, (_, hour) => (
              <span key={hour} className="wb-ma-hour-tick">
                {hour % 3 === 0 ? String(hour).padStart(2, '0') : ''}
              </span>
            ))}
          </div>

          {hoveredHourly && (
            <div className="wb-ma-float-tooltip" role="status">
              {`${WEEKDAYS_FULL[hoveredHourly.dayOfWeek]} ${String(hoveredHourly.hour).padStart(2, '0')}:00 · ${
                hoveredHourly.calls === 0
                  ? '无活动'
                  : `${formatInteger(hoveredHourly.calls)} 次调用 · ${formatZhCompact(hoveredHourly.tokens)} Token`
              }`}
            </div>
          )}
        </div>
      ) : (
        <div
          className="wb-ma-heatmap-wrap"
          style={{ position: 'relative' }}
          onMouseLeave={() => setHoveredDay(null)}
        >
          <div
            className="wb-ma-cal-months"
            style={{ gridTemplateColumns: `32px repeat(${calWeeks}, minmax(10px, 1fr))` }}
          >
            <span />
            {Array.from({ length: calWeeks }, (_, weekIdx) => {
              const found = calendar.months.find((m) => m.weekIndex === weekIdx)
              return <span key={weekIdx}>{found ? found.label : ''}</span>
            })}
          </div>
          <div
            className="wb-ma-cal-grid"
            style={{ gridTemplateColumns: `32px repeat(${calWeeks}, minmax(10px, 1fr))` }}
          >
            {WEEKDAYS_FULL.map((dayLabel, dow) => (
              <div key={dayLabel} style={{ display: 'contents' }}>
                <span className="wb-ma-hour-row-label">
                  {dow === 1 ? '一' : dow === 3 ? '三' : dow === 5 ? '五' : ''}
                </span>
                {Array.from({ length: calWeeks }, (_, weekIdx) => {
                  const cell = calendar.cells.find(
                    (c) => c.weekIndex === weekIdx && c.dayOfWeek === dow,
                  )
                  const isHovered = cell !== undefined && hoveredDay?.date === cell.date
                  return (
                    <span
                      key={`${weekIdx}-${dow}`}
                      className="wb-ma-heat-cell"
                      data-level={cell?.level ?? 0}
                      data-hovered={isHovered ? 'true' : 'false'}
                      title={
                        cell
                          ? `${cell.date} · ${cell.calls === 0 ? '无活动' : `${cell.calls} 次调用 · ${formatZhCompact(cell.tokens)} Token`}`
                          : ''
                      }
                      onMouseEnter={() => {
                        if (cell) setHoveredDay(cell)
                      }}
                    />
                  )
                })}
              </div>
            ))}
          </div>

          {hoveredDay && (
            <div className="wb-ma-float-tooltip" role="status">
              {`${hoveredDay.date} · ${
                hoveredDay.calls === 0
                  ? '无活动'
                  : `${formatInteger(hoveredDay.calls)} 次调用 · ${formatZhCompact(hoveredDay.tokens)} Token`
              }`}
            </div>
          )}
        </div>
      )}

      <div className="wb-ma-heatmap-foot">
        <span>
          {'高峰时段 '}
          <strong style={{ color: 'var(--wb-text)' }}>{heatmap.peakWindowLabel}</strong>
          {` · ${formatInteger(heatmap.totalCalls)} 次调用`}
        </span>
        <span className="wb-ma-scale-legend">
          <span>少</span>
          {[0, 1, 2, 3, 4].map((lv) => (
            <span
              key={lv}
              className="wb-ma-heat-cell"
              data-level={lv}
              style={{ width: 10, height: 10 }}
            />
          ))}
          <span>多</span>
        </span>
      </div>
    </div>
  )
}

export const DONUT_PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#94a3b8'] as const

export interface DonutCardItem {
  readonly key: string
  readonly label: string
  readonly value: number
  readonly sharePercent: number
  readonly color?: string
}

export function DonutDistributionCard({
  title,
  centerTitle,
  centerValue,
  items,
  icon,
  toggleOptions,
  activeToggle,
  onToggleChange,
  activeFilterKey,
  onSelectKey,
  emptyLabel = '暂无数据',
  dataTestId,
}: {
  readonly title: string
  readonly centerTitle: string
  readonly centerValue: string
  readonly items: readonly DonutCardItem[]
  readonly icon: ReactElement
  readonly toggleOptions?: readonly { id: string; label: string }[]
  readonly activeToggle?: string
  readonly onToggleChange?: (id: string) => void
  readonly activeFilterKey?: string | null
  readonly onSelectKey?: (key: string) => void
  readonly emptyLabel?: string
  readonly dataTestId: string
}): ReactElement {
  const [hoverKey, setHoverKey] = useState<string | null>(null)

  // Collapse tail beyond top 4 into "其他" when there are >5 entries
  const visibleItems: DonutCardItem[] =
    items.length <= 5
      ? items.map((it, idx) => ({ ...it, color: it.color ?? DONUT_PALETTE[idx % DONUT_PALETTE.length] }))
      : [
          ...items.slice(0, 4).map((it, idx) => ({
            ...it,
            color: it.color ?? DONUT_PALETTE[idx % DONUT_PALETTE.length],
          })),
          {
            key: '__other__',
            label: '其他',
            value: items.slice(4).reduce((sum, it) => sum + it.value, 0),
            sharePercent: Number(
              items
                .slice(4)
                .reduce((sum, it) => sum + it.sharePercent, 0)
                .toFixed(1),
            ),
            color: '#94a3b8',
          },
        ]

  const positiveItems = visibleItems.filter((it) => it.value > 0)
  const totalValue = positiveItems.reduce((sum, it) => sum + it.value, 0)

  const size = 132
  const cx = size / 2
  const cy = size / 2
  const radius = 47
  const strokeWidth = 17
  const circumference = 2 * Math.PI * radius
  const gapPx = positiveItems.length > 1 ? 2.5 : 0

  let cumulativeFraction = 0
  const arcs = positiveItems.map((it) => {
    const fraction = totalValue > 0 ? it.value / totalValue : 0
    const rawLen = fraction * circumference
    const dashLen = Math.max(0, rawLen - gapPx)
    const offset = -cumulativeFraction * circumference
    cumulativeFraction += fraction
    return { ...it, dashLen, offset }
  })

  return (
    <div className="wb-card wb-ma-panel" data-wb-ma-chart={dataTestId}>
      <div className="wb-ma-card-head">
        <div className="wb-ma-card-title-row">
          <span style={{ color: 'var(--wb-text-muted)', display: 'inline-flex' }}>{icon}</span>
          <h3 className="wb-ma-card-title">{title}</h3>
        </div>
        {toggleOptions && toggleOptions.length > 0 && onToggleChange && (
          <div className="wb-ma-pills" role="group" aria-label={title}>
            {toggleOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className="wb-ma-pill"
                data-active={activeToggle === opt.id ? 'true' : 'false'}
                onClick={() => onToggleChange(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {visibleItems.length === 0 ? (
        <div className="wb-ma-empty-inline">{emptyLabel}</div>
      ) : (
        <div className="wb-ma-donut-body">
          <div className="wb-ma-donut-svg-wrap">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
              <circle
                cx={cx}
                cy={cy}
                r={radius}
                fill="none"
                stroke="var(--wb-surface-muted)"
                strokeWidth={strokeWidth}
              />
              {arcs.map((arc) => {
                const isSelected = activeFilterKey === arc.key
                const isDimmed =
                  (hoverKey !== null && hoverKey !== arc.key) ||
                  (activeFilterKey != null && !isSelected)
                return (
                  <circle
                    key={arc.key}
                    cx={cx}
                    cy={cy}
                    r={radius}
                    fill="none"
                    stroke={arc.color}
                    strokeWidth={isSelected || hoverKey === arc.key ? strokeWidth + 2 : strokeWidth}
                    strokeDasharray={`${arc.dashLen} ${circumference}`}
                    strokeDashoffset={arc.offset}
                    transform={`rotate(-90 ${cx} ${cy})`}
                    style={{
                      opacity: isDimmed ? 0.35 : 1,
                      transition: 'opacity 140ms ease, stroke-width 140ms ease',
                      cursor: onSelectKey && arc.key !== '__other__' ? 'pointer' : 'default',
                    }}
                    onMouseEnter={() => setHoverKey(arc.key)}
                    onMouseLeave={() => setHoverKey(null)}
                    onClick={() => {
                      if (onSelectKey && arc.key !== '__other__') {
                        onSelectKey(arc.key)
                      }
                    }}
                  >
                    <title>{`${arc.label}: ${formatZhCompact(arc.value)} (${arc.sharePercent}%)`}</title>
                  </circle>
                )
              })}
            </svg>
            <div className="wb-ma-donut-center">
              <span className="wb-ma-donut-center-label">{centerTitle}</span>
              <strong className="wb-ma-donut-center-val">{centerValue}</strong>
            </div>
          </div>

          <div className="wb-ma-donut-legend">
            {visibleItems.map((item) => {
              const isSelected = activeFilterKey === item.key
              const clickable = Boolean(onSelectKey && item.key !== '__other__')
              return (
                <div
                  key={item.key}
                  className="wb-ma-legend-row"
                  data-selected={isSelected ? 'true' : 'false'}
                  data-clickable={clickable ? 'true' : 'false'}
                  onMouseEnter={() => setHoverKey(item.key)}
                  onMouseLeave={() => setHoverKey(null)}
                  onClick={() => {
                    if (clickable && onSelectKey) {
                      onSelectKey(item.key)
                    }
                  }}
                >
                  <span className="wb-ma-legend-dot" style={{ background: item.color }} />
                  <span className="wb-ma-legend-name" title={item.label}>
                    {item.label}
                  </span>
                  <span className="wb-ma-legend-val">{formatZhCompact(item.value)}</span>
                  <strong className="wb-ma-legend-pct">{`${item.sharePercent}%`}</strong>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
