import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  aggregateWorkbenchSummary,
  readDshSessionsFromHome,
  resolveDshHomeDir,
} from './aggregator.js'
import { GitHubSyncError, WorkbenchGitHubSyncService } from './github-sync.js'
import { applyWorkbenchAnalyticsRoutes, type WorkbenchSummaryProvider } from './routes.js'
import { WorkbenchTaskBoardService } from './task-board.js'
import type {
  GitHubConnectorStatus,
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  SessionRecordInput,
  TaskBoardCreateInput,
  TaskBoardItem,
  TaskBoardListResponse,
  TaskBoardSyncGitHubRequest,
  TaskBoardSyncGitHubResponse,
  TaskBoardUpdateInput,
  WorkbenchAnalyticsConfig,
  WorkbenchAnalyticsSummary,
  WorkbenchTimeRange,
} from './types.js'

export * from './types.js'
export * from './aggregator.js'
export * from './model-analytics.js'
export * from './task-board.js'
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
  readonly #board: WorkbenchTaskBoardService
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
    this.#board = new WorkbenchTaskBoardService(this.#dshHome, { nowFn: this.#nowFn })
    this.#github = new WorkbenchGitHubSyncService(ctx, this.#dshHome, {
      fetchFn: deps.fetchFn,
      nowFn: this.#nowFn,
    })
  }

  async getSummary(range: WorkbenchTimeRange = 'all'): Promise<WorkbenchAnalyticsSummary> {
    const sessions = await this.#readSessions(this.#dshHome)
    return aggregateWorkbenchSummary(sessions, range, this.#nowFn(), this.#maxRecentRows)
  }

  async listBoardTasks(
    options: { readonly includeArchived?: boolean } = {},
  ): Promise<TaskBoardListResponse> {
    return this.#board.list(options)
  }

  async createBoardTask(input: TaskBoardCreateInput): Promise<TaskBoardItem> {
    return this.#board.create(input)
  }

  async updateBoardTask(input: TaskBoardUpdateInput): Promise<TaskBoardItem> {
    return this.#board.update(input)
  }

  async deleteBoardTask(id: string): Promise<{ readonly deleted: boolean }> {
    return this.#board.remove(id)
  }

  async syncBoardFromGitHub(
    request: TaskBoardSyncGitHubRequest = {},
  ): Promise<TaskBoardSyncGitHubResponse> {
    let github: GitHubSyncDataResponse
    if (request.useCache) {
      github = await this.#github.getData()
      if (!github.snapshot) {
        github = await this.#github.sync(request)
      }
    } else {
      github = await this.#github.sync(request)
    }
    if (!github.snapshot) {
      throw new GitHubSyncError('未获取到 GitHub 同步数据，请先授权 GitHub 连接器', 400, 'github_no_snapshot')
    }
    const orgFilter = request.orgs?.length === 1 ? request.orgs[0] : undefined
    const synced = await this.#board.syncFromGitHubSnapshot(github.snapshot, { org: orgFilter })
    return {
      imported: synced.imported,
      updated: synced.updated,
      board: synced.board,
      github,
    }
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
