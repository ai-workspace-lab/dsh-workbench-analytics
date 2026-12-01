import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import {
  GitHubSyncError,
  parseTaskCheckboxes,
  validateGitHubApiBaseUrl,
  WorkbenchGitHubSyncService,
} from '../src/github-sync.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function makeTempHome(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'wb-gh-test-'))
  tempDirs.push(dir)
  return dir
}

describe('github-sync service', () => {
  it('parses markdown checklist tasks accurately', () => {
    const md = [
      '### Checklist',
      '- [x] Setup OAuth flow',
      '- [ ] Sync org repositories',
      '* [X] Add unit tests',
      '1. [ ] Verify dark theme',
    ].join('\n')
    expect(parseTaskCheckboxes(md)).toEqual({ taskTotal: 4, taskDone: 2 })
    expect(parseTaskCheckboxes(null)).toEqual({ taskTotal: 0, taskDone: 0 })
  })

  it('rejects insecure non-loopback HTTP base URLs', () => {
    expect(validateGitHubApiBaseUrl('https://api.github.com/')).toBe('https://api.github.com')
    expect(validateGitHubApiBaseUrl('http://127.0.0.1:4000')).toBe('http://127.0.0.1:4000')
    expect(() => validateGitHubApiBaseUrl('http://evil.example.com/api')).toThrow(GitHubSyncError)
  })

  it('fails closed with 401 when GitHub connector has no credentials', async () => {
    const home = await makeTempHome()
    const ctx = new Context()
    let fetched = false
    const svc = new WorkbenchGitHubSyncService(ctx, home, {
      fetchFn: async () => {
        fetched = true
        return new Response('{}')
      },
    })

    const status = await svc.getStatus()
    expect(status.configured).toBe(false)
    expect(status.connected).toBe(false)
    await expect(svc.sync()).rejects.toMatchObject({ statusCode: 401 })
    expect(fetched).toBe(false)
  })

  it('syncs orgs, projects v2, repos, and issues using dsh-connectors credentials without leaking tokens', async () => {
    const home = await makeTempHome()
    const ctx = new Context()
    const secretToken = 'ghp_super_secret_token_should_never_leak_987654'

    class MockConnectors extends Service {
      constructor(c: Context) {
        super(c, 'connectors')
      }
      getInstanceSettings(id: string) {
        if (id === 'github') {
          return { enabled: true, authMethod: 'oidc', baseUrl: 'https://api.github.com' }
        }
        return { enabled: false }
      }
      findDefinition() {
        return { defaultBaseUrl: 'https://api.github.com', defaultEnvRef: 'GITHUB_TOKEN' }
      }
      async listViews() {
        return [
          {
            definition: { id: 'github', defaultBaseUrl: 'https://api.github.com' },
            settings: { enabled: true },
            credential: { configured: true, source: 'dsh-credentials' },
            runtime: { state: 'connected', accountLabel: '@shenlan-dev' },
          },
        ]
      }
    }

    class MockCredentials extends Service {
      constructor(c: Context) {
        super(c, 'credentials')
      }
      async readRecord(key: string) {
        if (key === 'connectors/github') {
          return {
            kind: 'grant',
            payload: { accessToken: secretToken, accountLabel: '@shenlan-dev' },
          }
        }
        return undefined
      }
      async describeRecord() {
        return { configured: true }
      }
    }

    ctx.plugin(MockConnectors)
    ctx.plugin(MockCredentials)
    await new Promise((r) => setTimeout(r, 0))

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      const headers = new Headers(init?.headers)
      expect(headers.get('Authorization')).toBe(`Bearer ${secretToken}`)

      const jsonRes = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
        })

      if (url === 'https://api.github.com/user') {
        return jsonRes({ login: 'shenlan-dev' })
      }
      if (url.startsWith('https://api.github.com/user/orgs')) {
        return jsonRes([
          {
            login: 'ai-workspace-lab',
            name: 'AI Workspace Lab',
            description: 'DSH Distro & Plugins',
            html_url: 'https://github.com/ai-workspace-lab',
          },
        ])
      }
      if (url.startsWith('https://api.github.com/user/repos')) {
        return jsonRes([
          {
            id: 101,
            full_name: 'ai-workspace-lab/xworkmate-app',
            name: 'xworkmate-app',
            owner: { login: 'ai-workspace-lab' },
            description: 'Thin Flutter shell for DSH',
            html_url: 'https://github.com/ai-workspace-lab/xworkmate-app',
            private: false,
            default_branch: 'main',
            language: 'Dart',
            open_issues_count: 2,
            stargazers_count: 42,
            updated_at: '2026-12-01T11:00:00Z',
          },
        ])
      }
      if (url.startsWith('https://api.github.com/orgs/ai-workspace-lab/repos')) {
        return jsonRes([
          {
            id: 102,
            full_name: 'ai-workspace-lab/dsh-workbench-analytics',
            name: 'dsh-workbench-analytics',
            owner: { login: 'ai-workspace-lab' },
            description: 'Workbench plugin',
            html_url: 'https://github.com/ai-workspace-lab/dsh-workbench-analytics',
            private: false,
            default_branch: 'main',
            language: 'TypeScript',
            open_issues_count: 1,
            stargazers_count: 18,
            updated_at: '2026-12-01T12:00:00Z',
          },
        ])
      }
      if (url.startsWith('https://api.github.com/issues?')) {
        return jsonRes([
          {
            id: 501,
            number: 12,
            title: 'Merge schedule plugin tab into Workbench',
            body: '- [x] Host ScheduleBridge\n- [ ] Add GitHub connector sync',
            state: 'open',
            html_url: 'https://github.com/ai-workspace-lab/dsh-workbench-analytics/issues/12',
            user: { login: 'shenlan-dev' },
            assignees: [{ login: 'shenlan-dev' }],
            labels: [{ name: 'enhancement' }],
            repository: { full_name: 'ai-workspace-lab/dsh-workbench-analytics' },
            updated_at: '2026-12-01T12:30:00Z',
            created_at: '2026-12-01T08:00:00Z',
          },
        ])
      }
      if (url.startsWith('https://api.github.com/repos/')) {
        return jsonRes([])
      }
      if (url === 'https://api.github.com/graphql') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { variables?: { login?: string } }
        if (body.variables?.login === 'ai-workspace-lab') {
          return jsonRes({
            data: {
              organization: {
                projectsV2: {
                  nodes: [
                    {
                      id: 'PVT_org_1',
                      number: 3,
                      title: 'Q4 DSH Roadmap',
                      shortDescription: 'Distro & Connectors',
                      url: 'https://github.com/orgs/ai-workspace-lab/projects/3',
                      closed: false,
                      updatedAt: '2026-12-01T12:00:00Z',
                      items: { totalCount: 14 },
                    },
                  ],
                },
              },
            },
          })
        }
        return jsonRes({
          data: {
            viewer: {
              projectsV2: {
                nodes: [],
              },
            },
          },
        })
      }
      return jsonRes({}, 404)
    }

    const svc = new WorkbenchGitHubSyncService(ctx, home, {
      fetchFn: mockFetch,
      nowFn: () => 1_796_129_000_000,
    })

    const result = await svc.sync()
    expect(result.status.connected).toBe(true)
    expect(result.status.login).toBe('shenlan-dev')
    expect(result.status.counts).toEqual({
      organizations: 1,
      projects: 1,
      repos: 2,
      issues: 1,
      openTasks: 1,
    })
    expect(result.snapshot?.organizations[0]!.login).toBe('ai-workspace-lab')
    expect(result.snapshot?.projects[0]!.title).toBe('Q4 DSH Roadmap')
    expect(result.snapshot?.issues[0]!.taskTotal).toBe(2)
    expect(result.snapshot?.issues[0]!.taskDone).toBe(1)

    // Verify zero token leaks in memory output or persisted JSON file.
    expect(JSON.stringify(result)).not.toContain(secretToken)
    const persisted = await readFile(
      path.join(home, 'storages', 'workbench-analytics-github.json'),
      'utf8',
    )
    expect(persisted).not.toContain(secretToken)

    const cached = await svc.getData()
    expect(cached.snapshot?.repos).toHaveLength(2)
  })

  it('degrades gracefully when GitHub Projects v2 lacks read:project scope', async () => {
    const home = await makeTempHome()
    const ctx = new Context()

    class MockCreds extends Service {
      constructor(c: Context) {
        super(c, 'credentials')
      }
      async readRecord() {
        return { kind: 'api-key', key: 'ghp_scope_limited_token_12345' }
      }
    }
    ctx.plugin(MockCreds)
    await new Promise((r) => setTimeout(r, 0))

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      const jsonRes = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status })

      if (url === 'https://api.github.com/user') return jsonRes({ login: 'octo' })
      if (url.startsWith('https://api.github.com/user/orgs')) return jsonRes([])
      if (url.startsWith('https://api.github.com/user/repos')) return jsonRes([])
      if (url.startsWith('https://api.github.com/issues')) return jsonRes([])
      if (url === 'https://api.github.com/graphql') {
        return jsonRes(
          {
            errors: [
              {
                type: 'INSUFFICIENT_SCOPES',
                message: 'Your token has not been granted the required scopes: read:project',
              },
            ],
          },
          200,
        )
      }
      return jsonRes({}, 404)
    }

    const svc = new WorkbenchGitHubSyncService(ctx, home, { fetchFn: mockFetch })
    const result = await svc.sync()
    expect(result.status.connected).toBe(true)
    expect(result.snapshot?.projects).toEqual([])
    expect(result.snapshot?.projectsV2Note).toContain('read:project')
  })
})
