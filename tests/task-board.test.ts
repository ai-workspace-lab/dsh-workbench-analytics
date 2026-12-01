import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { apply as applyWorkbench, WorkbenchTaskBoardService } from '../src/index.js'
import type { TaskBoardListResponse } from '../src/types.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((d) => rm(d, { recursive: true, force: true })))
})

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'wb-board-test-'))
  tempDirs.push(dir)
  return dir
}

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

describe('workbench-analytics task board store and routes', () => {
  it('migrates legacy task-board/ledger-v2.json tasks and supports idempotent GitHub sync-to-board', async () => {
    const home = await makeTempHome()
    await mkdir(path.join(home, 'task-board'), { recursive: true })
    await writeFile(
      path.join(home, 'task-board', 'ledger-v2.json'),
      JSON.stringify({
        schemaVersion: 7,
        tasks: [
          {
            id: 'legacy-1',
            title: 'Legacy task from standalone board',
            description: 'Migrated item',
            status: 'in_progress',
            priority: 'high',
            projectName: 'xworkmate-app',
          },
        ],
      }),
      'utf8',
    )

    const board = new WorkbenchTaskBoardService(home, { nowFn: () => 1_796_130_000_000 })
    const initial = await board.list()
    expect(initial.items).toHaveLength(1)
    expect(initial.items[0]!.title).toBe('Legacy task from standalone board')
    expect(initial.items[0]!.status).toBe('in_progress')

    const snapshot = {
      syncedAtMs: 1_796_130_000_000,
      login: 'shenlan',
      apiBaseUrl: 'https://api.github.com',
      organizations: [],
      projects: [],
      repos: [],
      issues: [
        {
          id: 1,
          number: 7,
          repoFullName: 'ai-workspace-lab/xworkmate-app',
          owner: 'ai-workspace-lab',
          title: 'Sync GitHub Issues into Kanban',
          state: 'open' as const,
          kind: 'issue' as const,
          htmlUrl: 'https://github.com/ai-workspace-lab/xworkmate-app/issues/7',
          author: 'shenlan',
          assignees: ['shenlan'],
          labels: ['p1', 'enhancement'],
          taskTotal: 2,
          taskDone: 1,
          updatedAt: '2026-12-01T12:00:00Z',
          createdAt: '2026-12-01T10:00:00Z',
        },
      ],
    }

    // First import creates new 'todo' card with priority 'high' (from p1 label).
    const firstSync = await board.syncFromGitHubSnapshot(snapshot)
    expect(firstSync.imported).toBe(1)
    expect(firstSync.updated).toBe(0)
    const ghCard = firstSync.board.items.find(
      (i) => i.githubRef === 'ai-workspace-lab/xworkmate-app#7',
    )!
    expect(ghCard.status).toBe('todo')
    expect(ghCard.priority).toBe('high')

    // User moves card to 'in_progress'; re-sync while open preserves 'in_progress'.
    await board.update({ id: ghCard.id, status: 'in_progress' })
    const secondSync = await board.syncFromGitHubSnapshot(snapshot)
    expect(secondSync.imported).toBe(0)
    expect(
      secondSync.board.items.find((i) => i.id === ghCard.id)!.status,
    ).toBe('in_progress')

    // When GitHub issue closes, re-sync moves card to 'done'.
    const thirdSync = await board.syncFromGitHubSnapshot({
      ...snapshot,
      issues: [{ ...snapshot.issues[0]!, state: 'closed' }],
    })
    expect(thirdSync.updated).toBe(1)
    expect(thirdSync.board.items.find((i) => i.id === ghCard.id)!.status).toBe('done')
  })

  it('handles board CRUD over HTTP and enforces verifyDesktop', async () => {
    const home = await makeTempHome()
    const ctx = new Context()
    let verifyAllowed = true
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
        return () => routes.delete(route.path)
      }
      async verifyDesktop() {
        return verifyAllowed
      }
    }

    ctx.plugin(MockWebServer)
    applyWorkbench(ctx, { dshHome: home })
    await new Promise((r) => setTimeout(r, 0))

    const handler = routes.get('/plugins/workbench-analytics/board')!
    expect(handler).toBeTypeOf('function')

    // 1. POST create invalid title -> 400
    {
      const cap = captureRes()
      await handler(
        createJsonReq('POST', '/plugins/workbench-analytics/board', { title: '   ' }),
        cap.res,
      )
      expect(cap.read().statusCode).toBe(400)
    }

    // 2. POST valid create -> 201
    let createdId = ''
    {
      const cap = captureRes()
      await handler(
        createJsonReq('POST', '/plugins/workbench-analytics/board', {
          title: '发布 Kanban Tab',
          project: 'dsh-workbench-analytics',
          status: 'todo',
          priority: 'high',
        }),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(201)
      createdId = (out.json.item as { id: string }).id
      expect(createdId).toBeTruthy()
    }

    // 3. PATCH move to in_progress -> 200
    {
      const cap = captureRes()
      await handler(
        createJsonReq('PATCH', '/plugins/workbench-analytics/board', {
          id: createdId,
          status: 'in_progress',
        }),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(200)
      expect((out.json.item as { status: string }).status).toBe('in_progress')
    }

    // 4. GET list -> 200
    {
      const cap = captureRes()
      await handler(
        createJsonReq('GET', '/plugins/workbench-analytics/board?includeArchived=false'),
        cap.res,
      )
      const out = cap.read()
      expect(out.statusCode).toBe(200)
      const board = out.json as unknown as TaskBoardListResponse
      expect(board.counts.in_progress).toBe(1)
      expect(board.items).toHaveLength(1)
    }

    // 5. DELETE -> 200
    {
      const cap = captureRes()
      await handler(
        createJsonReq('DELETE', `/plugins/workbench-analytics/board?id=${encodeURIComponent(createdId)}`),
        cap.res,
      )
      expect(cap.read().statusCode).toBe(200)
      expect(cap.read().json.deleted).toBe(true)
    }

    // 6. Forbidden when verifyDesktop is false
    verifyAllowed = false
    {
      const cap = captureRes()
      await handler(createJsonReq('GET', '/plugins/workbench-analytics/board'), cap.res)
      expect(cap.read().statusCode).toBe(403)
    }
  })
})
