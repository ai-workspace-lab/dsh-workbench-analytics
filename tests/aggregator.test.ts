import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { aggregateWorkbenchSummary, readDshSessionsFromHome } from '../src/aggregator.js'
import type { SessionRecordInput } from '../src/types.js'

const DAY_MS = 24 * 60 * 60 * 1000

describe('workbench-analytics aggregator', () => {
  it('computes KPIs, time-range filtering, 7d trend, rhythm, and AI suggestions', () => {
    const now = Date.UTC(2026, 11, 1, 12, 0, 0)
    const threads: SessionRecordInput[] = [
      {
        id: 'draft-1',
        title: '新对话',
        project: 'xworkmate-app',
        model: 'qwen2.5-coder:latest',
        status: 'pending',
        messageCount: 2,
        totalTokens: 1200,
        artifactCount: 1,
        createdAtMs: now - 2 * DAY_MS,
        updatedAtMs: now - 1 * DAY_MS,
        pendingApproval: true,
      },
      {
        id: 'sess-2',
        title: '完成部署验证',
        project: 'dsh-distro',
        model: 'deepseek-chat',
        status: 'completed',
        messageCount: 6,
        totalTokens: 3400,
        artifactCount: 2,
        createdAtMs: now - 20 * DAY_MS,
        updatedAtMs: now - 15 * DAY_MS,
      },
      {
        id: 'sess-3',
        title: '历史归档任务',
        project: 'xworkmate-app',
        model: 'qwen2.5-coder:latest',
        status: 'completed',
        messageCount: 4,
        totalTokens: 900,
        artifactCount: 0,
        createdAtMs: now - 60 * DAY_MS,
        updatedAtMs: now - 45 * DAY_MS,
      },
    ]

    const allSummary = aggregateWorkbenchSummary(threads, 'all', now)
    expect(allSummary.kpis.taskThreads).toBe(3)
    expect(allSummary.kpis.messages).toBe(12)
    expect(allSummary.kpis.totalTokens).toBe(5500)
    expect(allSummary.kpis.pendingCount).toBe(1)
    expect(allSummary.kpis.archivedArtifacts).toBe(3)
    expect(allSummary.kpis.topModel).toBe('qwen2.5-coder:latest')
    expect(allSummary.heatmap.cells).toHaveLength(52 * 7)
    expect(allSummary.workload7d).toHaveLength(7)
    expect(allSummary.weeklyRhythm.completionRate).toBe(67)
    expect(allSummary.aiSuggestions[0]?.text).toContain('新对话')
    expect(allSummary.inbox[0]?.kind).toBe('approval')

    const weekSummary = aggregateWorkbenchSummary(threads, '7d', now)
    expect(weekSummary.kpis.taskThreads).toBe(1)
    expect(weekSummary.kpis.totalTokens).toBe(1200)
  })

  it('reads .jsonl and .v4.jsonl.zstd sessions from DSH_HOME', () => {
    const tempHome = mkdtempSync(join(tmpdir(), 'dsh-wb-test-'))
    try {
      const wsDir = join(tempHome, 'sessions', '--Users-dev-xworkmate-app--')
      const sessJsonlDir = join(wsDir, 'session-alpha')
      mkdirSync(sessJsonlDir, { recursive: true })
      writeFileSync(
        join(sessJsonlDir, 'session.jsonl'),
        [
          JSON.stringify({ type: 'session/title', title: 'Alpha Task', timestamp: 1_796_000_000_000 }),
          JSON.stringify({ type: 'user', model: 'deepseek-reasoner', timestamp: 1_796_000_010_000 }),
          JSON.stringify({
            type: 'turn/end',
            payload: { model: 'deepseek-reasoner', usage: { total_tokens: 420 } },
            timestamp: 1_796_000_020_000,
          }),
        ].join('\n'),
      )

      const zstdFn = (zlib as unknown as { zstdCompressSync?: (b: Buffer) => Buffer }).zstdCompressSync
      if (typeof zstdFn === 'function') {
        const sessZstdDir = join(wsDir, 'session-beta')
        mkdirSync(sessZstdDir, { recursive: true })
        // Concatenate two separate zstd frames matching DSH v4 append-only event log format.
        const frame1 = zstdFn(
          Buffer.from(
            [
              JSON.stringify({ type: 'session', version: 4, id: 'session-beta', createdAt: 1_796_050_000_000 }),
              JSON.stringify({ type: 'model/selection', time: 1_796_050_005_000, data: { provider: 'nvidia-nim', model: 'z-ai/glm-5.3-flash' } }),
            ].join('\n') + '\n',
          ),
        )
        const frame2 = zstdFn(
          Buffer.from(
            [
              JSON.stringify({ type: 'session/title', time: 1_796_050_010_000, data: { title: 'Beta Multi-Frame Zstd' } }),
              JSON.stringify({ type: 'user/message', time: 1_796_050_015_000, data: { content: [{ type: 'text', text: 'Run test' }] } }),
              JSON.stringify({ type: 'assistant/message', time: 1_796_050_020_000, data: { usage: { inputTokens: 1000, outputTokens: 250, totalTokens: 1250 }, message: { source: { provider: 'nvidia-nim', model: 'z-ai/glm-5.3-flash' } } } }),
            ].join('\n') + '\n',
          ),
        )
        writeFileSync(join(sessZstdDir, 'session.v4.jsonl.zstd'), Buffer.concat([frame1, frame2]))
      }

      const loaded = readDshSessionsFromHome(tempHome)
      const alpha = loaded.find((s) => s.id === 'alpha')
      expect(alpha).toBeDefined()
      expect(alpha?.title).toBe('Alpha Task')
      expect(alpha?.model).toBe('deepseek-reasoner')
      expect(alpha?.totalTokens).toBe(420)
      expect(alpha?.status).toBe('completed')

      if (typeof zstdFn === 'function') {
        const beta = loaded.find((s) => s.id === 'beta')
        expect(beta).toBeDefined()
        expect(beta?.title).toBe('Beta Multi-Frame Zstd')
        expect(beta?.model).toBe('nvidia-nim/z-ai/glm-5.3-flash')
        expect(beta?.messageCount).toBe(2)
        expect(beta?.totalTokens).toBe(1250)
      }
    } finally {
      rmSync(tempHome, { recursive: true, force: true })
    }
  })
})
