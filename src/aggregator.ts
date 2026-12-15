import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import zlib from 'node:zlib'
import {
  aggregateModelAnalytics,
  SessionCallCollector,
} from './model-analytics.js'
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
  SessionTodoEntry,
  TaskThreadStatus,
  WorkbenchAnalyticsSummary,
  WorkbenchTimeRange,
} from './types.js'

const DAY_MS = 24 * 60 * 60 * 1000
const WEEKDAY_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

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

export function decompressMultiFrameZstd(raw: Buffer): string {
  const zstdFn = (zlib as unknown as { zstdDecompressSync?: (buf: Buffer) => Buffer })
    .zstdDecompressSync
  if (typeof zstdFn !== 'function') {
    return ''
  }

  const offsets: number[] = []
  let idx = 0
  while ((idx = raw.indexOf(ZSTD_MAGIC, idx)) !== -1) {
    offsets.push(idx)
    idx += 4
  }
  if (offsets.length === 0) {
    return ''
  }

  const parts: string[] = []
  for (let i = 0; i < offsets.length; i += 1) {
    const start = offsets[i]!
    const end = i + 1 < offsets.length ? offsets[i + 1]! : raw.length
    try {
      parts.push(zstdFn(raw.subarray(start, end)).toString('utf8'))
    } catch {
      // Skip malformed partial frame while preserving decoded history.
    }
  }
  return parts.join('\n')
}

function decodeSessionFileText(filePath: string): string {
  const raw = readFileSync(filePath)
  if (filePath.endsWith('.zstd') || filePath.endsWith('.zst')) {
    return decompressMultiFrameZstd(raw)
  }
  return raw.toString('utf8')
}

function normalizeWorkspaceLabel(encodedDirName: string): string {
  if (!encodedDirName.startsWith('--')) return encodedDirName
  if (encodedDirName.includes('default-workspace')) return 'default-workspace'
  const stripped = encodedDirName.replace(/^--+/, '').replace(/--+$/, '')
  const segments = stripped.split('-').filter(Boolean)
  return segments.length > 0 ? segments[segments.length - 1]! : encodedDirName
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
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

function formatProviderModel(provider: string | undefined, model: string | undefined): string | undefined {
  if (!model) return undefined
  if (provider && !model.startsWith(`${provider}/`)) {
    return `${provider}/${model}`
  }
  return model
}

function extractUsageTokens(usage: Record<string, unknown>): number {
  const total = extractNumber(usage, ['totalTokens', 'total_tokens'])
  if (total > 0) return total
  return (
    extractNumber(usage, ['inputTokens', 'input_tokens', 'prompt_tokens']) +
    extractNumber(usage, ['outputTokens', 'output_tokens', 'completion_tokens'])
  )
}

interface WorkspaceStoreMeta {
  readonly sessionProjects: Map<string, { title: string; path?: string }>
  readonly archivedIds: Set<string>
}

function readWorkspaceStoreMeta(dshHomeDir: string): WorkspaceStoreMeta {
  const sessionProjects = new Map<string, { title: string; path?: string }>()
  const archivedIds = new Set<string>()
  const wsFile = join(dshHomeDir, 'storages', 'workspace.json')
  if (!existsSync(wsFile)) {
    return { sessionProjects, archivedIds }
  }
  try {
    const raw = JSON.parse(readFileSync(wsFile, 'utf8')) as unknown
    if (!isRecord(raw)) return { sessionProjects, archivedIds }

    const globalSection = isRecord(raw.global) ? raw.global : undefined
    if (globalSection && Array.isArray(globalSection.archivedSessionIds)) {
      for (const id of globalSection.archivedSessionIds) {
        if (typeof id === 'string') {
          archivedIds.add(id.replace(/^session-/, ''))
          archivedIds.add(id)
        }
      }
    }

    const tables = isRecord(raw.tables) ? raw.tables : undefined
    const workspaces = tables && isRecord(tables.workspaces) ? tables.workspaces : undefined
    if (workspaces) {
      for (const entry of Object.values(workspaces)) {
        if (!isRecord(entry)) continue
        const wsPath = extractString(entry, ['path'])
        const wsTitle =
          extractString(entry, ['title']) ?? (wsPath ? basename(wsPath) : undefined)
        if (!wsTitle || !Array.isArray(entry.sessionIds)) continue
        for (const sid of entry.sessionIds) {
          if (typeof sid === 'string') {
            const cleanId = sid.replace(/^session-/, '')
            sessionProjects.set(sid, { title: wsTitle, path: wsPath })
            sessionProjects.set(cleanId, { title: wsTitle, path: wsPath })
          }
        }
      }
    }
  } catch {
    // Ignore corrupt optional workspace index.
  }
  return { sessionProjects, archivedIds }
}

function parseSessionEvents(
  sessionId: string,
  defaultProject: string,
  defaultWorkspacePath: string | undefined,
  isArchived: boolean,
  jsonlText: string,
  fallbackUpdatedMs: number,
): SessionRecordInput {
  let title = '新对话'
  let firstUserSnippet: string | undefined
  let project = defaultProject
  let workspacePath = defaultWorkspacePath
  let model = 'default'
  let messageCount = 0
  let totalTokens = 0
  let artifactCount = isArchived ? 1 : 0
  let createdAtMs = fallbackUpdatedMs
  let updatedAtMs = fallbackUpdatedMs
  let hasTurnEndSuccess = false
  let hasActiveTurn = false
  let pendingApproval = false
  let latestTodos: SessionTodoEntry[] = []
  const days = new Set<string>()
  const callCollector = new SessionCallCollector(sessionId)

  const lines = jsonlText.split(/\r?\n/).filter((l) => l.trim().length > 0)
  for (const line of lines) {
    let parsed: Record<string, unknown>
    try {
      const raw = JSON.parse(line) as unknown
      if (!isRecord(raw)) continue
      parsed = raw
    } catch {
      continue
    }

    const ts = extractNumber(parsed, ['time', 'timestamp', 'ts', 'createdAt', 'createdAtMs', 'at'])
    const normalizedTs = ts > 0 ? (ts < 1e12 ? ts * 1000 : ts) : 0
    if (normalizedTs > 0) {
      if (normalizedTs < createdAtMs || createdAtMs === fallbackUpdatedMs) {
        createdAtMs = normalizedTs
      }
      if (normalizedTs > updatedAtMs) {
        updatedAtMs = normalizedTs
      }
      days.add(toIsoDay(normalizedTs))
    }

    const evType = extractString(parsed, ['type', 'kind', 'role']) ?? ''
    const data = isRecord(parsed.data) ? parsed.data : undefined
    const payload = isRecord(parsed.payload) ? parsed.payload : undefined

    callCollector.observeEvent(evType, normalizedTs > 0 ? normalizedTs : fallbackUpdatedMs, parsed, data)

    if (evType === 'session') {
      const cwd = extractString(parsed, ['cwd'])
      if (cwd && !workspacePath) {
        workspacePath = cwd
        if (project === 'default-workspace' || project === 'workspace') {
          project = basename(cwd) || project
        }
      }
    }

    // Titles
    if (evType === 'session/title' && data) {
      const dTitle = extractString(data, ['title'])
      if (dTitle) title = dTitle
    }
    const topTitle = extractString(parsed, ['title', 'sessionTitle'])
    if (topTitle) title = topTitle
    if (payload) {
      const pTitle = extractString(payload, ['title', 'sessionTitle'])
      if (pTitle) title = pTitle
    }

    // Model tracking (supports DSH v4 + generic schemas)
    if (evType === 'model/selection' && data) {
      const selModel = formatProviderModel(
        extractString(data, ['provider']),
        extractString(data, ['model', 'modelId']),
      )
      if (selModel) model = selModel
    }
    if ((evType === 'request/header' || evType === 'request/context') && data) {
      const header = isRecord(data.header) ? data.header : undefined
      const cfg = header && isRecord(header.config) ? header.config : data
      const reqModel = formatProviderModel(
        extractString(cfg, ['provider']),
        extractString(cfg, ['model', 'modelId']),
      )
      if (reqModel) model = reqModel
    }
    const topModel = extractString(parsed, ['model', 'modelId'])
    if (topModel) model = topModel
    if (payload) {
      const pModel = extractString(payload, ['model', 'modelId'])
      if (pModel) model = pModel
      if (isRecord(payload.usage)) {
        totalTokens += extractUsageTokens(payload.usage)
      }
    }

    // DSH v4 message & token accounting
    if (evType === 'user/message' || evType === 'user') {
      messageCount += 1
      if (!firstUserSnippet && data && Array.isArray(data.content)) {
        const firstTextPart = data.content.find(
          (c): c is Record<string, unknown> => isRecord(c) && typeof c.text === 'string',
        )
        if (firstTextPart && typeof firstTextPart.text === 'string') {
          const clean = firstTextPart.text.replace(/\s+/g, ' ').trim()
          if (clean) {
            firstUserSnippet = clean.length > 42 ? `${clean.slice(0, 42)}…` : clean
          }
        }
      }
    } else if (evType === 'assistant/message' || evType === 'assistant') {
      messageCount += 1
      if (data) {
        if (isRecord(data.usage)) {
          totalTokens += extractUsageTokens(data.usage)
        }
        const msgObj = isRecord(data.message) ? data.message : undefined
        const msgSource = msgObj && isRecord(msgObj.source) ? msgObj.source : undefined
        if (msgSource) {
          const srcModel = formatProviderModel(
            extractString(msgSource, ['provider']),
            extractString(msgSource, ['model', 'modelId']),
          )
          if (srcModel) model = srcModel
        }
      }
    } else if (evType.includes('message') && !evType.includes('system') && !evType.includes('developer')) {
      messageCount += 1
    }

    if (evType === 'todo/write' && data && Array.isArray(data.todos)) {
      latestTodos = data.todos
        .filter((t): t is Record<string, unknown> => isRecord(t) && typeof t.content === 'string')
        .map((t) => ({
          content: String(t.content),
          status:
            t.status === 'completed' || t.status === 'in_progress'
              ? t.status
              : 'pending',
        }))
    }

    if (evType.includes('artifact') || evType.includes('deliverable')) {
      artifactCount += 1
    }
    if (evType === 'approval/requested' || (evType.includes('approval') && !evType.includes('policy') && !evType.includes('resolved'))) {
      pendingApproval = true
    }
    if (evType === 'approval/resolved') {
      pendingApproval = false
    }
    if (evType === 'turn/start' || evType.includes('running')) {
      hasActiveTurn = true
      hasTurnEndSuccess = false
    }
    if (evType === 'turn/end' || evType === 'completed') {
      hasActiveTurn = false
      const reason = data && isRecord(data.reason) ? data.reason : undefined
      if (!reason || reason.kind !== 'error') {
        hasTurnEndSuccess = true
        pendingApproval = false
      }
    }
  }

  if (title === '新对话' && firstUserSnippet) {
    title = firstUserSnippet
  }

  const hasOpenTodos = latestTodos.some((t) => t.status !== 'completed')
  let status: TaskThreadStatus = 'pending'
  if (isArchived || (hasTurnEndSuccess && !hasActiveTurn && !hasOpenTodos && !pendingApproval)) {
    status = 'completed'
  } else if (messageCount > 0 || hasActiveTurn || hasOpenTodos) {
    status = 'in_progress'
  }

  if (days.size === 0) {
    days.add(toIsoDay(updatedAtMs))
  }

  const calls = callCollector.finalize(title, project)

  return {
    id: sessionId,
    title,
    project,
    workspacePath,
    model,
    status,
    messageCount,
    totalTokens,
    artifactCount,
    createdAtMs,
    updatedAtMs,
    activityDates: [...days],
    pendingApproval,
    todos: latestTodos,
    ...(calls ? { calls } : {}),
  }
}

export function readDshSessionsFromHome(dshHomeDir: string): SessionRecordInput[] {
  const sessionsRoot = join(dshHomeDir, 'sessions')
  if (!existsSync(sessionsRoot)) {
    return []
  }

  const wsMeta = readWorkspaceStoreMeta(dshHomeDir)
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
    const fallbackProject = normalizeWorkspaceLabel(wsDirName)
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

      const rawDirId = sessDirName
      const sessionId = sessDirName.replace(/^session-/, '') || basename(sessPath)
      const meta = wsMeta.sessionProjects.get(rawDirId) ?? wsMeta.sessionProjects.get(sessionId)
      const isArchived = wsMeta.archivedIds.has(rawDirId) || wsMeta.archivedIds.has(sessionId)

      results.push(
        parseSessionEvents(
          sessionId,
          meta?.title ?? fallbackProject,
          meta?.path,
          isArchived,
          content,
          fallbackMs,
        ),
      )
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

  const topModel =
    models.find((m) => m.model !== 'default')?.model ?? models[0]?.model ?? '—'

  const totalWeeks = 52
  const endDate = new Date(nowMs)
  endDate.setHours(0, 0, 0, 0)
  const endDow = endDate.getDay()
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
    .filter((t) => t.pendingApproval || t.artifactCount > 0 || t.status !== 'completed')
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
  const firstTodo = todos[0]
  if (firstTodo) {
    aiSuggestions.push({
      id: 'suggest-next-step',
      text: `为「${firstTodo.title}」明确下一步，减少上下文切换。`,
      sessionId: firstTodo.id,
    })
  }
  if (pendingCount + inProgressCount >= 5) {
    aiSuggestions.push({
      id: 'suggest-cleanup',
      text: `当前有 ${pendingCount + inProgressCount} 个推进中会话，建议归档已完成线程以聚焦重点。`,
    })
  }
  if (aiSuggestions.length === 0) {
    aiSuggestions.push({
      id: 'suggest-steady',
      text: '当前工作节奏平稳，可继续保持单线程聚焦推进。',
    })
  }

  const modelAnalytics = aggregateModelAnalytics(allThreads, range, nowMs)

  return {
    range,
    generatedAtMs: nowMs,
    kpis: {
      taskThreads: filtered.length,
      messages,
      totalTokens,
      activeDays: activeDaySet.size,
      pendingCount: pendingCount + inProgressCount,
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
    modelAnalytics,
    todos,
    projects,
    inbox,
  }
}
