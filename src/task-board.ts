import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  GitHubWorkbenchSnapshot,
  TaskBoardColumn,
  TaskBoardCounts,
  TaskBoardCreateInput,
  TaskBoardItem,
  TaskBoardListResponse,
  TaskBoardPriority,
  TaskBoardUpdateInput,
} from './types.js'

const VALID_COLUMNS = new Set<TaskBoardColumn>(['backlog', 'todo', 'in_progress', 'done', 'failed'])
const VALID_PRIORITIES = new Set<TaskBoardPriority>(['low', 'medium', 'high'])

interface BoardStoreFile {
  readonly version: 1
  readonly tasks: TaskBoardItem[]
}

interface LegacyLedgerTask {
  readonly id?: string
  readonly title?: string
  readonly description?: string
  readonly prompt?: string
  readonly status?: string
  readonly priority?: string
  readonly project?: string
  readonly projectName?: string
  readonly archived?: boolean
  readonly labels?: readonly string[]
  readonly createdAt?: number | string
  readonly updatedAt?: number | string
}

interface LegacyLedgerFile {
  readonly tasks?: readonly LegacyLedgerTask[]
}

export class TaskBoardError extends Error {
  readonly statusCode: number
  readonly code: string

  constructor(message: string, statusCode = 400, code = 'task_board_error') {
    super(message)
    this.name = 'TaskBoardError'
    this.statusCode = statusCode
    this.code = code
  }
}

function normalizeColumn(raw: string | undefined, fallback: TaskBoardColumn = 'todo'): TaskBoardColumn {
  if (raw && VALID_COLUMNS.has(raw as TaskBoardColumn)) {
    return raw as TaskBoardColumn
  }
  if (raw === 'planning') return 'backlog'
  if (raw === 'completed') return 'done'
  return fallback
}

function normalizePriority(raw: string | undefined, fallback: TaskBoardPriority = 'medium'): TaskBoardPriority {
  if (raw && VALID_PRIORITIES.has(raw as TaskBoardPriority)) {
    return raw as TaskBoardPriority
  }
  return fallback
}

function parseTimestamp(value: number | string | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (!Number.isNaN(parsed)) return parsed
  }
  return fallback
}

function computeCounts(allItems: readonly TaskBoardItem[]): TaskBoardCounts {
  let backlog = 0
  let todo = 0
  let in_progress = 0
  let done = 0
  let failed = 0
  let archived = 0

  for (const item of allItems) {
    if (item.archived) {
      archived += 1
      continue
    }
    switch (item.status) {
      case 'backlog':
        backlog += 1
        break
      case 'todo':
        todo += 1
        break
      case 'in_progress':
        in_progress += 1
        break
      case 'done':
        done += 1
        break
      case 'failed':
        failed += 1
        break
    }
  }

  return {
    backlog,
    todo,
    in_progress,
    done,
    failed,
    archived,
    total: backlog + todo + in_progress + done + failed,
  }
}

function extractProjects(allItems: readonly TaskBoardItem[]): string[] {
  const set = new Set<string>()
  for (const item of allItems) {
    if (item.project.trim()) set.add(item.project.trim())
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b))
}

export class WorkbenchTaskBoardService {
  readonly #storePath: string
  readonly #legacyLedgerPath: string
  readonly #nowFn: () => number

  constructor(
    dshHomeDir: string,
    deps: {
      readonly nowFn?: () => number
    } = {},
  ) {
    this.#storePath = path.join(dshHomeDir, 'storages', 'workbench-analytics-board.json')
    this.#legacyLedgerPath = path.join(dshHomeDir, 'task-board', 'ledger-v2.json')
    this.#nowFn = deps.nowFn ?? Date.now
  }

  private async readLegacyTasks(): Promise<TaskBoardItem[] | null> {
    try {
      const raw = await readFile(this.#legacyLedgerPath, 'utf8')
      const parsed = JSON.parse(raw) as LegacyLedgerFile
      if (!parsed || !Array.isArray(parsed.tasks)) return null
      const now = this.#nowFn()
      return parsed.tasks
        .filter((t) => typeof t?.title === 'string' && t.title.trim().length > 0)
        .map((t) => ({
          id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `tb-${randomUUID()}`,
          title: t.title!.trim().slice(0, 200),
          description: (t.description || t.prompt || '').trim(),
          status: normalizeColumn(t.status, 'todo'),
          priority: normalizePriority(t.priority, 'medium'),
          project: (t.projectName || t.project || '默认项目').trim() || '默认项目',
          archived: Boolean(t.archived),
          source: 'local' as const,
          labels: Array.isArray(t.labels) ? t.labels.filter((l: unknown): l is string => typeof l === 'string') : [],
          taskTotal: 0,
          taskDone: 0,
          createdAtMs: parseTimestamp(t.createdAt, now),
          updatedAtMs: parseTimestamp(t.updatedAt, now),
        }))
    } catch {
      return null
    }
  }

  private async loadTasks(): Promise<TaskBoardItem[]> {
    try {
      const raw = await readFile(this.#storePath, 'utf8')
      const parsed = JSON.parse(raw) as BoardStoreFile
      if (parsed && Array.isArray(parsed.tasks)) {
        return parsed.tasks
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT') {
        throw new TaskBoardError(
          `读取任务看板存储失败: ${error instanceof Error ? error.message : String(error)}`,
          500,
          'store_read_error',
        )
      }
    }

    const migrated = await this.readLegacyTasks()
    if (migrated && migrated.length > 0) {
      await this.saveTasks(migrated)
      return migrated
    }
    return []
  }

  private async saveTasks(tasks: readonly TaskBoardItem[]): Promise<void> {
    const dir = path.dirname(this.#storePath)
    await mkdir(dir, { recursive: true })
    const tmpPath = `${this.#storePath}.tmp-${process.pid}-${this.#nowFn()}`
    const payload: BoardStoreFile = {
      version: 1,
      tasks: [...tasks],
    }
    await writeFile(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
    await rename(tmpPath, this.#storePath)
  }

  private buildResponse(
    allTasks: readonly TaskBoardItem[],
    includeArchived = false,
  ): TaskBoardListResponse {
    const sorted = [...allTasks].sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    const filtered = includeArchived ? sorted : sorted.filter((t) => !t.archived)
    return {
      items: filtered,
      counts: computeCounts(sorted),
      projects: extractProjects(sorted),
    }
  }

  async list(options: { readonly includeArchived?: boolean } = {}): Promise<TaskBoardListResponse> {
    const tasks = await this.loadTasks()
    return this.buildResponse(tasks, Boolean(options.includeArchived))
  }

  async create(input: TaskBoardCreateInput): Promise<TaskBoardItem> {
    const title = (input.title ?? '').trim()
    if (!title || title.length > 200) {
      throw new TaskBoardError('任务标题不能为空且不超过 200 字符', 400, 'invalid_title')
    }
    const status = normalizeColumn(input.status, 'todo')
    const priority = normalizePriority(input.priority, 'medium')
    const now = this.#nowFn()
    const item: TaskBoardItem = {
      id: `tb-${randomUUID()}`,
      title,
      description: (input.description ?? '').trim(),
      status,
      priority,
      project: (input.project ?? '').trim() || '默认项目',
      ...(input.org?.trim() ? { org: input.org.trim() } : {}),
      archived: false,
      source: 'local',
      labels: (input.labels ?? []).map((l) => l.trim()).filter(Boolean),
      taskTotal: 0,
      taskDone: 0,
      createdAtMs: now,
      updatedAtMs: now,
    }
    const tasks = await this.loadTasks()
    tasks.push(item)
    await this.saveTasks(tasks)
    return item
  }

  async update(input: TaskBoardUpdateInput): Promise<TaskBoardItem> {
    const id = (input.id ?? '').trim()
    if (!id) {
      throw new TaskBoardError('缺少任务 ID', 400, 'invalid_id')
    }
    const tasks = await this.loadTasks()
    const index = tasks.findIndex((t) => t.id === id)
    if (index < 0) {
      throw new TaskBoardError('未找到该看板任务', 404, 'task_not_found')
    }
    const curr = tasks[index]!
    const nextTitle = input.title !== undefined ? input.title.trim() : curr.title
    if (!nextTitle || nextTitle.length > 200) {
      throw new TaskBoardError('任务标题不能为空且不超过 200 字符', 400, 'invalid_title')
    }
    const next: TaskBoardItem = {
      ...curr,
      title: nextTitle,
      description: input.description !== undefined ? input.description.trim() : curr.description,
      status: input.status !== undefined ? normalizeColumn(input.status, curr.status) : curr.status,
      priority:
        input.priority !== undefined
          ? normalizePriority(input.priority, curr.priority)
          : curr.priority,
      project: input.project !== undefined ? input.project.trim() || '默认项目' : curr.project,
      archived: input.archived !== undefined ? Boolean(input.archived) : curr.archived,
      updatedAtMs: this.#nowFn(),
    }
    tasks[index] = next
    await this.saveTasks(tasks)
    return next
  }

  async remove(id: string): Promise<{ readonly deleted: boolean }> {
    const trimmed = id.trim()
    if (!trimmed) {
      throw new TaskBoardError('缺少任务 ID', 400, 'invalid_id')
    }
    const tasks = await this.loadTasks()
    const next = tasks.filter((t) => t.id !== trimmed)
    if (next.length === tasks.length) {
      throw new TaskBoardError('未找到该看板任务', 404, 'task_not_found')
    }
    await this.saveTasks(next)
    return { deleted: true }
  }

  async syncFromGitHubSnapshot(
    snapshot: GitHubWorkbenchSnapshot,
    options: { readonly org?: string; readonly includeArchived?: boolean } = {},
  ): Promise<{
    readonly imported: number
    readonly updated: number
    readonly board: TaskBoardListResponse
  }> {
    const orgFilter = options.org?.trim().toLowerCase() ?? ''
    const tasks = await this.loadTasks()
    const byGithubRef = new Map<string, number>()
    tasks.forEach((task, idx) => {
      if (task.githubRef) byGithubRef.set(task.githubRef, idx)
    })

    let imported = 0
    let updated = 0
    const now = this.#nowFn()

    for (const issue of snapshot.issues) {
      if (orgFilter && issue.owner.toLowerCase() !== orgFilter) continue
      const githubRef = `${issue.repoFullName}#${issue.number}`
      const existingIdx = byGithubRef.get(githubRef)
      const priority: TaskBoardPriority = issue.labels.some((l) => /p0|p1|urgent|high|bug/i.test(l))
        ? 'high'
        : 'medium'

      if (existingIdx === undefined) {
        const created: TaskBoardItem = {
          id: `tb-gh-${randomUUID()}`,
          title: issue.title.slice(0, 200),
          description: `GitHub ${issue.kind === 'pull_request' ? 'PR' : 'Issue'} · @${issue.author}`,
          status: issue.state === 'closed' ? 'done' : 'todo',
          priority,
          project: issue.repoFullName,
          org: issue.owner,
          archived: false,
          source: 'github',
          githubRef,
          githubUrl: issue.htmlUrl,
          labels: [...issue.labels],
          taskTotal: issue.taskTotal,
          taskDone: issue.taskDone,
          createdAtMs: parseTimestamp(issue.createdAt, now),
          updatedAtMs: parseTimestamp(issue.updatedAt, now),
        }
        tasks.push(created)
        byGithubRef.set(githubRef, tasks.length - 1)
        imported += 1
      } else {
        const existing = tasks[existingIdx]!
        const nextStatus: TaskBoardColumn =
          issue.state === 'closed' ? 'done' : existing.status
        const changed =
          existing.title !== issue.title.slice(0, 200) ||
          existing.status !== nextStatus ||
          existing.taskTotal !== issue.taskTotal ||
          existing.taskDone !== issue.taskDone ||
          existing.labels.join('\0') !== issue.labels.join('\0')
        if (changed) {
          tasks[existingIdx] = {
            ...existing,
            title: issue.title.slice(0, 200),
            status: nextStatus,
            project: issue.repoFullName,
            org: issue.owner,
            githubUrl: issue.htmlUrl,
            labels: [...issue.labels],
            taskTotal: issue.taskTotal,
            taskDone: issue.taskDone,
            updatedAtMs: Math.max(now, parseTimestamp(issue.updatedAt, now)),
          }
          updated += 1
        }
      }
    }

    await this.saveTasks(tasks)
    return {
      imported,
      updated,
      board: this.buildResponse(tasks, Boolean(options.includeArchived)),
    }
  }
}
