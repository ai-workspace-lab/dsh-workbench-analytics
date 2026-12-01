import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import {
  apply as applyWorkbench,
  WorkbenchScheduleBridge,
  type HostScheduleEntryLike,
} from '../src/index.js'
import type { WorkbenchScheduleListResponse } from '../src/types.js'

function createJsonReq(
  method: string,
  url: string,
  body?: unknown,
  host = '127.0.0.1',
): IncomingMessage {
  const raw = body !== undefined ? JSON.stringify(body) : ''
  const stream = Readable.from(raw ? [raw] : []) as unknown as IncomingMessage
  ;(stream as unknown as { method: string; url: string; headers: Record<string, string> }).method =
    method
  ;(stream as unknown as { url: string }).url = url
  ;(stream as unknown as { headers: Record<string, string> }).headers = { host }
  return stream
}

function captureRes(): {
  readonly res: ServerResponse
  readonly read: () => { statusCode: number; json: Record<string, unknown> }
} {
  let statusCode = 0
  let raw = ''
  const res = {
    setHeader() {},
    end(chunk?: string) {
      raw = chunk ?? ''
    },
    get statusCode() {
      return statusCode
    },
    set statusCode(code: number) {
      statusCode = code
    },
  } as unknown as ServerResponse
  return {
    res,
    read: () => ({
      statusCode,
      json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
    }),
  }
}

describe('workbench-analytics schedule bridge and routes', () => {
  it('returns available:false cleanly when host schedule service is absent', async () => {
    const ctx = new Context()
    const bridge = new WorkbenchScheduleBridge(ctx)
    const list = await bridge.list()
    expect(list.available).toBe(false)
    expect(list.items).toEqual([])
    expect(list.counts.all).toBe(0)
  })

  it('supports listing, creating, pausing, running, deleting, and clearing ended tasks over HTTP', async () => {
    const ctx = new Context()
    let verifyAllowed = true
    const routes = new Map<
      string,
      (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
    >()

    const store: HostScheduleEntryLike[] = [
      {
        id: 'sch-1',
        kind: 'daily',
        title: '每日巡检仓库',
        prompt: '检查今日 PR 与构建状态',
        status: 'active',
        time: '09:00:00',
        timeZone: 'Asia/Shanghai',
        scheduledAt: '2026-12-02T01:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        target: { kind: 'session', sessionId: 'sess-existing-1' },
      },
      {
        id: 'sch-2',
        kind: 'after',
        title: '旧一次性任务',
        prompt: '提醒查看构建',
        status: 'ended',
        afterSeconds: 300,
        scheduledAt: '2026-12-01T08:00:00.000Z',
        updatedAt: '2026-12-01T08:00:00.000Z',
        target: { kind: 'new_once', sessionId: 'sess-ended-2' },
      },
    ]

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
        return () => routes.delete(route.path)
      }
      async verifyDesktop() {
        return verifyAllowed
      }
    }

    class MockScheduleService extends Service {
      constructor(c: Context) {
        super(c, 'schedule')
      }
      async catalog() {
        return [...store]
      }
      async remoteCreate(req: Record<string, unknown>) {
        const timing = req.timing as { kind: HostScheduleEntryLike['kind']; every_seconds?: number }
        const entry: HostScheduleEntryLike = {
          id: `sch-${store.length + 1}`,
          kind: timing.kind,
          title: String(req.title),
          prompt: String(req.prompt),
          status: 'active',
          everySeconds: timing.every_seconds,
          scheduledAt: '2026-12-01T14:00:00.000Z',
          updatedAt: '2026-12-01T13:30:00.000Z',
          target: { kind: 'new_once', sessionId: 'sess-new-3' },
        }
        store.push(entry)
        return entry
      }
      async remoteEdit(req: Record<string, unknown>) {
        const idx = store.findIndex((s) => s.id === req.id)
        if (idx < 0) return { id: req.id, code: 'schedule_not_found' }
        if (req.action === 'delete') {
          store.splice(idx, 1)
          return { id: req.id, deleted: true }
        }
        const patch = req.patch as { active?: boolean }
        const curr = store[idx]!
        const next: HostScheduleEntryLike = {
          ...curr,
          status: patch.active === false ? 'paused' : 'active',
          updatedAt: '2026-12-01T13:35:00.000Z',
        }
        store[idx] = next
        return next
      }
      async run(req: { id: string }) {
        const found = store.find((s) => s.id === req.id)
        if (!found) return { id: req.id, code: 'schedule_not_found' }
        return found
      }
      async deleteInactive() {
        const before = store.length
        for (let i = store.length - 1; i >= 0; i -= 1) {
          if (store[i]!.status === 'ended') store.splice(i, 1)
        }
        return { deleted: before - store.length }
      }
    }

    ctx.plugin(MockWebServer)
    ctx.plugin(MockScheduleService)
    applyWorkbench(ctx, { dshHome: '/tmp/nonexistent-dsh-home-for-test' })
    await new Promise((resolve) => setTimeout(resolve, 0))

    const schedulesHandler = routes.get('/plugins/workbench-analytics/schedules')!
    const runHandler = routes.get('/plugins/workbench-analytics/schedules/run')!
    expect(schedulesHandler).toBeTypeOf('function')
    expect(runHandler).toBeTypeOf('function')

    // 1. GET list
    {
      const cap = captureRes()
      await schedulesHandler(createJsonReq('GET', '/plugins/workbench-analytics/schedules'), cap.res)
      const out = cap.read()
      expect(out.statusCode).toBe(200)
      const payload = out.json as unknown as WorkbenchScheduleListResponse
      expect(payload.available).toBe(true)
      expect(payload.counts).toEqual({ all: 2, active: 1, paused: 0, ended: 1 })
      expect(payload.items[0]!.ruleSummary).toContain('每天 09:00')
    }

    // 2. POST invalid interval -> 400
    {
      const cap = captureRes()
      await schedulesHandler(
        createJsonReq('POST', '/plugins/workbench-analytics/schedules', {
          title: 'Too fast',
          prompt: 'ping',
          timing: { kind: 'every', every_seconds: 10 },
        }),
        cap.res,
      )
      expect(cap.read().statusCode).toBe(400)
    }

    // 3. POST valid create -> 201
    {
      const cap = captureRes()
      await schedulesHandler(
        createJsonReq('POST', '/plugins/workbench-analytics/schedules', {
          title: '每 30 分钟同步',
          prompt: '同步 GitHub Issue',
          timing: { kind: 'every', every_seconds: 1800 },
        }),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(201)
      expect((out.json.item as { ruleSummary: string }).ruleSummary).toBe('每 30 分钟')
    }

    // 4. PATCH pause -> 200
    {
      const cap = captureRes()
      await schedulesHandler(
        createJsonReq('PATCH', '/plugins/workbench-analytics/schedules', {
          id: 'sch-1',
          active: false,
        }),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(200)
      expect((out.json.item as { status: string }).status).toBe('paused')
    }

    // 5. POST /run -> 200
    {
      const cap = captureRes()
      await runHandler(
        createJsonReq('POST', '/plugins/workbench-analytics/schedules/run', { id: 'sch-1' }),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(200)
      expect(out.json.status).toBe('delivered')
    }

    // 6. DELETE ?inactive=true -> removes sch-2
    {
      const cap = captureRes()
      await schedulesHandler(
        createJsonReq('DELETE', '/plugins/workbench-analytics/schedules?inactive=true'),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(200)
      expect(out.json.deleted).toBe(1)
    }

    // 7. DELETE ?id=sch-3 -> 200
    {
      const cap = captureRes()
      await schedulesHandler(
        createJsonReq('DELETE', '/plugins/workbench-analytics/schedules?id=sch-3'),
        cap.res,
      )
      expect(cap.read().statusCode).toBe(200)
    }

    // 8. Non-desktop forbidden -> 403
    verifyAllowed = false
    {
      const cap = captureRes()
      await schedulesHandler(createJsonReq('GET', '/plugins/workbench-analytics/schedules'), cap.res)
      expect(cap.read().statusCode).toBe(403)
    }
  })
})
