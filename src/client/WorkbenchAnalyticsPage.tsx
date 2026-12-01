import { useEffect, useState, type ReactElement } from 'react'
import type {
  WorkbenchAnalyticsSummary,
  WorkbenchTabId,
  WorkbenchTimeRange,
} from '../types.js'

export interface WorkbenchClientTransport {
  getSummary(range: WorkbenchTimeRange): Promise<WorkbenchAnalyticsSummary>
}

export function createHttpWorkbenchTransport(): WorkbenchClientTransport {
  return {
    async getSummary(range) {
      const response = await fetch(
        `/plugins/workbench-analytics/summary?range=${encodeURIComponent(range)}`,
        { credentials: 'same-origin' },
      )
      const payload = (await response.json()) as {
        summary?: WorkbenchAnalyticsSummary
        error?: string
      }
      if (!response.ok || !payload.summary) {
        throw new Error(payload.error || `Failed to load workbench analytics (${response.status})`)
      }
      return payload.summary
    },
  }
}

export interface WorkbenchAnalyticsPageProps {
  readonly transport?: WorkbenchClientTransport
  readonly initialSummary?: WorkbenchAnalyticsSummary
  readonly onOpenSession?: (sessionId: string) => void
  readonly onCreateSession?: () => void
}

const TABS: readonly { id: WorkbenchTabId; label: string }[] = [
  { id: 'overview', label: '数据总览' },
  { id: 'models', label: '模型分析' },
  { id: 'todos', label: '我的待办' },
  { id: 'projects', label: '项目 / 专项' },
  { id: 'inbox', label: '收件箱' },
]

const RANGES: readonly { id: WorkbenchTimeRange; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: '30d', label: '30日' },
  { id: '7d', label: '7日' },
]

function statusLabel(status: 'pending' | 'in_progress' | 'completed'): string {
  if (status === 'completed') return '已完成'
  if (status === 'in_progress') return '推进中'
  return '待处理'
}

function WorkloadSparkline({
  points,
}: {
  readonly points: WorkbenchAnalyticsSummary['workload7d']
}): ReactElement {
  const width = 260
  const height = 84
  const padX = 10
  const padY = 10
  const max = Math.max(1, ...points.map((p) => p.count))
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0

  const coords = points.map((p, idx) => {
    const x = padX + idx * stepX
    const y = height - padY - (p.count / max) * (height - padY * 2)
    return { x, y, ...p }
  })

  const linePath = coords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ')
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${height - padY} L ${coords[0]!.x.toFixed(1)} ${height - padY} Z`
      : ''

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 96, display: 'block' }}>
        {areaPath && <path d={areaPath} fill="var(--wb-accent-soft)" />}
        {linePath && (
          <path d={linePath} fill="none" stroke="var(--wb-accent)" strokeWidth="2.2" strokeLinecap="round" />
        )}
        {coords.map((c) => (
          <circle key={c.date} cx={c.x} cy={c.y} r="3" fill="var(--wb-accent)">
            <title>{`${c.date} (周${c.label}): ${c.count} 线程`}</title>
          </circle>
        ))}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--wb-text-muted)' }}>
        {points.map((p) => (
          <span key={p.date}>{p.label}</span>
        ))}
      </div>
    </div>
  )
}

function RhythmRing({
  rhythm,
}: {
  readonly rhythm: WorkbenchAnalyticsSummary['weeklyRhythm']
}): ReactElement {
  const radius = 32
  const circumference = 2 * Math.PI * radius
  const clamped = Math.max(0, Math.min(100, rhythm.rhythmIndex))
  const dashOffset = circumference * (1 - clamped / 100)

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
      <svg width="82" height="82" viewBox="0 0 82 82">
        <circle
          cx="41"
          cy="41"
          r={radius}
          fill="none"
          stroke="var(--wb-surface-muted)"
          strokeWidth="8"
        />
        <circle
          cx="41"
          cy="41"
          r={radius}
          fill="none"
          stroke="var(--wb-accent)"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform="rotate(-90 41 41)"
        />
        <text
          x="41"
          y="45"
          textAnchor="middle"
          fill="var(--wb-text)"
          fontSize="14"
          fontWeight="600"
        >
          {`${clamped}%`}
        </text>
      </svg>
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr auto', gap: '6px 12px', fontSize: 12 }}>
        <span style={{ color: 'var(--wb-text-muted)' }}>完成率</span>
        <strong>{`${rhythm.completionRate}%`}</strong>
        <span style={{ color: 'var(--wb-text-muted)' }}>推进中</span>
        <strong>{rhythm.inProgressCount}</strong>
        <span style={{ color: 'var(--wb-text-muted)' }}>节奏指数</span>
        <strong>{`${clamped}%`}</strong>
      </div>
    </div>
  )
}

export function WorkbenchAnalyticsPage({
  transport,
  initialSummary,
  onOpenSession,
  onCreateSession,
}: WorkbenchAnalyticsPageProps): ReactElement {
  const [client] = useState<WorkbenchClientTransport>(
    () => transport ?? createHttpWorkbenchTransport(),
  )
  const [tab, setTab] = useState<WorkbenchTabId>('overview')
  const [range, setRange] = useState<WorkbenchTimeRange>(initialSummary?.range ?? 'all')
  const [summary, setSummary] = useState<WorkbenchAnalyticsSummary | null>(initialSummary ?? null)
  const [error, setError] = useState<string | null>(null)
  const [showMethodInfo, setShowMethodInfo] = useState(false)

  useEffect(() => {
    if (initialSummary && initialSummary.range === range) return
    let cancelled = false
    setError(null)
    void client
      .getSummary(range)
      .then((next) => {
        if (!cancelled) setSummary(next)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [client, initialSummary, range])

  const kpis = summary?.kpis

  return (
    <section className="wb-root" data-wb-dashboard="true">
      <header className="wb-topbar">
        <nav className="wb-tabs" aria-label="工作台视图">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              className="wb-tab"
              data-wb-tab={item.id}
              data-active={tab === item.id ? 'true' : 'false'}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="wb-controls">
          <div className="wb-segmented" role="group" aria-label="时间范围">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                className="wb-range-btn"
                data-wb-range={r.id}
                data-active={range === r.id ? 'true' : 'false'}
                onClick={() => setRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="wb-new-btn"
            aria-label="新建会话"
            title="新建会话"
            onClick={onCreateSession}
          >
            +
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" style={{ margin: '12px 24px 0', padding: '10px 12px', borderRadius: 8, background: 'rgba(220,38,38,0.1)', color: '#dc2626' }}>
          {error}
        </div>
      )}

      {tab === 'overview' && (
        <div className="wb-body">
          <div className="wb-main-col">
            <div className="wb-kpi-grid">
              <div className="wb-card">
                <div className="wb-kpi-label">TaskThreads</div>
                <div className="wb-kpi-value">{kpis?.taskThreads ?? 0}</div>
              </div>
              <div className="wb-card">
                <div className="wb-kpi-label">消息</div>
                <div className="wb-kpi-value">{kpis?.messages ?? 0}</div>
              </div>
              <div className="wb-card">
                <div className="wb-kpi-label">总 Tokens</div>
                <div className="wb-kpi-value">{kpis?.totalTokens ?? 0}</div>
              </div>
              <div className="wb-card">
                <div className="wb-kpi-label">活跃天数</div>
                <div className="wb-kpi-value">{kpis?.activeDays ?? 0}</div>
              </div>
              <div className="wb-card">
                <div className="wb-kpi-label">待处理</div>
                <div className="wb-kpi-value">{kpis?.pendingCount ?? 0}</div>
              </div>
              <div className="wb-card">
                <div className="wb-kpi-label">推进中专项</div>
                <div className="wb-kpi-value">{kpis?.activeProjects ?? 0}</div>
              </div>
              <div className="wb-card">
                <div className="wb-kpi-label">已归档产物</div>
                <div className="wb-kpi-value">{kpis?.archivedArtifacts ?? 0}</div>
              </div>
              <div className="wb-card" title={kpis?.topModel ?? '—'}>
                <div className="wb-kpi-label">最常用模型</div>
                <div className="wb-kpi-value" style={{ fontSize: 15 }}>
                  {kpis?.topModel ?? '—'}
                </div>
              </div>
            </div>

            <div className="wb-card">
              <div className="wb-heatmap-months">
                <span />
                {Array.from({ length: 52 }, (_, weekIdx) => {
                  const found = summary?.heatmap.months.find((m) => m.weekIndex === weekIdx)
                  return <span key={weekIdx}>{found ? found.label : ''}</span>
                })}
              </div>
              <div className="wb-heatmap-grid">
                {[0, 1, 2, 3, 4, 5, 6].map((dow) => (
                  <div key={dow} style={{ display: 'contents' }}>
                    <span className="wb-heatmap-day-label">
                      {dow === 1 ? 'Mon' : dow === 3 ? 'Wed' : dow === 5 ? 'Fri' : ''}
                    </span>
                    {Array.from({ length: 52 }, (_, weekIdx) => {
                      const cell = summary?.heatmap.cells.find(
                        (c) => c.weekIndex === weekIdx && c.dayOfWeek === dow,
                      )
                      return (
                        <span
                          key={`${weekIdx}-${dow}`}
                          className="wb-heat-cell"
                          data-level={cell?.level ?? 0}
                          title={cell ? `${cell.date}: ${cell.count} 线程 · ${cell.tokens} tokens` : ''}
                        />
                      )
                    })}
                  </div>
                ))}
              </div>
              <div className="wb-heatmap-footer">
                <button
                  type="button"
                  className="wb-link-btn"
                  onClick={() => setShowMethodInfo((prev) => !prev)}
                >
                  了解我们如何统计贡献
                </button>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span>Less</span>
                  {[0, 1, 2, 3, 4].map((lv) => (
                    <span
                      key={lv}
                      className="wb-heat-cell"
                      data-level={lv}
                      style={{ width: 11, height: 11 }}
                    />
                  ))}
                  <span>More</span>
                </span>
              </div>
              {showMethodInfo && (
                <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--wb-text-muted)' }}>
                  统计来源为本地 DSH_HOME/sessions/ 下的真实会话事件与 Token 消耗记录，按自然日汇总最近 52 周活跃度。
                </p>
              )}
            </div>

            <div className="wb-card">
              <h3 className="wb-section-title">最近 TaskThreads</h3>
              <div className="wb-table-wrap">
                <table className="wb-table">
                  <colgroup>
                    <col style={{ width: '92px' }} />
                    <col style={{ width: '32%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '22%' }} />
                    <col style={{ width: '80px' }} />
                    <col style={{ width: '80px' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>状态</th>
                      <th>TaskThread</th>
                      <th>专项</th>
                      <th>模型</th>
                      <th>Tokens</th>
                      <th>Artifacts</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(summary?.recentThreads ?? []).map((row) => (
                      <tr key={row.id} onClick={() => onOpenSession?.(row.id)}>
                        <td>
                          <span className="wb-status-pill">
                            <span className="wb-dot" data-status={row.status} />
                            <span>{statusLabel(row.status)}</span>
                          </span>
                        </td>
                        <td title={`${row.title} (${row.id})`}>
                          <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {row.title}
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--wb-text-muted)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {row.id}
                          </div>
                        </td>
                        <td title={row.project}>{row.project}</td>
                        <td title={row.model}>{row.model}</td>
                        <td>{row.totalTokens}</td>
                        <td>{row.artifactCount}</td>
                      </tr>
                    ))}
                    {(summary?.recentThreads.length ?? 0) === 0 && (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', color: 'var(--wb-text-muted)', padding: '20px 10px' }}>
                          当前时间范围内暂无 TaskThread 记录
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <aside className="wb-insight-col">
            <div className="wb-card">
              <h3 className="wb-section-title">7 日工作负荷趋势</h3>
              <WorkloadSparkline points={summary?.workload7d ?? []} />
            </div>

            <div className="wb-card">
              <h3 className="wb-section-title">本周节奏</h3>
              <RhythmRing
                rhythm={
                  summary?.weeklyRhythm ?? {
                    completionRate: 0,
                    inProgressCount: 0,
                    rhythmIndex: 0,
                  }
                }
              />
            </div>

            <div className="wb-card">
              <h3 className="wb-section-title">AI 整理建议</h3>
              <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12, color: 'var(--wb-text-muted)' }}>
                {(summary?.aiSuggestions ?? []).map((item) => (
                  <li key={item.id}>
                    {item.sessionId ? (
                      <button
                        type="button"
                        className="wb-link-btn"
                        style={{ textAlign: 'left', color: 'var(--wb-text)' }}
                        onClick={() => onOpenSession?.(item.sessionId!)}
                      >
                        {item.text}
                      </button>
                    ) : (
                      <span>{item.text}</span>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          </aside>
        </div>
      )}

      {tab === 'models' && (
        <div className="wb-subpanel" data-wb-panel="models">
          {(summary?.models ?? []).map((item) => (
            <div key={item.model} className="wb-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong>{item.model}</strong>
                <span style={{ color: 'var(--wb-text-muted)', fontSize: 12 }}>
                  {`${item.threadCount} 线程 · ${item.messageCount} 消息 · ${item.totalTokens} Tokens (${item.sharePercent}%)`}
                </span>
              </div>
              <div className="wb-bar-track">
                <div className="wb-bar-fill" style={{ width: `${item.sharePercent}%` }} />
              </div>
            </div>
          ))}
          {(summary?.models.length ?? 0) === 0 && (
            <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
              暂无模型使用统计
            </div>
          )}
        </div>
      )}

      {tab === 'todos' && (
        <div className="wb-subpanel" data-wb-panel="todos">
          {(summary?.todos ?? []).map((row) => (
            <div
              key={row.id}
              className="wb-card"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
              onClick={() => onOpenSession?.(row.id)}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{row.title}</div>
                <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                  {`${row.project} · ${row.model} · ${statusLabel(row.status)}`}
                </div>
              </div>
              <span className="wb-link-btn">继续推进 →</span>
            </div>
          ))}
          {(summary?.todos.length ?? 0) === 0 && (
            <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
              当前没有待办 TaskThread
            </div>
          )}
        </div>
      )}

      {tab === 'projects' && (
        <div className="wb-subpanel" data-wb-panel="projects">
          {(summary?.projects ?? []).map((proj) => (
            <div key={proj.project} className="wb-card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 600 }}>{proj.project}</div>
                <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                  {`${proj.threadCount} 线程 · 待处理 ${proj.pendingCount} · 已完成 ${proj.completedCount}`}
                </div>
              </div>
              <strong>{`${proj.totalTokens} Tokens`}</strong>
            </div>
          ))}
          {(summary?.projects.length ?? 0) === 0 && (
            <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
              暂无项目 / 专项数据
            </div>
          )}
        </div>
      )}

      {tab === 'inbox' && (
        <div className="wb-subpanel" data-wb-panel="inbox">
          {(summary?.inbox ?? []).map((entry) => (
            <div
              key={entry.id}
              className="wb-card"
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
              onClick={() => onOpenSession?.(entry.sessionId)}
            >
              <div>
                <div style={{ fontWeight: 600 }}>{entry.title}</div>
                <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>{entry.detail}</div>
              </div>
              <span className="wb-link-btn">查看 →</span>
            </div>
          ))}
          {(summary?.inbox.length ?? 0) === 0 && (
            <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
              收件箱暂无待处理通知
            </div>
          )}
        </div>
      )}
    </section>
  )
}
