import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  aggregateWorkbenchSummary,
  readDshSessionsFromHome,
  resolveDshHomeDir,
} from './aggregator.js'
import { applyWorkbenchAnalyticsRoutes, type WorkbenchSummaryProvider } from './routes.js'
import type {
  SessionRecordInput,
  WorkbenchAnalyticsConfig,
  WorkbenchAnalyticsSummary,
  WorkbenchTimeRange,
} from './types.js'

export * from './types.js'
export * from './aggregator.js'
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
}

export class WorkbenchAnalyticsService extends Service implements WorkbenchSummaryProvider {
  readonly #dshHome: string
  readonly #maxRecentRows: number
  readonly #readSessions: (dshHomeDir: string) => Promise<SessionRecordInput[]> | SessionRecordInput[]
  readonly #nowFn: () => number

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
  }

  async getSummary(range: WorkbenchTimeRange = 'all'): Promise<WorkbenchAnalyticsSummary> {
    const sessions = await this.#readSessions(this.#dshHome)
    return aggregateWorkbenchSummary(sessions, range, this.#nowFn(), this.#maxRecentRows)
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
