import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { GitHubSyncError } from './github-sync.js'
import { TaskBoardError } from './task-board.js'
import type {
  GitHubConnectorStatus,
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  TaskBoardCreateInput,
  TaskBoardItem,
  TaskBoardListResponse,
  TaskBoardSyncGitHubRequest,
  TaskBoardSyncGitHubResponse,
  TaskBoardUpdateInput,
  WorkbenchAnalyticsSummary,
  WorkbenchTimeRange,
} from './types.js'

interface WebRouteLike {
  readonly kind: 'exact'
  readonly path: string
  readonly handler: (
    req: IncomingMessage,
    res: ServerResponse,
    peer?: unknown,
  ) => Promise<void> | void
}

interface WebServerLike {
  register?(route: WebRouteLike): () => void
  verifyDesktop?(req: IncomingMessage): Promise<boolean>
}

export interface WorkbenchSummaryProvider {
  getSummary(range: WorkbenchTimeRange): Promise<WorkbenchAnalyticsSummary>
  listBoardTasks?(options?: { readonly includeArchived?: boolean }): Promise<TaskBoardListResponse>
  createBoardTask?(input: TaskBoardCreateInput): Promise<TaskBoardItem>
  updateBoardTask?(input: TaskBoardUpdateInput): Promise<TaskBoardItem>
  deleteBoardTask?(id: string): Promise<{ readonly deleted: boolean }>
  syncBoardFromGitHub?(request?: TaskBoardSyncGitHubRequest): Promise<TaskBoardSyncGitHubResponse>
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
  if (error instanceof TaskBoardError || error instanceof GitHubSyncError) {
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
      throw new TaskBoardError('请求体过大 (超过 64 KB)', 413, 'payload_too_large')
    }
    rawChunks.push(buf)
  }
  const text = Buffer.concat(rawChunks).toString('utf8').trim()
  if (!text) return {} as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new TaskBoardError('请求体不是有效的 JSON', 400, 'invalid_json')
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

  const verify = async (req: IncomingMessage, peer?: unknown): Promise<boolean> => {
    if (typeof server.verifyDesktop === 'function') {
      return server.verifyDesktop(req)
    }
    if (peer !== undefined) {
      return true
    }
    const host = (req.headers.host ?? '').toLowerCase()
    return (
      host.startsWith('127.0.0.1') ||
      host.startsWith('localhost') ||
      host.startsWith('[::1]')
    )
  }

  const guard =
    (handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) =>
    async (req: IncomingMessage, res: ServerResponse, peer?: unknown): Promise<void> => {
      if (!(await verify(req, peer))) {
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
      path: '/plugins/workbench-analytics/board',
      handler: guard(async (req, res) => {
        const method = (req.method ?? 'GET').toUpperCase()
        if (method === 'GET') {
          if (!provider.listBoardTasks) {
            sendJson(res, 501, { error: 'Task board unavailable' })
            return
          }
          const includeArchived = parseQuery(req.url).get('includeArchived') === 'true'
          const result = await provider.listBoardTasks({ includeArchived })
          sendJson(res, 200, result)
          return
        }

        if (method === 'POST') {
          if (!provider.createBoardTask) {
            sendJson(res, 501, { error: 'Task board creation unavailable' })
            return
          }
          const body = await readJsonBody<TaskBoardCreateInput>(req)
          const item = await provider.createBoardTask(body)
          sendJson(res, 201, { item })
          return
        }

        if (method === 'PATCH') {
          if (!provider.updateBoardTask) {
            sendJson(res, 501, { error: 'Task board update unavailable' })
            return
          }
          const body = await readJsonBody<TaskBoardUpdateInput>(req)
          const item = await provider.updateBoardTask(body)
          sendJson(res, 200, { item })
          return
        }

        if (method === 'DELETE') {
          const id = parseQuery(req.url).get('id')?.trim() ?? ''
          if (!id) {
            sendJson(res, 400, { error: 'Missing task id query parameter' })
            return
          }
          if (!provider.deleteBoardTask) {
            sendJson(res, 501, { error: 'Task board deletion unavailable' })
            return
          }
          const result = await provider.deleteBoardTask(id)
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
      path: '/plugins/workbench-analytics/board/sync-github',
      handler: guard(async (req, res) => {
        if ((req.method ?? 'POST').toUpperCase() !== 'POST') {
          sendJson(res, 405, { error: 'Method Not Allowed' })
          return
        }
        if (!provider.syncBoardFromGitHub) {
          sendJson(res, 501, { error: 'Board GitHub sync unavailable' })
          return
        }
        const body = await readJsonBody<TaskBoardSyncGitHubRequest>(req)
        const result = await provider.syncBoardFromGitHub(body)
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
