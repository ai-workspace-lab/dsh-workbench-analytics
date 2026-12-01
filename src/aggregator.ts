import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import zlib from 'node:zlib'
import type {
  AiSuggestionItem,
  DailyWorkloadPoint,
  HeatmapCell,
  HeatmapMonthLabel,
  InboxEntry,
  ModelBreakdownItem,
  ProjectSummaryItem,
  RecentThreadRow,
  SessionRecordInput,
  TaskThreadStatus,
  WorkbenchAnalyticsSummary,
  WorkbenchTimeRange,
} from './types.js'

const DAY_MS = 24 * 60 * 60 * 1000
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const

export function toIsoDay(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function resolveDshHomeDir(explicit?: string, env: NodeJS.ProcessEnv = process.env): string {
  const candidate = explicit?.trim() || env.DSH_HOME?.trim() || env.XWORKMATE_DSH_HOME?.trim()
  if (candidate) return candidate
  return join(homedir(), '.dsh')
}

function decodeSessionFileText(filePath: string): string {
  const raw = readFileSync(filePath)
  if (filePath.endsWith('.zstd') || filePath.endsWith('.zst')) {
    const zstdFn = (zlib as unknown as { zstdDecompressSync?: (buf: Buffer) => Buffer })
      .zstdDecompressSync
    if (typeof zstdFn === 'function') {
      return zstdFn(raw).toString('utf8')
    }
    return ''
  }
  return raw.toString('utf8')
}

function normalizeWorkspaceLabel(encodedDirName: string): string {
  if (!encodedDirName.startsWith('--')) return encodedDirName
  const stripped = encodedDirName.replace(/^--+/, '').replace(/--+$/, '')
  const segments = stripped.split('-').filter(Boolean)
  return segments.length > 0 ? segments[segments.length - 1]! : encodedDirName
}

function extractString(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
  }
  return undefined
}

function extractNumber(obj: Record<string, unknown>, keys: readonly string[]): number {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val
    }
  }
  return 0
}

function parseSessionEvents(
  sessionId: string,
  project: string,
  jsonlText: string,
  fallbackUpdatedMs: number,
): SessionRecordInput {
  let title = '新对话'
  let model = 'default'
  let messageCount = 0
  let totalTokens = 0
  let artifactCount = 0
  let createdAtMs = fallbackUpdatedMs
  let updatedAtMs = fallbackUpdatedMs
  let status: TaskThreadStatus = 'pending'
  let pendingApproval = false
  const days = new Set<string>()

  const lines = jsonlText.split(/\r?\n/).filter((l) => l.trim().length > 0)
  for (const line of lines) {
    let parsed: Record<string, unknown>
    try {
      const raw = JSON.parse(line) as unknown
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      parsed = raw as Record<string, unknown>
    } catch {
      continue
    }

    const ts = extractNumber(parsed, ['timestamp', 'ts', 'createdAt', 'createdAtMs', 'at'])
    if (ts > 0) {
      const normalizedTs = ts < 1e12 ? ts * 1000 : ts
      if (normalizedTs < createdAtMs || createdAtMs === fallbackUpdatedMs) {
        createdAtMs = normalizedTs
      }
      if (normalizedTs > updatedAtMs) {
        updatedAtMs = normalizedTs
      }
      days.add(toIsoDay(normalizedTs))
    }

    const maybeTitle = extractString(parsed, ['title', 'sessionTitle', 'name'])
    if (maybeTitle) {
      title = maybeTitle
    }

    const maybeModel = extractString(parsed, ['model', 'modelId'])
    if (maybeModel) {
      model = maybeModel
    }

    const payload =
      parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
        ? (parsed.payload as Record<string, unknown>)
        : undefined
    if (payload) {
      const pModel = extractString(payload, ['model', 'modelId'])
      if (pModel) model = pModel
      const pTitle = extractString(payload, ['title', 'sessionTitle'])
      if (pTitle) title = pTitle
      const usage =
        payload.usage && typeof payload.usage === 'object' && !Array.isArray(payload.usage)
          ? (payload.usage as Record<string, unknown>)
          : undefined
      if (usage) {
        totalTokens += extractNumber(usage, ['total_tokens', 'totalTokens'])
        if (extractNumber(usage, ['total_tokens', 'totalTokens']) === 0) {
          totalTokens +=
            extractNumber(usage, ['input_tokens', 'prompt_tokens']) +
            extractNumber(usage, ['output_tokens', 'completion_tokens'])
        }
      }
    }

    const evType = extractString(parsed, ['type', 'kind', 'role']) ?? ''
    if (
      evType.includes('message') ||
      evType === 'user' ||
      evType === 'assistant' ||
      evType.includes('turn')
    ) {
      messageCount += 1
    }
    if (evType.includes('artifact') || evType.includes('deliverable')) {
      artifactCount += 1
    }
    if (evType.includes('approval') && !evType.includes('resolved')) {
      pendingApproval = true
    }
    if (evType.includes('turn/end') || evType.includes('completed')) {
      status = 'completed'
      pendingApproval = false
    } else if (evType.includes('turn/start') || evType.includes('running')) {
      status = 'in_progress'
    }
  }

  if (messageCount === 0 && lines.length > 0) {
    status = 'pending'
  } else if (status === 'pending' && messageCount >= 2) {
    status = 'in_progress'
  }

  if (days.size === 0) {
    days.add(toIsoDay(updatedAtMs))
  }

  return {
    id: sessionId,
    title,
    project,
    model,
    status,
    messageCount,
    totalTokens,
    artifactCount,
    createdAtMs,
    updatedAtMs,
    activityDates: [...days],
    pendingApproval,
  }
}

export function readDshSessionsFromHome(dshHomeDir: string): SessionRecordInput[] {
  const sessionsRoot = join(dshHomeDir, 'sessions')
  if (!existsSync(sessionsRoot)) {
    return []
  }

  const results: SessionRecordInput[] = []
  let workspaceDirs: string[] = []
  try {
    workspaceDirs = readdirSync(sessionsRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }

  for (const wsDirName of workspaceDirs) {
    const wsPath = join(sessionsRoot, wsDirName)
    const projectLabel = normalizeWorkspaceLabel(wsDirName)
    let sessionDirs: string[] = []
    try {
      sessionDirs = readdirSync(wsPath, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      continue
    }

    for (const sessDirName of sessionDirs) {
      const sessPath = join(wsPath, sessDirName)
      const candidates = ['session.v4.jsonl.zstd', 'session.jsonl', 'events.jsonl']
      const found = candidates
        .map((file) => join(sessPath, file))
        .find((fullPath) => existsSync(fullPath))

      let fallbackMs = Date.now()
      try {
        fallbackMs = statSync(found ?? sessPath).mtimeMs
      } catch {
        // Keep current timestamp fallback.
      }

      let content = ''
      if (found) {
        try {
          content = decodeSessionFileText(found)
        } catch {
          content = ''
        }
      }

      const sessionId = sessDirName.replace(/^session-/, '') || basename(sessPath)
      results.push(parseSessionEvents(sessionId, projectLabel, content, fallbackMs))
    }
  }

  return results
}

function rangeCutoffMs(range: WorkbenchTimeRange, nowMs: number): number {
  if (range === '7d') return nowMs - 7 * DAY_MS
  if (range === '30d') return nowMs - 30 * DAY_MS
  return 0
}

function computeHeatmapLevel(count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0 || maxCount <= 0) return 0
  const ratio = count / maxCount
  if (ratio <= 0.25) return 1
  if (ratio <= 0.5) return 2
  if (ratio <= 0.75) return 3
  return 4
}

export function aggregateWorkbenchSummary(
  allThreads: readonly SessionRecordInput[],
  range: WorkbenchTimeRange = 'all',
  nowMs: number = Date.now(),
  maxRecentRows: number = 20,
): WorkbenchAnalyticsSummary {
  const cutoff = rangeCutoffMs(range, nowMs)
  const filtered = allThreads
    .filter((t) => range === 'all' || t.updatedAtMs >= cutoff)
    .slice()
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)

  let messages = 0
  let totalTokens = 0
  let pendingCount = 0
  let completedCount = 0
  let inProgressCount = 0
  let archivedArtifacts = 0

  const activeDaySet = new Set<string>()
  const dayCounts = new Map<string, { count: number; tokens: number }>()
  const modelMap = new Map<string, { threads: number; messages: number; tokens: number }>()
  const projectMap = new Map<
    string,
    {
      workspacePath?: string
      threads: number
      pending: number
      completed: number
      tokens: number
      lastUpdatedAtMs: number
    }
  >()

  for (const thread of filtered) {
    messages += thread.messageCount
    totalTokens += thread.totalTokens
    archivedArtifacts += thread.artifactCount
    if (thread.status === 'pending') pendingCount += 1
    else if (thread.status === 'completed') completedCount += 1
    else inProgressCount += 1

    const threadDays =
      thread.activityDates && thread.activityDates.length > 0
        ? thread.activityDates
        : [toIsoDay(thread.updatedAtMs)]
    for (const day of threadDays) {
      activeDaySet.add(day)
      const prev = dayCounts.get(day) ?? { count: 0, tokens: 0 }
      dayCounts.set(day, {
        count: prev.count + 1,
        tokens: prev.tokens + Math.round(thread.totalTokens / threadDays.length),
      })
    }

    const mKey = thread.model || 'default'
    const mPrev = modelMap.get(mKey) ?? { threads: 0, messages: 0, tokens: 0 }
    modelMap.set(mKey, {
      threads: mPrev.threads + 1,
      messages: mPrev.messages + thread.messageCount,
      tokens: mPrev.tokens + thread.totalTokens,
    })

    const pKey = thread.project || 'default-workspace'
    const pPrev = projectMap.get(pKey) ?? {
      workspacePath: thread.workspacePath,
      threads: 0,
      pending: 0,
      completed: 0,
      tokens: 0,
      lastUpdatedAtMs: 0,
    }
    projectMap.set(pKey, {
      workspacePath: pPrev.workspacePath ?? thread.workspacePath,
      threads: pPrev.threads + 1,
      pending: pPrev.pending + (thread.status === 'pending' ? 1 : 0),
      completed: pPrev.completed + (thread.status === 'completed' ? 1 : 0),
      tokens: pPrev.tokens + thread.totalTokens,
      lastUpdatedAtMs: Math.max(pPrev.lastUpdatedAtMs, thread.updatedAtMs),
    })
  }

  const models: ModelBreakdownItem[] = [...modelMap.entries()]
    .map(([model, stats]) => ({
      model,
      threadCount: stats.threads,
      messageCount: stats.messages,
      totalTokens: stats.tokens,
      sharePercent:
        filtered.length > 0 ? Math.round((stats.threads / filtered.length) * 100) : 0,
    }))
    .sort((a, b) => b.threadCount - a.threadCount || b.totalTokens - a.totalTokens)

  const topModel = models[0]?.model ?? '—'

  // Build 52-week heatmap ending on current week's Saturday (or today's aligned grid).
  const totalWeeks = 52
  const endDate = new Date(nowMs)
  endDate.setHours(0, 0, 0, 0)
  const endDow = endDate.getDay() // 0 Sun..6 Sat
  const gridStartMs = endDate.getTime() - (endDow + (totalWeeks - 1) * 7) * DAY_MS

  let maxDayCount = 0
  for (const entry of dayCounts.values()) {
    if (entry.count > maxDayCount) maxDayCount = entry.count
  }

  const cells: HeatmapCell[] = []
  const months: HeatmapMonthLabel[] = []
  let lastMonth = -1

  for (let w = 0; w < totalWeeks; w++) {
    for (let d = 0; d < 7; d++) {
      const cellMs = gridStartMs + (w * 7 + d) * DAY_MS
      const cellDate = new Date(cellMs)
      if (d === 0 && cellDate.getMonth() !== lastMonth) {
        lastMonth = cellDate.getMonth()
        months.push({ label: `${lastMonth + 1}月`, weekIndex: w })
      }
      const iso = toIsoDay(cellMs)
      const stat = dayCounts.get(iso) ?? { count: 0, tokens: 0 }
      cells.push({
        date: iso,
        count: stat.count,
        tokens: stat.tokens,
        level: computeHeatmapLevel(stat.count, maxDayCount),
        dayOfWeek: d,
        weekIndex: w,
      })
    }
  }

  // 7-day workload trend ending today.
  const workload7d: DailyWorkloadPoint[] = []
  for (let offset = 6; offset >= 0; offset--) {
    const dayMs = endDate.getTime() - offset * DAY_MS
    const dObj = new Date(dayMs)
    const iso = toIsoDay(dayMs)
    const stat = dayCounts.get(iso) ?? { count: 0, tokens: 0 }
    workload7d.push({
      date: iso,
      label: WEEKDAY_ZH[dObj.getDay()]!,
      count: stat.count,
      tokens: stat.tokens,
    })
  }

  const totalCount = filtered.length
  const completionRate = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0
  const activeRatio = totalCount > 0 ? Math.min(100, Math.round((activeDaySet.size / 7) * 20)) : 0
  const rhythmIndex =
    totalCount > 0 ? Math.min(100, Math.round(completionRate * 0.65 + activeRatio * 0.35)) : 0

  const recentThreads: RecentThreadRow[] = filtered.slice(0, maxRecentRows).map((t) => ({
    id: t.id,
    title: t.title,
    project: t.project,
    model: t.model,
    status: t.status,
    messageCount: t.messageCount,
    totalTokens: t.totalTokens,
    artifactCount: t.artifactCount,
    updatedAtMs: t.updatedAtMs,
  }))

  const todos = recentThreads.filter((t) => t.status !== 'completed')

  const projects: ProjectSummaryItem[] = [...projectMap.entries()]
    .map(([project, p]) => ({
      project,
      workspacePath: p.workspacePath,
      threadCount: p.threads,
      pendingCount: p.pending,
      completedCount: p.completed,
      totalTokens: p.tokens,
      lastUpdatedAtMs: p.lastUpdatedAtMs,
    }))
    .sort((a, b) => b.lastUpdatedAtMs - a.lastUpdatedAtMs)

  const inbox: InboxEntry[] = filtered
    .filter((t) => t.pendingApproval || t.artifactCount > 0 || t.status === 'pending')
    .slice(0, 15)
    .map((t) => ({
      id: `inbox-${t.id}`,
      kind: t.pendingApproval ? 'approval' : t.artifactCount > 0 ? 'artifact' : 'followup',
      title: t.pendingApproval
        ? `待确认审批：${t.title}`
        : t.artifactCount > 0
          ? `产出物已生成 (${t.artifactCount})：${t.title}`
          : `待跟进会话：${t.title}`,
      detail: `${t.project} · ${t.model}`,
      sessionId: t.id,
      timestampMs: t.updatedAtMs,
    }))

  const aiSuggestions: AiSuggestionItem[] = []
  const firstPending = todos[0]
  if (firstPending) {
    aiSuggestions.push({
      id: 'suggest-next-step',
      text: `为「${firstPending.title}」明确下一步行动，减少上下文切换。`,
      sessionId: firstPending.id,
    })
  }
  if (pendingCount >= 5) {
    aiSuggestions.push({
      id: 'suggest-cleanup',
      text: `当前有 ${pendingCount} 个待处理会话，建议归档已完成线程并收敛活跃专项。`,
    })
  }
  if (aiSuggestions.length === 0) {
    aiSuggestions.push({
      id: 'suggest-steady',
      text: '当前工作节奏平稳，可继续保持单线程聚焦推进。',
    })
  }

  return {
    range,
    generatedAtMs: nowMs,
    kpis: {
      taskThreads: filtered.length,
      messages,
      totalTokens,
      activeDays: activeDaySet.size,
      pendingCount,
      activeProjects: projectMap.size,
      archivedArtifacts,
      topModel,
    },
    heatmap: {
      months,
      cells,
    },
    workload7d,
    weeklyRhythm: {
      completionRate,
      inProgressCount: pendingCount + inProgressCount,
      rhythmIndex,
    },
    aiSuggestions,
    recentThreads,
    models,
    todos,
    projects,
    inbox,
  }
}
