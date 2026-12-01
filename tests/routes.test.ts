import type { IncomingMessage, ServerResponse } from 'node:http'
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { apply as applyWorkbench } from '../src/index.js'
import type { WorkbenchAnalyticsSummary } from '../src/types.js'

describe('workbench-analytics routes', () => {
  it('registers /plugins/workbench-analytics/summary via apply() and respects time range', async () => {
    const ctx = new Context()
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
    >()

    class MockWebServer extends Service {
      constructor(c: Context) {
        super(c, 'webServer')
      }

      register(route: {
        kind: 'exact'
        path: string
        handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
      }) {
        routes.set(route.path, route.handler)
        return () => {
          routes.delete(route.path)
        }
      }

      async verifyDesktop() {
        return true
      }
    }

    ctx.plugin(MockWebServer)
    applyWorkbench(ctx, { dshHome: '/tmp/nonexistent-dsh-home-for-test' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const handler = routes.get('/plugins/workbench-analytics/summary')
    expect(handler).toBeTypeOf('function')

    let statusCode = 0
    let rawBody = ''
    const mockRes = {
      setHeader() {},
      end(chunk?: string) {
        rawBody = chunk ?? ''
      },
      get statusCode() {
        return statusCode
      },
      set statusCode(code: number) {
        statusCode = code
      },
    } as unknown as ServerResponse

    await handler!(
      {
        method: 'GET',
        url: '/plugins/workbench-analytics/summary?range=7d',
        headers: { host: '127.0.0.1' },
      } as IncomingMessage,
      mockRes,
    )

    expect(statusCode).toBe(200)
    const parsed = JSON.parse(rawBody) as { summary: WorkbenchAnalyticsSummary }
    expect(parsed.summary.range).toBe('7d')
    expect(parsed.summary.kpis.taskThreads).toBe(0)
    expect(parsed.summary.heatmap.cells).toHaveLength(52 * 7)

    expect(routes.has('/plugins/workbench-analytics/board')).toBe(true)
    expect(routes.has('/plugins/workbench-analytics/board/sync-github')).toBe(true)
    expect(routes.has('/plugins/workbench-analytics/github/status')).toBe(true)
    expect(routes.has('/plugins/workbench-analytics/github/data')).toBe(true)
    expect(routes.has('/plugins/workbench-analytics/github/sync')).toBe(true)

    const ghStatusHandler = routes.get('/plugins/workbench-analytics/github/status')!
    await ghStatusHandler(
      {
        method: 'GET',
        url: '/plugins/workbench-analytics/github/status',
        headers: { host: '127.0.0.1' },
      } as IncomingMessage,
      mockRes,
    )
    expect(statusCode).toBe(200)
    const ghParsed = JSON.parse(rawBody) as { status: { configured: boolean; counts: { repos: number } } }
    expect(ghParsed.status.configured).toBe(false)
    expect(ghParsed.status.counts.repos).toBe(0)
  })
})
