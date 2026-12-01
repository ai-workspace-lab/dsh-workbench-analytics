import { useMemo, useState, type ReactElement } from 'react'
import type {
  WorkbenchScheduleCreateInput,
  WorkbenchScheduleItem,
  WorkbenchScheduleListResponse,
  WorkbenchScheduleStatus,
  WorkbenchScheduleTiming,
  WorkbenchScheduleUpdateInput,
} from '../types.js'

export interface SchedulesTabProps {
  readonly data: WorkbenchScheduleListResponse | null
  readonly loading: boolean
  readonly error: string | null
  readonly onRefresh: () => void
  readonly onCreate: (input: WorkbenchScheduleCreateInput) => Promise<void>
  readonly onUpdate: (input: WorkbenchScheduleUpdateInput) => Promise<void>
  readonly onRun: (id: string) => Promise<void>
  readonly onDelete: (id: string, expectedUpdatedAt?: string | null) => Promise<void>
  readonly onClearEnded: () => Promise<void>
  readonly onOpenSession?: (sessionId: string) => void
}

type StatusFilter = 'all' | WorkbenchScheduleStatus
type TimingMode = 'every' | 'daily' | 'weekly' | 'cron' | 'after'

const WEEKDAYS: readonly { readonly value: number; readonly label: string }[] = [
  { value: 1, label: '一' },
  { value: 2, label: '二' },
  { value: 3, label: '三' },
  { value: 4, label: '四' },
  { value: 5, label: '五' },
  { value: 6, label: '六' },
  { value: 7, label: '日' },
]

function scheduleStatusLabel(status: WorkbenchScheduleStatus): string {
  if (status === 'active') return '运行中'
  if (status === 'paused') return '已暂停'
  return '已结束'
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—'
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function defaultTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
  } catch {
    return 'Asia/Shanghai'
  }
}

export function SchedulesTab({
  data,
  loading,
  error,
  onRefresh,
  onCreate,
  onUpdate,
  onRun,
  onDelete,
  onClearEnded,
  onOpenSession,
}: SchedulesTabProps): ReactElement {
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)

  const [title, setTitle] = useState('')
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<TimingMode>('daily')
  const [everyMinutes, setEveryMinutes] = useState('30')
  const [afterMinutes, setAfterMinutes] = useState('15')
  const [timeStr, setTimeStr] = useState('09:00')
  const [timeZone, setTimeZone] = useState(defaultTimeZone)
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5])
  const [cronExpr, setCronExpr] = useState('0 9 * * 1-5')
  const [workspacePath, setWorkspacePath] = useState('')
  const [targetMode, setTargetMode] = useState<'new_once' | 'new'>('new_once')

  const items = data?.items ?? []
  const counts = data?.counts ?? { all: 0, active: 0, paused: 0, ended: 0 }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false
      if (!q) return true
      return (
        item.title.toLowerCase().includes(q) ||
        item.prompt.toLowerCase().includes(q) ||
        item.ruleSummary.toLowerCase().includes(q)
      )
    })
  }, [items, filter, query])

  const buildTiming = (): WorkbenchScheduleTiming => {
    switch (mode) {
      case 'every':
        return { kind: 'every', every_seconds: Math.max(1, Number(everyMinutes) || 30) * 60 }
      case 'after':
        return { kind: 'after', after_seconds: Math.max(1, Number(afterMinutes) || 15) * 60 }
      case 'daily':
        return { kind: 'daily', daily: { time: timeStr, time_zone: timeZone } }
      case 'weekly':
        return { kind: 'weekly', weekly: { time: timeStr, time_zone: timeZone, weekdays } }
      case 'cron':
        return { kind: 'cron', cron: { expression: cronExpr, time_zone: timeZone } }
    }
  }

  const handleCreateSubmit = async (): Promise<void> => {
    setActionErr(null)
    setActionMsg(null)
    setSubmitting(true)
    try {
      await onCreate({
        title,
        prompt,
        timing: buildTiming(),
        workspacePath: workspacePath.trim() || undefined,
        targetMode,
      })
      setTitle('')
      setPrompt('')
      setCreating(false)
      setActionMsg('自动化任务已创建')
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : String(err))
    } finally {
      setSubmitting(false)
    }
  }

  const runAction = async (id: string, fn: () => Promise<void>, successText?: string): Promise<void> => {
    setActionErr(null)
    setActionMsg(null)
    setBusyId(id)
    try {
      await fn()
      if (successText) setActionMsg(successText)
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyId(null)
    }
  }

  const toggleWeekday = (day: number): void => {
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort((a, b) => a - b),
    )
  }

  return (
    <div data-wb-panel="schedules" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="wb-card wb-toolbar">
        <div className="wb-chip-row">
          {(
            [
              { id: 'all', label: `全部 (${counts.all})` },
              { id: 'active', label: `运行中 (${counts.active})` },
              { id: 'paused', label: `已暂停 (${counts.paused})` },
              { id: 'ended', label: `已结束 (${counts.ended})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              className="wb-chip"
              data-wb-schedule-filter={pill.id}
              data-active={filter === pill.id ? 'true' : 'false'}
              onClick={() => setFilter(pill.id)}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="wb-toolbar-actions">
          <input
            type="search"
            className="wb-input"
            placeholder="搜索任务名称、规则或提示词…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="button" className="wb-btn" onClick={onRefresh} disabled={loading}>
            {loading ? '刷新中…' : '刷新'}
          </button>
          {counts.ended > 0 && (
            <button
              type="button"
              className="wb-btn"
              onClick={() => void runAction('__clear__', onClearEnded, '已清理结束任务')}
              disabled={busyId !== null}
            >
              清理已结束
            </button>
          )}
          <button
            type="button"
            className="wb-btn wb-btn-primary"
            data-wb-schedule-new="true"
            onClick={() => setCreating((prev) => !prev)}
          >
            {creating ? '取消' : '+ 新建自动化任务'}
          </button>
        </div>
      </div>

      {(error || actionErr || actionMsg) && (
        <div
          role={error || actionErr ? 'alert' : 'status'}
          className="wb-card"
          style={{
            padding: '10px 14px',
            color: error || actionErr ? '#dc2626' : '#16a34a',
          }}
        >
          {error || actionErr || actionMsg}
        </div>
      )}

      {data && !data.available && (
        <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
          当前 Host 未加载 `@deepseek-ai/dsh-schedule` 服务，无法管理后台定时任务。
        </div>
      )}

      {creating && (
        <div className="wb-card wb-form" data-wb-schedule-form="true">
          <h3 className="wb-section-title" style={{ marginBottom: 4 }}>新建自动化任务</h3>
          <div className="wb-form-grid">
            <label className="wb-field">
              <span>任务名称</span>
              <input
                type="text"
                className="wb-input"
                placeholder="例如：每日同步 GitHub 组织 Issue 摘要"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="wb-field">
              <span>调度类型</span>
              <select
                className="wb-input"
                value={mode}
                onChange={(e) => setMode(e.target.value as TimingMode)}
              >
                <option value="daily">每日定时</option>
                <option value="weekly">每周定时</option>
                <option value="every">固定间隔</option>
                <option value="cron">Cron 表达式</option>
                <option value="after">延迟执行一次</option>
              </select>
            </label>

            {mode === 'every' && (
              <label className="wb-field">
                <span>间隔 (分钟，至少 1)</span>
                <input
                  type="number"
                  min={1}
                  className="wb-input"
                  value={everyMinutes}
                  onChange={(e) => setEveryMinutes(e.target.value)}
                />
              </label>
            )}

            {mode === 'after' && (
              <label className="wb-field">
                <span>多少分钟后执行</span>
                <input
                  type="number"
                  min={1}
                  className="wb-input"
                  value={afterMinutes}
                  onChange={(e) => setAfterMinutes(e.target.value)}
                />
              </label>
            )}

            {(mode === 'daily' || mode === 'weekly') && (
              <label className="wb-field">
                <span>执行时间 (HH:mm)</span>
                <input
                  type="text"
                  className="wb-input"
                  value={timeStr}
                  onChange={(e) => setTimeStr(e.target.value)}
                />
              </label>
            )}

            {mode === 'cron' && (
              <label className="wb-field">
                <span>Cron 表达式 (5 段)</span>
                <input
                  type="text"
                  className="wb-input"
                  value={cronExpr}
                  onChange={(e) => setCronExpr(e.target.value)}
                />
              </label>
            )}

            {(mode === 'daily' || mode === 'weekly' || mode === 'cron') && (
              <label className="wb-field">
                <span>时区</span>
                <input
                  type="text"
                  className="wb-input"
                  value={timeZone}
                  onChange={(e) => setTimeZone(e.target.value)}
                />
              </label>
            )}

            <label className="wb-field">
              <span>工作区目录 (可选)</span>
              <input
                type="text"
                className="wb-input"
                placeholder="/Users/.../repo"
                value={workspacePath}
                onChange={(e) => setWorkspacePath(e.target.value)}
              />
            </label>

            <label className="wb-field">
              <span>会话投递方式</span>
              <select
                className="wb-input"
                value={targetMode}
                onChange={(e) => setTargetMode(e.target.value as 'new_once' | 'new')}
              >
                <option value="new_once">首次创建会话并持续复用</option>
                <option value="new">每次触发创建独立新会话</option>
              </select>
            </label>
          </div>

          {mode === 'weekly' && (
            <div className="wb-chip-row">
              {WEEKDAYS.map((day) => (
                <button
                  key={day.value}
                  type="button"
                  className="wb-chip"
                  data-active={weekdays.includes(day.value) ? 'true' : 'false'}
                  onClick={() => toggleWeekday(day.value)}
                >
                  {`周${day.label}`}
                </button>
              ))}
            </div>
          )}

          <label className="wb-field">
            <span>执行提示词 (Prompt)</span>
            <textarea
              className="wb-input wb-textarea"
              rows={3}
              placeholder="描述定时触发时要让 AI 自动执行的操作…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </label>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="wb-btn" onClick={() => setCreating(false)}>
              取消
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-primary"
              disabled={submitting || !title.trim() || !prompt.trim()}
              onClick={() => void handleCreateSubmit()}
            >
              {submitting ? '提交中…' : '创建任务'}
            </button>
          </div>
        </div>
      )}

      {filtered.map((item: WorkbenchScheduleItem) => {
        const busy = busyId === item.id
        return (
          <div key={item.id} className="wb-card wb-schedule-card" data-wb-schedule-id={item.id}>
            <div className="wb-schedule-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
                <span className="wb-status-pill">
                  <span
                    className="wb-dot"
                    data-status={
                      item.status === 'active'
                        ? 'completed'
                        : item.status === 'paused'
                          ? 'in_progress'
                          : 'pending'
                    }
                  />
                  <span>{scheduleStatusLabel(item.status)}</span>
                </span>
                <strong style={{ fontSize: 14 }}>{item.title}</strong>
                {item.executionActive && (
                  <span className="wb-pill" data-tone="info">执行中</span>
                )}
              </div>

              <div className="wb-toolbar-actions">
                {item.targetSessionId && onOpenSession && (
                  <button
                    type="button"
                    className="wb-btn"
                    onClick={() => onOpenSession(item.targetSessionId!)}
                  >
                    打开会话
                  </button>
                )}
                {item.status !== 'ended' && (
                  <button
                    type="button"
                    className="wb-btn"
                    disabled={busy}
                    onClick={() =>
                      void runAction(item.id, () => onRun(item.id), `已触发「${item.title}」立即执行`)
                    }
                  >
                    立即运行
                  </button>
                )}
                {item.status === 'active' && (
                  <button
                    type="button"
                    className="wb-btn"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        item.id,
                        () =>
                          onUpdate({
                            id: item.id,
                            active: false,
                            expectedUpdatedAt: item.updatedAt,
                          }),
                        `已暂停「${item.title}」`,
                      )
                    }
                  >
                    暂停
                  </button>
                )}
                {item.status === 'paused' && (
                  <button
                    type="button"
                    className="wb-btn"
                    disabled={busy}
                    onClick={() =>
                      void runAction(
                        item.id,
                        () =>
                          onUpdate({
                            id: item.id,
                            active: true,
                            expectedUpdatedAt: item.updatedAt,
                          }),
                        `已恢复「${item.title}」`,
                      )
                    }
                  >
                    恢复
                  </button>
                )}
                <button
                  type="button"
                  className="wb-btn wb-btn-danger"
                  disabled={busy}
                  onClick={() =>
                    void runAction(
                      item.id,
                      () => onDelete(item.id, item.updatedAt),
                      `已删除「${item.title}」`,
                    )
                  }
                >
                  删除
                </button>
              </div>
            </div>

            <div className="wb-schedule-meta">
              <span>{`规则: ${item.ruleSummary}`}</span>
              <span>{`下次执行: ${formatDateTime(item.scheduledAt)}`}</span>
              {item.lastDelivery && (
                <span>{`上次投递: ${formatDateTime(item.lastDelivery.deliveredAt)}`}</span>
              )}
              {item.workspacePath && <span>{`目录: ${item.workspacePath}`}</span>}
            </div>

            <div className="wb-schedule-prompt">{item.prompt}</div>
          </div>
        )
      })}

      {(!data || data.available) && filtered.length === 0 && (
        <div className="wb-card" style={{ color: 'var(--wb-text-muted)' }}>
          {items.length === 0
            ? '暂无自动化任务，可点击右上角「+ 新建自动化任务」或在对话中让 AI 创建定时提醒。'
            : '当前筛选条件下没有匹配的自动化任务。'}
        </div>
      )}
    </div>
  )
}
