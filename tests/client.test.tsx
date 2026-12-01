import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { aggregateWorkbenchSummary } from '../src/aggregator.js'
import * as clientPlugin from '../src/client/index.js'
import { WorkbenchAnalyticsPage } from '../src/client/WorkbenchAnalyticsPage.js'

describe('workbench-analytics client UI', () => {
  it('renders 6-tab dashboard including merged 自动化任务 tab, KPI grid, heatmap, and insights', () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0)
    const summary = aggregateWorkbenchSummary(
      [
        {
          id: 'draft-179611',
          title: '新对话',
          project: 'xworkmate-app',
          model: 'qwen2.5-coder:latest',
          status: 'pending',
          messageCount: 2,
          totalTokens: 0,
          artifactCount: 0,
          createdAtMs: now - 3600_000,
          updatedAtMs: now - 1800_000,
        },
      ],
      'all',
      now,
    )

    const html = renderToStaticMarkup(
      createElement(WorkbenchAnalyticsPage, {
        initialSummary: summary,
        initialSchedules: {
          available: true,
          items: [],
          counts: { all: 1, active: 1, paused: 0, ended: 0 },
        },
      }),
    )

    expect(html).toContain('数据总览')
    expect(html).toContain('模型分析')
    expect(html).toContain('我的待办')
    expect(html).toContain('项目 / 专项')
    expect(html).toContain('自动化任务')
    expect(html).toContain('收件箱')
    expect(html).toContain('工作洞察')
    expect(html).toContain('自动化与 GitHub 连接')
    expect(html).toContain('7 日工作负荷趋势')
    expect(html).toContain('本周节奏')
    expect(html).toContain('AI 整理建议')
    expect(html).toContain('最近 TaskThreads')
    expect(html).toContain('qwen2.5-coder:latest')
  })

  it('renders 自动化任务 tab content with schedule rule summary and controls', () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0)
    const summary = aggregateWorkbenchSummary([], 'all', now)
    const html = renderToStaticMarkup(
      createElement(WorkbenchAnalyticsPage, {
        initialSummary: summary,
        initialTab: 'schedules',
        onOpenSession: () => {},
        initialSchedules: {
          available: true,
          counts: { all: 1, active: 1, paused: 0, ended: 0 },
          items: [
            {
              id: 'sch-100',
              kind: 'daily',
              title: 'GitHub 组织日报同步',
              prompt: '拉取 ai-workspace-lab 组织下最新 Issue',
              status: 'active',
              scheduledAt: '2026-12-02T01:00:00.000Z',
              ruleSummary: '每天 09:00 (Asia/Shanghai)',
              targetKind: 'new_once',
              targetSessionId: 'sess-sched-1',
            },
          ],
        },
      }),
    )

    expect(html).toContain('data-wb-panel="schedules"')
    expect(html).toContain('GitHub 组织日报同步')
    expect(html).toContain('每天 09:00 (Asia/Shanghai)')
    expect(html).toContain('立即运行')
    expect(html).toContain('暂停')
    expect(html).toContain('打开会话')
  })

  it('renders GitHub organizations, projects, repos, and issues in 项目/专项 and 我的待办 tabs', () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0)
    const summary = aggregateWorkbenchSummary([], 'all', now)
    const githubData = {
      status: {
        connectorAvailable: true,
        configured: true,
        enabled: true,
        connected: true,
        accountLabel: '@shenlan',
        login: 'shenlan',
        apiBaseUrl: 'https://api.github.com',
        lastSyncAtMs: now,
        counts: { organizations: 1, projects: 1, repos: 1, issues: 1, openTasks: 1 },
      },
      snapshot: {
        syncedAtMs: now,
        login: 'shenlan',
        apiBaseUrl: 'https://api.github.com',
        organizations: [
          {
            login: 'ai-workspace-lab',
            name: 'AI Workspace Lab',
            description: 'Lab org',
            htmlUrl: 'https://github.com/ai-workspace-lab',
          },
        ],
        projects: [
          {
            id: 'proj-1',
            number: 5,
            title: 'XWorkmate DSH Release',
            owner: 'ai-workspace-lab',
            ownerType: 'org' as const,
            shortDescription: 'Main tracker',
            url: 'https://github.com/orgs/ai-workspace-lab/projects/5',
            closed: false,
            itemCount: 8,
            updatedAt: '2026-12-01T12:00:00Z',
          },
        ],
        repos: [
          {
            id: 1,
            fullName: 'ai-workspace-lab/xworkmate-app',
            owner: 'ai-workspace-lab',
            name: 'xworkmate-app',
            description: 'Desktop shell',
            htmlUrl: 'https://github.com/ai-workspace-lab/xworkmate-app',
            isPrivate: false,
            defaultBranch: 'main',
            language: 'Dart',
            openIssuesCount: 3,
            stargazersCount: 20,
            updatedAt: '2026-12-01T12:00:00Z',
            isOrgRepo: true,
          },
        ],
        issues: [
          {
            id: 99,
            number: 42,
            repoFullName: 'ai-workspace-lab/xworkmate-app',
            owner: 'ai-workspace-lab',
            title: 'Sync GitHub Issues inside Workbench',
            state: 'open' as const,
            kind: 'issue' as const,
            htmlUrl: 'https://github.com/ai-workspace-lab/xworkmate-app/issues/42',
            author: 'shenlan',
            assignees: ['shenlan'],
            labels: ['feature'],
            taskTotal: 3,
            taskDone: 2,
            updatedAt: '2026-12-01T12:00:00Z',
            createdAt: '2026-12-01T09:00:00Z',
          },
        ],
      },
    }

    const projectsHtml = renderToStaticMarkup(
      createElement(WorkbenchAnalyticsPage, {
        initialSummary: summary,
        initialTab: 'projects',
        initialGitHub: githubData,
      }),
    )
    expect(projectsHtml).toContain('AI Workspace Lab (ai-workspace-lab)')
    expect(projectsHtml).toContain('XWorkmate DSH Release #5')
    expect(projectsHtml).toContain('ai-workspace-lab/xworkmate-app')

    const todosHtml = renderToStaticMarkup(
      createElement(WorkbenchAnalyticsPage, {
        initialSummary: summary,
        initialTab: 'todos',
        initialGitHub: githubData,
        onStartPrompt: () => {},
      }),
    )
    expect(todosHtml).toContain('Sync GitHub Issues inside Workbench')
    expect(todosHtml).toContain('任务清单 2/3')
    expect(todosHtml).toContain('在 DSH 中处理')
  })

  it('registers sidebar and main slots on a real Cordis Context without throwing on optional layout', async () => {
    const ctx = new Context()
    const registered: Array<Record<string, unknown>> = []
    const selectedPanels: Array<string | null> = []
    let activePanelId: string | null = 'schedules'
    const listeners = new Set<() => void>()

    class MockSlots extends Service {
      constructor(c: Context) {
        super(c, 'slots')
      }
      inject(_name: string, factory: () => () => void) {
        return factory()
      }
      register(options: Record<string, unknown>) {
        registered.push(options)
        return () => {}
      }
    }

    class MockLayout extends Service {
      readonly panelInfo = {
        getSnapshot: () => ({ activePanelId }),
        subscribe: (fn: () => void) => {
          listeners.add(fn)
          return () => listeners.delete(fn)
        },
      }
      constructor(c: Context) {
        super(c, 'layout')
      }
      selectPanel(panelId: string | null) {
        activePanelId = panelId
        selectedPanels.push(panelId)
        for (const l of listeners) l()
      }
    }

    ctx.plugin(MockSlots)
    ctx.plugin(MockLayout)
    ctx.plugin(clientPlugin)
    await new Promise((r) => setTimeout(r, 20))

    expect(registered.some((o) => o.name === 'sidebar.panellist' && o.id === 'workbench-analytics')).toBe(true)
    expect(registered.some((o) => o.name === 'main' && o.key === 'workbench-analytics')).toBe(true)
    expect(selectedPanels).toContain('workbench-analytics')
  })
})
