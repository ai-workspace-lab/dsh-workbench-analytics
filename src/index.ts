import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  aggregateWorkbenchSummary,
  readDshSessionsFromHome,
  resolveDshHomeDir,
} from './aggregator.js'
import { WorkbenchGitHubSyncService } from './github-sync.js'
import { applyWorkbenchAnalyticsRoutes, type WorkbenchSummaryProvider } from './routes.js'
import { WorkbenchScheduleBridge } from './schedules.js'
import type {
  GitHubConnectorStatus,
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  SessionRecordInput,
  WorkbenchAnalyticsConfig,
  WorkbenchAnalyticsSummary,
  WorkbenchScheduleCreateInput,
  WorkbenchScheduleItem,
  WorkbenchScheduleListResponse,
  WorkbenchScheduleUpdateInput,
  WorkbenchTimeRange,
} from './types.js'

export * from './types.js'
export * from './aggregator.js'
export * from './schedules.js'
export * from './github-sync.js'
export * from './routes.js'

export const name = '@ai-workspace-lab/dsh-workbench-analytics'
export const inject: string[] = []

export const Config = z.object({
  dshHome: z.string().default(''),
  maxRecentRows: z.number().default(20),
})

export interface WorkbenchAnalyticsServiceDeps {
  readonly readSessions?: (dshHomeDir: string) => Promise<SessionRecordInput[]> | SessionRecordInput[]
  readonly nowFn?: () => number
  readonly env?: NodeJS.ProcessEnv
  readonly fetchFn?: typeof fetch
}

export class WorkbenchAnalyticsService extends Service implements WorkbenchSummaryProvider {
  readonly #dshHome: string
  readonly #maxRecentRows: number
  readonly #readSessions: (dshHomeDir: string) => Promise<SessionRecordInput[]> | SessionRecordInput[]
  readonly #nowFn: () => number
  readonly #schedules: WorkbenchScheduleBridge
  readonly #github: WorkbenchGitHubSyncService

  constructor(
    ctx: Context,
    config: Partial<WorkbenchAnalyticsConfig> = {},
    deps: WorkbenchAnalyticsServiceDeps = {},
  ) {
    super(ctx, 'workbenchAnalytics')
    this.#dshHome = resolveDshHomeDir(config.dshHome, deps.env)
    this.#maxRecentRows = config.maxRecentRows ?? 20
    this.#readSessions = deps.readSessions ?? readDshSessionsFromHome
    this.#nowFn = deps.nowFn ?? Date.now
    this.#schedules = new WorkbenchScheduleBridge(ctx)
    this.#github = new WorkbenchGitHubSyncService(ctx, this.#dshHome, {
      fetchFn: deps.fetchFn,
      nowFn: this.#nowFn,
    })
  }

  async getSummary(range: WorkbenchTimeRange = 'all'): Promise<WorkbenchAnalyticsSummary> {
    const sessions = await this.#readSessions(this.#dshHome)
    return aggregateWorkbenchSummary(sessions, range, this.#nowFn(), this.#maxRecentRows)
  }

  async listSchedules(): Promise<WorkbenchScheduleListResponse> {
    return this.#schedules.list()
  }

  async createSchedule(input: WorkbenchScheduleCreateInput): Promise<WorkbenchScheduleItem> {
    return this.#schedules.create(input)
  }

  async updateSchedule(input: WorkbenchScheduleUpdateInput): Promise<WorkbenchScheduleItem> {
    return this.#schedules.update(input)
  }

  async runSchedule(
    id: string,
  ): Promise<{ readonly status: 'delivered' | 'pending'; readonly item?: WorkbenchScheduleItem }> {
    return this.#schedules.run(id)
  }

  async deleteSchedule(
    id: string,
    expectedUpdatedAt?: string | null,
  ): Promise<{ readonly deleted: boolean }> {
    return this.#schedules.remove(id, expectedUpdatedAt)
  }

  async clearEndedSchedules(): Promise<{ readonly deleted: number }> {
    return this.#schedules.clearEnded()
  }

  async getGitHubStatus(): Promise<GitHubConnectorStatus> {
    return this.#github.getStatus()
  }

  async getGitHubData(): Promise<GitHubSyncDataResponse> {
    return this.#github.getData()
  }

  async syncGitHub(request?: GitHubSyncRequest): Promise<GitHubSyncDataResponse> {
    return this.#github.sync(request)
  }
}

export function apply(ctx: Context, config: Partial<WorkbenchAnalyticsConfig> = {}): void {
  const service = new WorkbenchAnalyticsService(ctx, config)
  const injectFn = (ctx as unknown as {
    inject?: (deps: string[], cb: (c: Context) => void) => void
  }).inject
  if (typeof injectFn === 'function') {
    injectFn.call(ctx, ['webServer'], (serverCtx: Context) => {
      const dispose = applyWorkbenchAnalyticsRoutes(serverCtx, service)
      serverCtx.effect(() => dispose, 'dsh-workbench-analytics: webServer')
    })
  }
}
