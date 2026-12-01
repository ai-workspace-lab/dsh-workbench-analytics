import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type {
  GitHubSyncDataResponse,
  TaskBoardCreateInput,
  TaskBoardListResponse,
  TaskBoardUpdateInput,
  WorkbenchAnalyticsSummary,
  WorkbenchTabId,
  WorkbenchTimeRange,
} from '../types.js'
import { ProjectsTab } from './ProjectsTab.js'
import { TaskBoardTab } from './TaskBoardTab.js'
import { TodosTab } from './TodosTab.js'
import { createHttpWorkbenchTransport, type WorkbenchClientTransport } from './transport.js'

export type { WorkbenchClientTransport }
export { createHttpWorkbenchTransport }

export interface WorkbenchAnalyticsPageProps {
  readonly transport?: WorkbenchClientTransport
  readonly initialSummary?: WorkbenchAnalyticsSummary
  readonly initialBoard?: TaskBoardListResponse
  readonly initialGitHub?: GitHubSyncDataResponse
  readonly initialTab?: WorkbenchTabId
  readonly externalTabSignal?: { readonly tab: WorkbenchTabId; readonly seq: number }
  readonly onOpenSession?: (sessionId: string) => void
  readonly onCreateSession?: () => void
  readonly onStartPrompt?: (prompt: string) => void
}

const TABS: readonly { id: WorkbenchTabId; label: string }[] = [
  { id: 'overview', label: '数据总览' },
  { id: 'models', label: '模型分析' },
  { id: 'todos', label: '我的待办' },
  { id: 'projects', label: '项目 / 专项' },
  { id: 'board', label: '任务看板' },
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

function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${Math.round(value / 1_000)}K`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function buildSmoothCurvePath(coords: readonly { x: number; y: number }[]): string {
  if (coords.length === 0) return ''
  if (coords.length === 1) return `M ${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`
  let d = `M ${coords[0]!.x.toFixed(1)} ${coords[0]!.y.toFixed(1)}`
  for (let i = 0; i < coords.length - 1; i += 1) {
    const curr = coords[i]!
    const next = coords[i + 1]!
    const midX = ((curr.x + next.x) / 2).toFixed(1)
    d += ` C ${midX} ${curr.y.toFixed(1)}, ${midX} ${next.y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`
  }
  return d
}

function WorkloadSparkline({
  points,
}: {
  readonly points: WorkbenchAnalyticsSummary['workload7d']
}): ReactElement {
  const width = 256
  const height = 96
  const padX = 10
  const padY = 12
  const max = Math.max(1, ...points.map((p) => p.count))
  const stepX = points.length > 1 ? (width - padX * 2) / (points.length - 1) : 0

  const coords = points.map((p, idx) => {
    const x = padX + idx * stepX
    const y = height - padY - (p.count / max) * (height - padY * 2)
    return { x, y, ...p }
  })

  const linePath = buildSmoothCurvePath(coords)
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${height - padY} L ${coords[0]!.x.toFixed(1)} ${height - padY} Z`
      : ''

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 102, display: 'block' }}>
        <defs>
          <linearGradient id="wb-trend-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--wb-accent)" stopOpacity="0.24" />
            <stop offset="100%" stopColor="var(--wb-accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="var(--wb-border)"
          strokeWidth="1"
        />
        {areaPath && <path d={areaPath} fill="url(#wb-trend-grad)" />}
        {linePath && (
          <path d={linePath} fill="none" stroke="var(--wb-accent)" strokeWidth="2.2" strokeLinecap="round" />
        )}
        {coords.map((c) => (
          <circle key={c.date} cx={c.x} cy={c.y} r="3" fill="var(--wb-accent)">
            <title>{`${c.date} (周${c.label}): ${c.count} 线程 · ${c.tokens} tokens`}</title>
          </circle>
        ))}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 6px 0', fontSize: 11, color: 'var(--wb-text-muted)' }}>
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
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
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
          y="46"
          textAnchor="middle"
          fill="var(--wb-text)"
          fontSize="14"
          fontWeight="600"
        >
          {`${clamped}%`}
        </text>
      </svg>
      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '1fr auto', gap: '7px 10px', fontSize: 12 }}>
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
  initialBoard,
  initialGitHub,
  initialTab = 'overview',
  externalTabSignal,
  onOpenSession,
  onCreateSession,
  onStartPrompt,
}: WorkbenchAnalyticsPageProps): ReactElement {
  const [client] = useState<WorkbenchClientTransport>(
    () => transport ?? createHttpWorkbenchTransport(),
  )
  const [tab, setTab] = useState<WorkbenchTabId>(initialTab)
  const [range, setRange] = useState<WorkbenchTimeRange>(initialSummary?.range ?? 'all')
  const [summary, setSummary] = useState<WorkbenchAnalyticsSummary | null>(initialSummary ?? null)
  const [error, setError] = useState<string | null>(null)
  const [showMethodInfo, setShowMethodInfo] = useState(false)
  const [insightOpen, setInsightOpen] = useState(true)

  const [board, setBoard] = useState<TaskBoardListResponse | null>(initialBoard ?? null)
  const [boardLoading, setBoardLoading] = useState(false)
  const [boardError, setBoardError] = useState<string | null>(null)
  const [includeArchived, setIncludeArchived] = useState(false)

  const [githubData, setGithubData] = useState<GitHubSyncDataResponse | null>(initialGitHub ?? null)
  const [selectedOrg, setSelectedOrg] = useState('')
  const [syncingGitHub, setSyncingGitHub] = useState(false)
  const [githubSyncError, setGithubSyncError] = useState<string | null>(null)

  useEffect(() => {
    if (externalTabSignal) {
      setTab(externalTabSignal.tab)
    }
  }, [externalTabSignal])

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

  const loadBoard = useCallback(
    async (withArchived = includeArchived) => {
      if (!client.listBoardTasks) return
      setBoardLoading(true)
      setBoardError(null)
      try {
        const next = await client.listBoardTasks({ includeArchived: withArchived })
        setBoard(next)
      } catch (err: unknown) {
        setBoardError(err instanceof Error ? err.message : String(err))
      } finally {
        setBoardLoading(false)
      }
    },
    [client, includeArchived],
  )

  const loadGitHubData = useCallback(async () => {
    if (!client.getGitHubData) return
    try {
      const next = await client.getGitHubData()
      setGithubData(next)
    } catch (err: unknown) {
      setGithubSyncError(err instanceof Error ? err.message : String(err))
    }
  }, [client])

  useEffect(() => {
    if (!initialBoard) void loadBoard(includeArchived)
    if (!initialGitHub) void loadGitHubData()
  }, [initialBoard, initialGitHub, loadBoard, loadGitHubData, includeArchived])

  const handleCreateTask = async (input: TaskBoardCreateInput): Promise<void> => {
    if (!client.createBoardTask) throw new Error('Task board creation unavailable')
    await client.createBoardTask(input)
    await loadBoard()
  }

  const handleUpdateTask = async (input: TaskBoardUpdateInput): Promise<void> => {
    if (!client.updateBoardTask) throw new Error('Task board update unavailable')
    await client.updateBoardTask(input)
    await loadBoard()
  }

  const handleDeleteTask = async (id: string): Promise<void> => {
    if (!client.deleteBoardTask) throw new Error('Task board delete unavailable')
    await client.deleteBoardTask(id)
    await loadBoard()
  }

  const handleSyncGitHub = async (): Promise<void> => {
    if (!client.syncGitHub) return
    setSyncingGitHub(true)
    setGithubSyncError(null)
    try {
      const next = await client.syncGitHub(selectedOrg ? { orgs: [selectedOrg] } : {})
      setGithubData(next)
    } catch (err: unknown) {
      setGithubSyncError(err instanceof Error ? err.message : String(err))
    } finally {
      setSyncingGitHub(false)
    }
  }

  const handleSyncGitHubToBoard = async (): Promise<string | void> => {
    if (!client.syncBoardFromGitHub) {
      await handleSyncGitHub()
      return
    }
    setSyncingGitHub(true)
    setGithubSyncError(null)
    try {
      const res = await client.syncBoardFromGitHub(
        selectedOrg ? { orgs: [selectedOrg] } : {},
      )
      setBoard(res.board)
      setGithubData(res.github)
      return `已从 GitHub 同步并导入 ${res.imported} 项、更新 ${res.updated} 项到任务看板`
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setGithubSyncError(msg)
      throw err
    } finally {
      setSyncingGitHub(false)
    }
  }

  const kpis = summary?.kpis
  const githubStatus = githubData?.status ?? null
  const githubSnapshot = githubData?.snapshot ?? null
  const recentGithubIssues = (githubSnapshot?.issues ?? [])
    .filter((i) => i.state === 'open')
    .slice(0, 8)
  const activeBoardCount = (board?.counts.todo ?? 0) + (board?.counts.in_progress ?? 0)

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
              {item.id === 'board' && activeBoardCount > 0 && (
                <span style={{ marginLeft: 5, fontSize: 11, color: 'var(--wb-accent)' }}>
                  {activeBoardCount}
                </span>
              )}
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
          <button
            type="button"
            className="wb-insight-toggle"
            aria-label={insightOpen ? '收起工作洞察' : '展开工作洞察'}
            aria-expanded={insightOpen}
            title="工作洞察"
            onClick={() => setInsightOpen((prev) => !prev)}
          >
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="1.75" y="2.5" width="12.5" height="11" rx="2" />
              <path d="M10.5 2.5v11" />
            </svg>
          </button>
        </div>
      </header>

      <div className="wb-workspace-split">
        <div className="wb-main-scroll">
          {error && (
            <div role="alert" style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(220,38,38,0.1)', color: '#dc2626' }}>
              {error}
            </div>
          )}

          {tab === 'overview' && (
            <>
              <div className="wb-kpi-grid">
                <div className="wb-card">
                  <div className="wb-kpi-label">TaskThreads</div>
                  <div className="wb-kpi-value">{kpis?.taskThreads ?? 0}</div>
                </div>
                <div className="wb-card">
                  <div className="wb-kpi-label">消息</div>
                  <div className="wb-kpi-value">{kpis?.messages ?? 0}</div>
                </div>
                <div className="wb-card" title={`${kpis?.totalTokens ?? 0} tokens`}>
                  <div className="wb-kpi-label">总 Tokens</div>
                  <div className="wb-kpi-value">{formatCompactTokens(kpis?.totalTokens ?? 0)}</div>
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
                    统计来源为本地 DSH_HOME/sessions/ 下的真实会话事件与 Token 消耗记录（含 zstd 多帧日志），按自然日汇总最近 52 周活跃度。
                  </p>
                )}
              </div>

              <div className="wb-card">
                <h3 className="wb-section-title">最近 TaskThreads</h3>
                <div className="wb-table-wrap">
                  <table className="wb-table">
                    <colgroup>
                      <col style={{ width: '92px' }} />
                      <col style={{ width: '31%' }} />
                      <col style={{ width: '19%' }} />
                      <col style={{ width: '24%' }} />
                      <col style={{ width: '84px' }} />
                      <col style={{ width: '76px' }} />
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
                          <td title={`${row.totalTokens} tokens`}>{formatCompactTokens(row.totalTokens)}</td>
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
            </>
          )}

          {tab === 'models' && (
            <div data-wb-panel="models" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {(summary?.models ?? []).map((item) => (
                <div key={item.model} className="wb-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{item.model}</strong>
                    <span style={{ color: 'var(--wb-text-muted)', fontSize: 12 }}>
                      {`${item.threadCount} 线程 · ${item.messageCount} 消息 · ${formatCompactTokens(item.totalTokens)} Tokens (${item.sharePercent}%)`}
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
            <TodosTab
              localTodos={summary?.todos ?? []}
              githubStatus={githubStatus}
              githubSnapshot={githubSnapshot}
              selectedOrg={selectedOrg}
              syncingGitHub={syncingGitHub}
              syncError={githubSyncError}
              onSelectOrg={setSelectedOrg}
              onSyncGitHub={() => void handleSyncGitHub()}
              onOpenSession={onOpenSession}
              onStartPrompt={onStartPrompt}
            />
          )}

          {tab === 'projects' && (
            <ProjectsTab
              localProjects={summary?.projects ?? []}
              githubStatus={githubStatus}
              githubSnapshot={githubSnapshot}
              selectedOrg={selectedOrg}
              syncingGitHub={syncingGitHub}
              syncError={githubSyncError}
              onSelectOrg={setSelectedOrg}
              onSyncGitHub={() => void handleSyncGitHub()}
              onStartPrompt={onStartPrompt}
            />
          )}

          {tab === 'board' && (
            <TaskBoardTab
              board={board}
              loading={boardLoading}
              error={boardError}
              includeArchived={includeArchived}
              githubStatus={githubStatus}
              githubSnapshot={githubSnapshot}
              selectedOrg={selectedOrg}
              syncingGitHub={syncingGitHub}
              syncError={githubSyncError}
              onToggleArchived={() => setIncludeArchived((prev) => !prev)}
              onRefresh={() => void loadBoard()}
              onCreateTask={handleCreateTask}
              onUpdateTask={handleUpdateTask}
              onDeleteTask={handleDeleteTask}
              onSelectOrg={setSelectedOrg}
              onSyncGitHubToBoard={handleSyncGitHubToBoard}
              onStartPrompt={onStartPrompt}
            />
          )}

          {tab === 'inbox' && (
            <div data-wb-panel="inbox" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
              {recentGithubIssues.map((issue) => (
                <div
                  key={`inbox-gh-${issue.repoFullName}#${issue.number}`}
                  className="wb-card"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{`[GitHub] ${issue.repoFullName}#${issue.number} · ${issue.title}`}</div>
                    <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                      {`${issue.kind === 'pull_request' ? 'PR' : 'Issue'} · @${issue.author}`}
                    </div>
                  </div>
                  {onStartPrompt && (
                    <button
                      type="button"
                      className="wb-btn"
                      onClick={() =>
                        onStartPrompt(
                          `请跟进处理 GitHub ${issue.repoFullName}#${issue.number}：「${issue.title}」(${issue.htmlUrl})`,
                        )
                      }
                    >
                      打开处理
                    </button>
                  )}
                </div>
              ))}
              {(summary?.inbox.length ?? 0) === 0 && recentGithubIssues.length === 0 && (
                <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
                  收件箱暂无待处理通知
                </div>
              )}
            </div>
          )}
        </div>

        {insightOpen && (
          <aside className="wb-insight-pane" aria-label="工作洞察">
            <h2 style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 600 }}>工作洞察</h2>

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
              <h3 className="wb-section-title">任务看板与 GitHub 连接</h3>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '7px 10px', fontSize: 12 }}>
                <span style={{ color: 'var(--wb-text-muted)' }}>看板待办 / 进行中</span>
                <button type="button" className="wb-link-btn" onClick={() => setTab('board')}>
                  {`${board?.counts.todo ?? 0} / ${board?.counts.in_progress ?? 0}`}
                </button>
                <span style={{ color: 'var(--wb-text-muted)' }}>GitHub 组织 / 仓库</span>
                <button type="button" className="wb-link-btn" onClick={() => setTab('projects')}>
                  {`${githubStatus?.counts.organizations ?? 0} / ${githubStatus?.counts.repos ?? 0}`}
                </button>
                <span style={{ color: 'var(--wb-text-muted)' }}>GitHub 开放 Issue</span>
                <button type="button" className="wb-link-btn" onClick={() => setTab('todos')}>
                  {`${githubStatus?.counts.openTasks ?? 0} 项`}
                </button>
              </div>
            </div>

            <div className="wb-card">
              <h3 className="wb-section-title">AI 整理建议</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {(summary?.aiSuggestions ?? []).map((item, idx) => (
                  <div key={item.id} className="wb-suggestion-item">
                    <span className="wb-suggestion-badge">{idx + 1}</span>
                    {item.sessionId ? (
                      <button
                        type="button"
                        className="wb-link-btn"
                        style={{ textAlign: 'left', color: 'var(--wb-text)', lineHeight: 1.45 }}
                        onClick={() => onOpenSession?.(item.sessionId!)}
                      >
                        {item.text}
                      </button>
                    ) : (
                      <span>{item.text}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </aside>
        )}
      </div>
    </section>
  )
}
