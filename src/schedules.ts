import type { Context } from '@deepseek-ai/cordis'
import type {
  WorkbenchScheduleCounts,
  WorkbenchScheduleCreateInput,
  WorkbenchScheduleItem,
  WorkbenchScheduleKind,
  WorkbenchScheduleListResponse,
  WorkbenchScheduleStatus,
  WorkbenchScheduleTiming,
  WorkbenchScheduleUpdateInput,
} from './types.js'

export interface HostScheduleTargetLike {
  readonly kind: 'session' | 'new_once' | 'new'
  readonly sessionId?: string
  readonly create?: {
    readonly cwd?: string
    readonly agentPreset?: string
  }
}

export interface HostScheduleEntryLike {
  readonly id: string
  readonly kind: WorkbenchScheduleKind
  readonly title: string
  readonly prompt: string
  readonly status: WorkbenchScheduleStatus
  readonly scheduledAt: string
  readonly afterSeconds?: number
  readonly everySeconds?: number
  readonly time?: string
  readonly timeZone?: string
  readonly weekdays?: readonly number[]
  readonly expression?: string
  readonly rrule?: string
  readonly target: HostScheduleTargetLike
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly executionActive?: boolean
  readonly lastDelivery?: {
    readonly scheduledAt: string
    readonly deliveredAt: string
    readonly targetSessionId: string
  }
}

export interface HostScheduleServiceLike {
  catalog?(): Promise<readonly HostScheduleEntryLike[]>
  list?(req?: Record<string, unknown>): Promise<{ readonly items: readonly HostScheduleEntryLike[] }>
  remoteCreate?(req: Record<string, unknown>): Promise<HostScheduleEntryLike>
  create?(req: Record<string, unknown>): Promise<HostScheduleEntryLike>
  remoteEdit?(req: Record<string, unknown>): Promise<Record<string, unknown>>
  edit?(req: Record<string, unknown>): Promise<Record<string, unknown>>
  run?(req: { readonly id: string }): Promise<Record<string, unknown>>
  deleteInactive?(): Promise<{ readonly deleted: number }>
}

export class ScheduleBridgeError extends Error {
  readonly statusCode: number
  readonly code: string

  constructor(message: string, statusCode = 400, code = 'schedule_error') {
    super(message)
    this.name = 'ScheduleBridgeError'
    this.statusCode = statusCode
    this.code = code
  }
}

const WEEKDAY_LABELS: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
}

function formatEverySeconds(seconds: number): string {
  if (seconds % 86400 === 0 && seconds >= 86400) {
    return `每 ${seconds / 86400} 天`
  }
  if (seconds % 3600 === 0 && seconds >= 3600) {
    return `每 ${seconds / 3600} 小时`
  }
  if (seconds % 60 === 0 && seconds >= 60) {
    return `每 ${seconds / 60} 分钟`
  }
  return `每 ${seconds} 秒`
}

function shortTime(time: string | undefined): string {
  if (!time) return '00:00'
  return time.length >= 5 ? time.slice(0, 5) : time
}

export function formatScheduleRuleSummary(entry: HostScheduleEntryLike): string {
  switch (entry.kind) {
    case 'every':
      return typeof entry.everySeconds === 'number'
        ? formatEverySeconds(entry.everySeconds)
        : '周期执行'
    case 'daily':
      return `每天 ${shortTime(entry.time)}${entry.timeZone ? ` (${entry.timeZone})` : ''}`
    case 'weekly': {
      const days = (entry.weekdays ?? [])
        .map((d) => WEEKDAY_LABELS[d] ?? String(d))
        .join('、')
      return `每${days || '周'} ${shortTime(entry.time)}${entry.timeZone ? ` (${entry.timeZone})` : ''}`
    }
    case 'cron':
      return `Cron: ${entry.expression ?? ''}${entry.timeZone ? ` (${entry.timeZone})` : ''}`
    case 'after':
      return typeof entry.afterSeconds === 'number'
        ? `延迟 ${Math.max(1, Math.round(entry.afterSeconds / 60))} 分钟执行一次`
        : '延迟执行一次'
    case 'at':
      return `定时单次执行`
    case 'rrule':
      return `RRULE 周期`
    default:
      return entry.kind
  }
}

export function mapScheduleEntry(entry: HostScheduleEntryLike): WorkbenchScheduleItem {
  const targetSessionId =
    entry.target.sessionId || entry.lastDelivery?.targetSessionId || undefined
  const workspacePath = entry.target.create?.cwd || undefined

  return {
    id: entry.id,
    kind: entry.kind,
    title: entry.title,
    prompt: entry.prompt,
    status: entry.status,
    scheduledAt: entry.scheduledAt,
    ruleSummary: formatScheduleRuleSummary(entry),
    timeZone: entry.timeZone,
    targetKind: entry.target.kind,
    targetSessionId,
    workspacePath,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    executionActive: entry.executionActive,
    lastDelivery: entry.lastDelivery
      ? {
          scheduledAt: entry.lastDelivery.scheduledAt,
          deliveredAt: entry.lastDelivery.deliveredAt,
          targetSessionId: entry.lastDelivery.targetSessionId,
        }
      : undefined,
  }
}

function summarizeCounts(items: readonly WorkbenchScheduleItem[]): WorkbenchScheduleCounts {
  let active = 0
  let paused = 0
  let ended = 0
  for (const item of items) {
    if (item.status === 'active') active += 1
    else if (item.status === 'paused') paused += 1
    else ended += 1
  }
  return {
    all: items.length,
    active,
    paused,
    ended,
  }
}

function normalizeTimeString(raw: string): string {
  const trimmed = raw.trim()
  if (/^\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00`
  }
  if (/^\d{2}:\d{2}:\d{2}(\.\d{1,3})?$/.test(trimmed)) {
    return trimmed
  }
  throw new ScheduleBridgeError('时间格式无效，请使用 HH:mm 或 HH:mm:ss', 400, 'invalid_rule')
}

function validateTimeZone(raw: string): string {
  const tz = raw.trim() || 'UTC'
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz })
    return tz
  } catch {
    throw new ScheduleBridgeError(`无效的时区: ${tz}`, 400, 'invalid_time_zone')
  }
}

export function normalizeScheduleTiming(timing: WorkbenchScheduleTiming): Record<string, unknown> {
  if (!timing || typeof timing !== 'object') {
    throw new ScheduleBridgeError('缺少调度规则 timing', 400, 'invalid_selector')
  }
  switch (timing.kind) {
    case 'every': {
      const secs = Number(timing.every_seconds)
      if (!Number.isSafeInteger(secs) || secs < 60) {
        throw new ScheduleBridgeError('周期任务间隔不能小于 60 秒', 400, 'frequency_too_high')
      }
      return { kind: 'every', every_seconds: secs }
    }
    case 'after': {
      const secs = Number(timing.after_seconds)
      if (!Number.isSafeInteger(secs) || secs < 1) {
        throw new ScheduleBridgeError('延迟执行秒数必须是正整数', 400, 'invalid_rule')
      }
      return { kind: 'after', after_seconds: secs }
    }
    case 'daily': {
      const time = normalizeTimeString(timing.daily?.time ?? '')
      const timeZone = validateTimeZone(timing.daily?.time_zone ?? 'UTC')
      return { kind: 'daily', daily: { time, time_zone: timeZone } }
    }
    case 'weekly': {
      const time = normalizeTimeString(timing.weekly?.time ?? '')
      const timeZone = validateTimeZone(timing.weekly?.time_zone ?? 'UTC')
      const weekdays = Array.from(
        new Set(
          (timing.weekly?.weekdays ?? []).filter(
            (d) => Number.isInteger(d) && d >= 1 && d <= 7,
          ),
        ),
      ).sort((a, b) => a - b)
      if (weekdays.length === 0) {
        throw new ScheduleBridgeError('每周任务至少需要选择一天 (1-7)', 400, 'invalid_rule')
      }
      return { kind: 'weekly', weekly: { time, time_zone: timeZone, weekdays } }
    }
    case 'cron': {
      const expression = (timing.cron?.expression ?? '').trim()
      const fields = expression.split(/\s+/).filter(Boolean)
      if (fields.length !== 5) {
        throw new ScheduleBridgeError(
          'Cron 表达式必须包含 5 个字段 (分 时 日 月 周)',
          400,
          'invalid_rule',
        )
      }
      const timeZone = validateTimeZone(timing.cron?.time_zone ?? 'UTC')
      return { kind: 'cron', cron: { expression, time_zone: timeZone } }
    }
    case 'at': {
      if (typeof timing.at === 'string') {
        const trimmed = timing.at.trim()
        if (!trimmed || Number.isNaN(Date.parse(trimmed))) {
          throw new ScheduleBridgeError('绝对时间格式无效', 400, 'invalid_rule')
        }
        return { kind: 'at', at: trimmed }
      }
      const date = (timing.at?.date ?? '').trim()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new ScheduleBridgeError('日期格式无效，请使用 YYYY-MM-DD', 400, 'invalid_rule')
      }
      const time = normalizeTimeString(timing.at?.time ?? '')
      const timeZone = validateTimeZone(timing.at?.time_zone ?? 'UTC')
      return { kind: 'at', at: { date, time, time_zone: timeZone } }
    }
    case 'rrule': {
      const rrule = (timing.rrule ?? '').trim()
      if (!rrule) {
        throw new ScheduleBridgeError('RRULE 内容不能为空', 400, 'invalid_rule')
      }
      return { kind: 'rrule', rrule }
    }
    default:
      throw new ScheduleBridgeError('不支持的调度类型', 400, 'invalid_selector')
  }
}

export class WorkbenchScheduleBridge {
  readonly #ctx: Context

  constructor(ctx: Context) {
    this.#ctx = ctx
  }

  private getService(): HostScheduleServiceLike | undefined {
    const raw = (this.#ctx as unknown as { get?: (name: string) => unknown }).get?.('schedule')
    return raw as HostScheduleServiceLike | undefined
  }

  private requireService(): HostScheduleServiceLike {
    const svc = this.getService()
    if (!svc) {
      throw new ScheduleBridgeError(
        '当前运行环境未启用自动化任务服务 (@deepseek-ai/dsh-schedule)',
        503,
        'schedule_unavailable',
      )
    }
    return svc
  }

  async list(): Promise<WorkbenchScheduleListResponse> {
    const svc = this.getService()
    if (!svc) {
      return {
        available: false,
        items: [],
        counts: { all: 0, active: 0, paused: 0, ended: 0 },
        message: 'Host schedule service is not registered',
      }
    }

    const entries = typeof svc.catalog === 'function'
      ? await svc.catalog()
      : (await svc.list?.({ limit: 500 }))?.items ?? []

    const items = entries.map(mapScheduleEntry)
    return {
      available: true,
      items,
      counts: summarizeCounts(items),
    }
  }

  async create(input: WorkbenchScheduleCreateInput): Promise<WorkbenchScheduleItem> {
    const svc = this.requireService()
    const title = (input.title ?? '').trim()
    if (!title || title.length > 120) {
      throw new ScheduleBridgeError('任务标题不能为空且不超过 120 字符', 400, 'invalid_prompt')
    }
    const prompt = (input.prompt ?? '').trim()
    if (!prompt) {
      throw new ScheduleBridgeError('任务执行提示词不能为空', 400, 'invalid_prompt')
    }
    const timing = normalizeScheduleTiming(input.timing)
    const targetMode = input.targetMode === 'new' ? 'new' : 'new_once'
    const workspacePath = input.workspacePath?.trim()
    const req: Record<string, unknown> = {
      title,
      prompt,
      timing,
      target: {
        kind: targetMode,
        ...(workspacePath ? { create: { cwd: workspacePath } } : {}),
      },
    }

    try {
      const created =
        typeof svc.remoteCreate === 'function'
          ? await svc.remoteCreate(req)
          : await svc.create!(req)
      return mapScheduleEntry(created)
    } catch (error) {
      if (error instanceof ScheduleBridgeError) throw error
      throw new ScheduleBridgeError(
        error instanceof Error ? error.message : String(error),
        400,
        'schedule_create_failed',
      )
    }
  }

  async update(input: WorkbenchScheduleUpdateInput): Promise<WorkbenchScheduleItem> {
    const svc = this.requireService()
    const id = (input.id ?? '').trim()
    if (!id) {
      throw new ScheduleBridgeError('缺少任务 ID', 400, 'invalid_rule')
    }
    const patch: Record<string, unknown> = {}
    if (typeof input.active === 'boolean') {
      patch.active = input.active
    }
    if (typeof input.title === 'string') {
      const trimmed = input.title.trim()
      if (!trimmed || trimmed.length > 120) {
        throw new ScheduleBridgeError('任务标题不能为空且不超过 120 字符', 400, 'invalid_prompt')
      }
      patch.title = trimmed
    }
    if (typeof input.prompt === 'string') {
      const trimmed = input.prompt.trim()
      if (!trimmed) {
        throw new ScheduleBridgeError('任务执行提示词不能为空', 400, 'invalid_prompt')
      }
      patch.prompt = trimmed
    }
    if (input.timing) {
      patch.timing = normalizeScheduleTiming(input.timing)
    }
    if (Object.keys(patch).length === 0) {
      throw new ScheduleBridgeError('更新字段不能为空', 400, 'invalid_selector')
    }

    const editReq: Record<string, unknown> = {
      id,
      action: 'update',
      patch,
      ...(input.expectedUpdatedAt !== undefined
        ? { expectedUpdatedAt: input.expectedUpdatedAt }
        : {}),
    }

    const res =
      typeof svc.remoteEdit === 'function'
        ? await svc.remoteEdit(editReq)
        : await svc.edit!(editReq)

    if (res.code === 'schedule_not_found') {
      throw new ScheduleBridgeError('未找到该自动化任务', 404, 'schedule_not_found')
    }
    if (res.code === 'schedule_conflict') {
      throw new ScheduleBridgeError('任务状态已被其他操作修改，请刷新重试', 409, 'schedule_conflict')
    }
    return mapScheduleEntry(res as unknown as HostScheduleEntryLike)
  }

  async run(id: string): Promise<{ readonly status: 'delivered' | 'pending'; readonly item?: WorkbenchScheduleItem }> {
    const svc = this.requireService()
    const trimmed = id.trim()
    if (!trimmed) {
      throw new ScheduleBridgeError('缺少任务 ID', 400, 'invalid_rule')
    }
    if (typeof svc.run !== 'function') {
      throw new ScheduleBridgeError('Schedule service does not support manual run', 501, 'not_supported')
    }
    const res = await svc.run({ id: trimmed })
    if (res.code === 'schedule_not_found') {
      throw new ScheduleBridgeError('未找到该自动化任务', 404, 'schedule_not_found')
    }
    if (res.code === 'schedule_execution_pending') {
      return { status: 'pending' }
    }
    return {
      status: 'delivered',
      item: mapScheduleEntry(res as unknown as HostScheduleEntryLike),
    }
  }

  async remove(id: string, expectedUpdatedAt?: string | null): Promise<{ readonly deleted: boolean }> {
    const svc = this.requireService()
    const trimmed = id.trim()
    if (!trimmed) {
      throw new ScheduleBridgeError('缺少任务 ID', 400, 'invalid_rule')
    }
    const editReq: Record<string, unknown> = {
      id: trimmed,
      action: 'delete',
      ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}),
    }
    const res =
      typeof svc.remoteEdit === 'function'
        ? await svc.remoteEdit(editReq)
        : await svc.edit!(editReq)

    if (res.code === 'schedule_not_found') {
      throw new ScheduleBridgeError('未找到该自动化任务', 404, 'schedule_not_found')
    }
    if (res.code === 'schedule_conflict') {
      throw new ScheduleBridgeError('任务状态已变更，请刷新后重试删除', 409, 'schedule_conflict')
    }
    return { deleted: Boolean(res.deleted) }
  }

  async clearEnded(): Promise<{ readonly deleted: number }> {
    const svc = this.requireService()
    if (typeof svc.deleteInactive !== 'function') {
      throw new ScheduleBridgeError('Schedule service does not support deleteInactive', 501, 'not_supported')
    }
    return svc.deleteInactive()
  }
}
