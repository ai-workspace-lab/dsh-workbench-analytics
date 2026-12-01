import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { GitHubSyncError } from './github-sync.js'
import { ScheduleBridgeError } from './schedules.js'
import type {
  GitHubConnectorStatus,
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  WorkbenchAnalyticsSummary,
  WorkbenchScheduleCreateInput,
  WorkbenchScheduleItem,
  WorkbenchScheduleListResponse,
  WorkbenchScheduleUpdateInput,
  WorkbenchTimeRange,
} from './types.js'

interface WebRouteLike {
  readonly kind: 'exact'
  readonly path: string
  readonly handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
}

interface WebServerLike {
  register?(route: WebRouteLike): () => void
  verifyDesktop?(req: IncomingMessage): Promise<boolean>
}

export interface WorkbenchSummaryProvider {
  getSummary(range: WorkbenchTimeRange): Promise<WorkbenchAnalyticsSummary>
  listSchedules?(): Promise<WorkbenchScheduleListResponse>
  createSchedule?(input: WorkbenchScheduleCreateInput): Promise<WorkbenchScheduleItem>
  updateSchedule?(input: WorkbenchScheduleUpdateInput): Promise<WorkbenchScheduleItem>
  runSchedule?(
    id: string,
  ): Promise<{ readonly status: 'delivered' | 'pending'; readonly item?: WorkbenchScheduleItem }>
  deleteSchedule?(id: string, expectedUpdatedAt?: string | null): Promise<{ readonly deleted: boolean }>
  clearEndedSchedules?(): Promise<{ readonly deleted: number }>
  getGitHubStatus?(): Promise<GitHubConnectorStatus>
  getGitHubData?(): Promise<GitHubSyncDataResponse>
  syncGitHub?(request?: GitHubSyncRequest): Promise<GitHubSyncDataResponse>
}

const MAX_BODY_BYTES = 64 * 1024

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, error: unknown): void {
  if (error instanceof ScheduleBridgeError || error instanceof GitHubSyncError) {
    sendJson(res, error.statusCode, { error: error.message, code: error.code })
    return
  }
  sendJson(res, 500, {
    error: error instanceof Error ? error.message : String(error),
  })
}

function parseQuery(rawUrl: string | undefined): URLSearchParams {
  if (!rawUrl) return new URLSearchParams()
  try {
    return new URL(rawUrl, 'http://127.0.0.1').searchParams
  } catch {
    return new URLSearchParams()
  }
}

function parseTimeRange(rawUrl: string | undefined): WorkbenchTimeRange {
  const range = parseQuery(rawUrl).get('range')
  if (range === '7d' || range === '30d' || range === 'all') {
    return range
  }
  return 'all'
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const rawChunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      throw new ScheduleBridgeError('请求体过大 (超过 64 KB)', 413, 'payload_too_large')
    }
    rawChunks.push(buf)
  }
  const text = Buffer.concat(rawChunks).toString('utf8').trim()
  if (!text) return {} as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ScheduleBridgeError('请求体不是有效的 JSON', 400, 'invalid_json')
  }
}

export function applyWorkbenchAnalyticsRoutes(
  ctx: Context,
  provider: WorkbenchSummaryProvider,
): () => void {
  const server = (ctx as unknown as { get?: (k: string) => unknown }).get?.('webServer') as
    | WebServerLike
    | undefined
  if (!server || typeof server.register !== 'function') {
    return () => {}
  }

  const verify = async (req: IncomingMessage): Promise<boolean> => {
    if (typeof server.verifyDesktop === 'function') {
      return server.verifyDesktop(req)
    }
    const host = (req.headers.host ?? '').toLowerCase()
    return host.startsWith('127.0.0.1') || host.startsWith('localhost')
  }

  const guard =
    (handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) =>
    async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
      if (!(await verify(req))) {
        sendJson(res, 403, { error: 'Forbidden' })
        return
      }
      try {
        await handler(req, res)
      } catch (error) {
        sendError(res, error)
      }
    }

  const disposers: Array<() => void> = []

  disposers.push(
    server.register({
      kind: 'exact',
      path: '/plugins/workbench-analytics/summary',
      handler: guard(async (req, res) => {
        if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed' })
          return
        }
        const range = parseTimeRange(req.url)
        const summary = await provider.getSummary(range)
        sendJson(res, 200, { summary })
      }),
    }),
  )

  disposers.push(
    server.register({
      kind: 'exact',
      path: '/plugins/workbench-analytics/schedules',
      handler: guard(async (req, res) => {
        const method = (req.method ?? 'GET').toUpperCase()
        if (method === 'GET') {
          if (!provider.listSchedules) {
            sendJson(res, 200, {
              available: false,
              items: [],
              counts: { all: 0, active: 0, paused: 0, ended: 0 },
            })
            return
          }
          const result = await provider.listSchedules()
          sendJson(res, 200, result)
          return
        }

        if (method === 'POST') {
          if (!provider.createSchedule) {
            sendJson(res, 501, { error: 'Schedule creation unavailable' })
            return
          }
          const body = await readJsonBody<WorkbenchScheduleCreateInput>(req)
          const item = await provider.createSchedule(body)
          sendJson(res, 201, { item })
          return
        }

        if (method === 'PATCH') {
          if (!provider.updateSchedule) {
            sendJson(res, 501, { error: 'Schedule update unavailable' })
            return
          }
          const body = await readJsonBody<WorkbenchScheduleUpdateInput>(req)
          const item = await provider.updateSchedule(body)
          sendJson(res, 200, { item })
          return
        }

        if (method === 'DELETE') {
          const query = parseQuery(req.url)
          if (query.get('inactive') === 'true') {
            if (!provider.clearEndedSchedules) {
              sendJson(res, 501, { error: 'Clear ended schedules unavailable' })
              return
            }
            const result = await provider.clearEndedSchedules()
            sendJson(res, 200, result)
            return
          }
          const id = query.get('id')?.trim() ?? ''
          if (!id) {
            sendJson(res, 400, { error: 'Missing schedule id query parameter' })
            return
          }
          if (!provider.deleteSchedule) {
            sendJson(res, 501, { error: 'Schedule deletion unavailable' })
            return
          }
          const expectedUpdatedAt = query.get('expectedUpdatedAt')
          const result = await provider.deleteSchedule(id, expectedUpdatedAt)
          sendJson(res, 200, result)
          return
        }

        sendJson(res, 405, { error: 'Method Not Allowed' })
      }),
    }),
  )

  disposers.push(
    server.register({
      kind: 'exact',
      path: '/plugins/workbench-analytics/schedules/run',
      handler: guard(async (req, res) => {
        if ((req.method ?? 'POST').toUpperCase() !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed' })
          return
        }
        if (!provider.runSchedule) {
          sendJson(res, 501, { error: 'Schedule execution unavailable' })
          return
        }
        const body = await readJsonBody<{ readonly id?: string }>(req)
        const result = await provider.runSchedule(body.id ?? '')
        sendJson(res, 200, result)
      }),
    }),
  )

  disposers.push(
    server.register({
      kind: 'exact',
      path: '/plugins/workbench-analytics/github/status',
      handler: guard(async (req, res) => {
        if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed' })
          return
        }
        if (!provider.getGitHubStatus) {
          sendJson(res, 501, { error: 'GitHub status unavailable' })
          return
        }
        const status = await provider.getGitHubStatus()
        sendJson(res, 200, { status })
      }),
    }),
  )

  disposers.push(
    server.register({
      kind: 'exact',
      path: '/plugins/workbench-analytics/github/data',
      handler: guard(async (req, res) => {
        if ((req.method ?? 'GET').toUpperCase() !== 'GET') {
          sendJson(res, 405, { error: 'Method Not Allowed' })
          return
        }
        if (!provider.getGitHubData) {
          sendJson(res, 501, { error: 'GitHub data unavailable' })
          return
        }
        const data = await provider.getGitHubData()
        sendJson(res, 200, data)
      }),
    }),
  )

  disposers.push(
    server.register({
      kind: 'exact',
      path: '/plugins/workbench-analytics/github/sync',
      handler: guard(async (req, res) => {
        if ((req.method ?? 'POST').toUpperCase() !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed' })
          return
        }
        if (!provider.syncGitHub) {
          sendJson(res, 501, { error: 'GitHub sync unavailable' })
          return
        }
        const body = await readJsonBody<GitHubSyncRequest>(req)
        const data = await provider.syncGitHub(body)
        sendJson(res, 200, data)
      }),
    }),
  )

  return () => {
    for (const dispose of disposers) {
      dispose()
    }
  }
}
