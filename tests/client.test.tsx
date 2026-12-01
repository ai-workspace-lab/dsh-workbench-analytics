import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { aggregateWorkbenchSummary } from '../src/aggregator.js'
import { WorkbenchAnalyticsPage } from '../src/client/WorkbenchAnalyticsPage.js'

describe('workbench-analytics client UI', () => {
  it('renders 5-tab dashboard, KPI grid, 52-week heatmap, 7d trend, rhythm, and AI suggestions', () => {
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
      createElement(WorkbenchAnalyticsPage, { initialSummary: summary }),
    )

    expect(html).toContain('数据总览')
    expect(html).toContain('模型分析')
    expect(html).toContain('我的待办')
    expect(html).toContain('项目 / 专项')
    expect(html).toContain('收件箱')
    expect(html).toContain('工作洞察')
    expect(html).toContain('7 日工作负荷趋势')
    expect(html).toContain('本周节奏')
    expect(html).toContain('AI 整理建议')
    expect(html).toContain('最近 TaskThreads')
    expect(html).toContain('qwen2.5-coder:latest')
  })
})
