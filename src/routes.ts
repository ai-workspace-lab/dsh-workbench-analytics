import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { WorkbenchAnalyticsSummary, WorkbenchTimeRange } from './types.js'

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
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.statusCode = statusCode
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

function parseTimeRange(rawUrl: string | undefined): WorkbenchTimeRange {
  if (!rawUrl) return 'all'
  try {
    const parsed = new URL(rawUrl, 'http://127.0.0.1')
    const range = parsed.searchParams.get('range')
    if (range === '7d' || range === '30d' || range === 'all') {
      return range
    }
  } catch {
    // Default to all.
  }
  return 'all'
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

  const unregister = server.register({
    kind: 'exact',
    path: '/plugins/workbench-analytics/summary',
    handler: async (req, res) => {
      if (!(await verify(req))) {
        sendJson(res, 403, { error: 'Forbidden' })
        return
      }
      try {
        const range = parseTimeRange(req.url)
        const summary = await provider.getSummary(range)
        sendJson(res, 200, { summary })
      } catch (error) {
        sendJson(res, 500, {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
  })

  return () => {
    unregister()
  }
}
