import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { aggregateWorkbenchSummary, readDshSessionsFromHome } from '../src/aggregator.js'
import { aggregateModelAnalytics } from '../src/model-analytics.js'
import type { SessionCallRecord, SessionRecordInput } from '../src/types.js'

const DAY_MS = 24 * 60 * 60 * 1000

describe('model analytics aggregation & DSH v4 parsing', () => {
  it('parses DSH v4 zstd sessions into call records with stream timings, cache hit rate, reasoning effort, compaction, and errors', () => {
    const zstdFn = (zlib as unknown as { zstdCompressSync?: (b: Buffer) => Buffer }).zstdCompressSync
    if (typeof zstdFn !== 'function') {
      return
    }

    const tempHome = mkdtempSync(join(tmpdir(), 'dsh-ma-v4-'))
    try {
      const wsDir = join(tempHome, 'sessions', '--Users-dev-xconnect-app--')
      const sessDir = join(wsDir, 'session-v4-demo')
      mkdirSync(sessDir, { recursive: true })

      const t0 = new Date(2026, 11, 15, 16, 0, 0, 0).getTime()
      const frame1 = zstdFn(
        Buffer.from(
          [
            JSON.stringify({ type: 'session', version: 4, id: 'session-v4-demo', createdAt: t0 }),
            JSON.stringify({
              type: 'model/selection',
              time: t0 + 100,
              data: { provider: 'nvidia-nim', model: 'moonshotai/kimi-k3.1-pro', reasoningEffort: 'high' },
            }),
            JSON.stringify({ type: 'session/title', time: t0 + 200, data: { title: 'XConnect Audit' } }),
          ].join('\n') + '\n',
        ),
      )

      const frame2 = zstdFn(
        Buffer.from(
          [
            JSON.stringify({
              type: 'request/header',
              time: t0 + 500,
              data: {
                header: {
                  config: { provider: 'nvidia-nim', model: 'moonshotai/kimi-k3.1-pro', reasoningEffort: 'high' },
                },
              },
            }),
            JSON.stringify({ type: 'turn/start', time: t0 + 600, data: { turn: 1 } }),
            JSON.stringify({ type: 'step/start', time: t0 + 1000, data: { turn: 1, step: 1 } }),
            JSON.stringify({
              type: 'assistant/message',
              time: t0 + 10500,
              data: {
                turn: 1,
                step: 1,
                usage: {
                  inputTokens: 2000,
                  outputTokens: 600,
                  reasoningTokens: 240,
                  cacheReadTokens: 8000,
                  cacheWriteTokens: 0,
                  totalTokens: 10600,
                },
                message: {
                  role: 'assistant',
                  source: { provider: 'nvidia-nim', model: 'moonshotai/kimi-k3.1-pro' },
                  content: [
                    { type: 'reasoning', text: 'Inspecting request pipeline and cache tokens.' },
                    { type: 'text', text: 'Audit complete: cache hit rate is healthy.' },
                  ],
                },
                stream: [
                  { type: 'chunk', time: t0 + 2500, chunk: { type: 'block-start', index: 0, blockType: 'reasoning' } },
                  { type: 'reasoning-chunks', time0: t0 + 2500, index: 0, dt: [1500, 1500] },
                  { type: 'chunk', time: t0 + 5500, chunk: { type: 'block-end', index: 0 } },
                  { type: 'chunk', time: t0 + 5600, chunk: { type: 'block-start', index: 1, blockType: 'text' } },
                  { type: 'text-chunks', time0: t0 + 5600, index: 1, dt: [4900] },
                  { type: 'chunk', time: t0 + 10500, chunk: { type: 'block-end', index: 1 } },
                ],
              },
            }),
            JSON.stringify({
              type: 'compaction/summary',
              time: t0 + 12000,
              data: {
                provider: 'nvidia-nim',
                model: 'google/gemma-4-31b-it',
                usage: {
                  inputTokens: 1000,
                  outputTokens: 150,
                  reasoningTokens: 0,
                  cacheReadTokens: 3000,
                  totalTokens: 4150,
                },
              },
            }),
            JSON.stringify({ type: 'step/start', time: t0 + 13000, data: { turn: 2, step: 1 } }),
            JSON.stringify({
              type: 'assistant/attempt',
              time: t0 + 14200,
              data: {
                turn: 2,
                step: 1,
                stream: [
                  {
                    type: 'chunk',
                    time: t0 + 14200,
                    chunk: {
                      type: 'finish',
                      reason: {
                        kind: 'error',
                        failure: {
                          message: 'NVIDIA NIM does not serve this model',
                          code: 'UNSUPPORTED_MODEL',
                          status: 404,
                        },
                      },
                    },
                  },
                ],
              },
            }),
          ].join('\n') + '\n',
        ),
      )

      writeFileSync(join(sessDir, 'session.v4.jsonl.zstd'), Buffer.concat([frame1, frame2]))

      const sessions = readDshSessionsFromHome(tempHome)
      expect(sessions).toHaveLength(1)
      const sess = sessions[0]!
      expect(sess.calls).toHaveLength(3)

      const summary = aggregateWorkbenchSummary(sessions, 'all', t0 + 60_000)
      const ma = summary.modelAnalytics!
      expect(ma.kpis.totalCalls).toBe(3)
      expect(ma.kpis.conversationCount).toBe(1)
      expect(ma.kpis.errorCount).toBe(1)
      expect(ma.kpis.slowCount).toBe(1) // 9500ms >= 8000ms
      expect(ma.kpis.uncachedInputTokens).toBe(3000)
      expect(ma.kpis.outputTokens).toBe(750)
      expect(ma.kpis.reasoningTokens).toBe(240)
      expect(ma.kpis.replyOutputTokens).toBe(510)
      expect(ma.kpis.cacheReadTokens).toBe(11000)
      expect(ma.kpis.totalTokens).toBe(14750)
      expect(ma.kpis.nonCachedTokens).toBe(3750)
      // 11000 / (11000 + 3000) = 78.6%
      expect(ma.kpis.cacheHitRatePercent).toBe(78.6)
      expect(ma.kpis.avgTtftMs).toBe(1500)

      expect(ma.hourlyTrend).toHaveLength(24)
      expect(ma.hourlyTrend[16]?.calls).toBe(3)
      expect(ma.activityHeatmap.cells).toHaveLength(7 * 24)
      expect(ma.activityHeatmap.peakWindowCalls).toBe(3)

      expect(ma.modelDistribution.some((m) => m.key === 'nvidia-nim/moonshotai/kimi-k3.1-pro')).toBe(true)
      expect(ma.reasoningDistribution.some((r) => r.key === 'high')).toBe(true)
      expect(ma.sourceDistribution.some((s) => s.key === 'compaction')).toBe(true)

      const firstCall = ma.records.find((r) => r.status === 'ok' && r.sourceKind === 'conversation')!
      expect(firstCall.sessionTitle).toBe('XConnect Audit')
      expect(firstCall.ttftMs).toBe(1500)
      expect(firstCall.thinkingMs).toBe(3000)
      expect(firstCall.generationMs).toBe(4900)
      expect(firstCall.durationMs).toBe(9500)
      expect(firstCall.reasoningPreview).toContain('Inspecting request pipeline')
      expect(firstCall.replyPreview).toContain('Audit complete')

      const errCall = ma.records.find((r) => r.status === 'error')!
      expect(errCall.errorCode).toBe('UNSUPPORTED_MODEL')
      expect(errCall.errorStatus).toBe(404)
    } finally {
      rmSync(tempHome, { recursive: true, force: true })
    }
  })

  it('computes period-over-period deltas for 7d vs prior 7d and nulls deltas for all', () => {
    const now = new Date(2026, 11, 15, 19, 0, 0, 0).getTime()
    const makeCall = (id: string, ts: number, input: number, output: number, cache: number): SessionCallRecord => ({
      id,
      sessionId: 's1',
      sessionTitle: 'Delta Session',
      project: 'xworkmate-app',
      provider: 'google',
      model: 'google/gemini-4-hydrogen',
      timestampMs: ts,
      reasoningEffort: 'medium',
      sourceKind: 'conversation',
      uncachedInputTokens: input,
      outputTokens: output,
      reasoningTokens: Math.round(output * 0.4),
      replyOutputTokens: output - Math.round(output * 0.4),
      cacheReadTokens: cache,
      cacheWriteTokens: 0,
      totalTokens: input + output + cache,
      ttftMs: 1200,
      thinkingMs: 1000,
      generationMs: 2000,
      durationMs: 4200,
      tokensPerSec: 120,
      status: 'ok',
    })

    const threads: SessionRecordInput[] = [
      {
        id: 's1',
        title: 'Delta Session',
        project: 'xworkmate-app',
        model: 'google/gemini-4-hydrogen',
        status: 'in_progress',
        messageCount: 4,
        totalTokens: 25000,
        artifactCount: 0,
        createdAtMs: now - 10 * DAY_MS,
        updatedAtMs: now - 1 * DAY_MS,
        calls: [
          // Prior 7d window
          makeCall('c-prev', now - 10 * DAY_MS, 1000, 500, 8500), // 10,000 total, 89.5% hit
          // Current 7d window
          makeCall('c-curr', now - 1 * DAY_MS, 1500, 1000, 12500), // 15,000 total, 89.3% hit
        ],
      },
    ]

    const sevenDay = aggregateModelAnalytics(threads, '7d', now)
    expect(sevenDay.kpis.totalCalls).toBe(1)
    expect(sevenDay.kpis.deltas.totalTokensPct).toBe(50) // 15000 vs 10000 => +50%
    expect(sevenDay.kpis.deltas.inputTokensPct).toBe(50) // 1500 vs 1000 => +50%
    expect(sevenDay.kpis.deltas.outputTokensPct).toBe(100) // 1000 vs 500 => +100%

    const allTime = aggregateModelAnalytics(threads, 'all', now)
    expect(allTime.kpis.totalCalls).toBe(2)
    expect(allTime.kpis.deltas.totalTokensPct).toBeNull()
    expect(allTime.kpis.deltas.cacheHitRatePts).toBeNull()
  })

  it('synthesizes fallback call records for legacy SessionRecordInput fixtures without calls', () => {
    const now = Date.UTC(2026, 11, 15, 12, 0, 0)
    const threads: SessionRecordInput[] = [
      {
        id: 'legacy-1',
        title: 'Legacy Session',
        project: 'workspaces',
        model: 'qwen2.5-coder:latest',
        status: 'completed',
        messageCount: 4,
        totalTokens: 2400,
        artifactCount: 1,
        createdAtMs: now - 3600_000,
        updatedAtMs: now - 1800_000,
      },
    ]

    const ma = aggregateModelAnalytics(threads, 'all', now)
    expect(ma.kpis.totalCalls).toBe(1)
    expect(ma.kpis.totalTokens).toBe(2400)
    expect(ma.records[0]?.model).toBe('qwen2.5-coder:latest')
    expect(ma.records[0]?.project).toBe('workspaces')
  })
})
