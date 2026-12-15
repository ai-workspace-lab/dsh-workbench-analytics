import type {
  DailyActivityCell,
  DistributionSlice,
  HeatmapMonthLabel,
  HourlyHeatmapCell,
  HourlyTrendPoint,
  ModelAnalyticsKpis,
  ModelAnalyticsSummary,
  ModelCallSourceKind,
  ReasoningEffortBucket,
  SessionCallRecord,
  SessionRecordInput,
  TokenComposition,
  WorkbenchTimeRange,
} from './types.js'

const DAY_MS = 24 * 60 * 60 * 1000
export const SLOW_REQUEST_THRESHOLD_MS = 8000
const DEFAULT_MAX_RECORDS = 500
const PREVIEW_MAX_LEN = 280

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readNum(obj: Record<string, unknown>, keys: readonly string[]): number {
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      return v
    }
  }
  return 0
}

function readStr(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim().length > 0) {
      return v.trim()
    }
  }
  return undefined
}

function toIsoDayLocal(ms: number): string {
  const d = new Date(ms)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function clampPreview(text: string): string | undefined {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return undefined
  return clean.length > PREVIEW_MAX_LEN ? `${clean.slice(0, PREVIEW_MAX_LEN)}…` : clean
}

export function normalizeReasoningEffort(raw: string | undefined): ReasoningEffortBucket {
  if (!raw) return 'none'
  const val = raw.trim().toLowerCase()
  if (val === 'max') return 'max'
  if (val === 'high') return 'high'
  if (val === 'medium') return 'medium'
  if (val === 'low') return 'low'
  return 'none'
}

export function formatReasoningEffortLabel(effort: ReasoningEffortBucket): string {
  switch (effort) {
    case 'max':
      return '极高'
    case 'high':
      return '高'
    case 'medium':
      return '中'
    case 'low':
      return '低'
    case 'none':
      return '默认'
  }
}

export interface NormalizedUsage {
  readonly uncachedInputTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly replyOutputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly totalTokens: number
}

export function normalizeUsageBreakdown(usage: Record<string, unknown>): NormalizedUsage {
  const cacheReadTokens = readNum(usage, ['cacheReadTokens', 'cache_read_tokens'])
  const cacheWriteTokens = readNum(usage, ['cacheWriteTokens', 'cache_write_tokens'])

  const promptDetails = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : undefined
  const legacyCached = promptDetails ? readNum(promptDetails, ['cached_tokens']) : 0
  const effectiveCacheRead = cacheReadTokens > 0 ? cacheReadTokens : legacyCached

  const rawInput = readNum(usage, ['uncachedInputTokens', 'uncached_input_tokens', 'inputTokens', 'input_tokens'])
  const legacyPrompt = rawInput === 0 ? readNum(usage, ['prompt_tokens']) : 0

  const rawOutput = readNum(usage, ['outputTokens', 'output_tokens', 'completion_tokens'])
  const completionDetails = isRecord(usage.completion_tokens_details)
    ? usage.completion_tokens_details
    : undefined
  const rawReasoning = readNum(usage, ['reasoningTokens', 'reasoning_tokens']) ||
    (completionDetails ? readNum(completionDetails, ['reasoning_tokens']) : 0)

  const reportedTotal = readNum(usage, ['totalTokens', 'total_tokens'])

  // In DSH v4, inputTokens is already uncached input tokens (totalTokens = input + output + cacheRead + cacheWrite).
  // In OpenAI-style logs, prompt_tokens includes cached_tokens so we subtract legacyCached if needed.
  let uncachedInputTokens = rawInput
  if (rawInput === 0 && legacyPrompt > 0) {
    uncachedInputTokens = legacyCached > 0 && legacyPrompt >= legacyCached
      ? legacyPrompt - legacyCached
      : legacyPrompt
  }

  const reasoningTokens = Math.min(rawOutput, rawReasoning)
  const replyOutputTokens = Math.max(0, rawOutput - reasoningTokens)
  const summed = uncachedInputTokens + rawOutput + effectiveCacheRead + cacheWriteTokens
  const totalTokens = reportedTotal > 0 ? reportedTotal : summed

  return {
    uncachedInputTokens,
    outputTokens: rawOutput,
    reasoningTokens,
    replyOutputTokens,
    cacheReadTokens: effectiveCacheRead,
    cacheWriteTokens,
    totalTokens,
  }
}

interface StreamTimingResult {
  readonly ttftMs: number | null
  readonly thinkingMs: number | null
  readonly generationMs: number | null
  readonly durationMs: number | null
  readonly decodeMs: number | null
}

function parseStreamTiming(
  stream: unknown,
  stepStartMs: number | undefined,
  eventTimeMs: number,
): StreamTimingResult {
  if (!Array.isArray(stream) || stream.length === 0) {
    const durationMs =
      stepStartMs !== undefined && eventTimeMs >= stepStartMs ? eventTimeMs - stepStartMs : null
    return {
      ttftMs: durationMs,
      thinkingMs: null,
      generationMs: null,
      durationMs,
      decodeMs: null,
    }
  }

  let firstChunkAt: number | undefined
  let lastChunkAt: number | undefined
  const blockTypes = new Map<number, string>()
  const blockStartAt = new Map<number, number>()
  const blockEndAt = new Map<number, number>()

  for (const entry of stream) {
    if (!isRecord(entry)) continue
    const entryType = readStr(entry, ['type'])

    if (entryType === 'chunk') {
      const t = readNum(entry, ['time'])
      if (t > 0) {
        if (firstChunkAt === undefined || t < firstChunkAt) firstChunkAt = t
        if (lastChunkAt === undefined || t > lastChunkAt) lastChunkAt = t
      }
      const chunk = isRecord(entry.chunk) ? entry.chunk : undefined
      if (chunk) {
        const cType = readStr(chunk, ['type'])
        const idx = typeof chunk.index === 'number' ? chunk.index : undefined
        if (cType === 'block-start' && idx !== undefined) {
          const bType = readStr(chunk, ['blockType'])
          if (bType) blockTypes.set(idx, bType)
          if (t > 0) blockStartAt.set(idx, t)
        } else if (cType === 'block-end' && idx !== undefined) {
          if (t > 0) blockEndAt.set(idx, t)
        }
      }
    } else if (entryType === 'reasoning-chunks' || entryType === 'text-chunks') {
      const t0 = readNum(entry, ['time0'])
      const idx = typeof entry.index === 'number' ? entry.index : undefined
      let span = 0
      if (Array.isArray(entry.dt)) {
        for (const d of entry.dt) {
          if (typeof d === 'number' && Number.isFinite(d) && d >= 0) span += d
        }
      }
      if (t0 > 0) {
        if (firstChunkAt === undefined || t0 < firstChunkAt) firstChunkAt = t0
        const tEnd = t0 + span
        if (lastChunkAt === undefined || tEnd > lastChunkAt) lastChunkAt = tEnd
        if (idx !== undefined) {
          if (!blockTypes.has(idx)) {
            blockTypes.set(idx, entryType === 'reasoning-chunks' ? 'reasoning' : 'text')
          }
          if (!blockStartAt.has(idx)) blockStartAt.set(idx, t0)
          if (!blockEndAt.has(idx)) blockEndAt.set(idx, tEnd)
        }
      }
    }
  }

  if (firstChunkAt !== undefined && eventTimeMs > (lastChunkAt ?? 0)) {
    lastChunkAt = eventTimeMs
  }

  let thinkingTotal = 0
  let hasThinking = false
  let generationTotal = 0
  let hasGeneration = false

  for (const [idx, bType] of blockTypes.entries()) {
    const start = blockStartAt.get(idx)
    const end = blockEndAt.get(idx)
    if (start !== undefined && end !== undefined && end >= start) {
      if (bType === 'reasoning' || bType === 'thinking') {
        thinkingTotal += end - start
        hasThinking = true
      } else if (bType === 'text') {
        generationTotal += end - start
        hasGeneration = true
      }
    }
  }

  const ttftMs =
    stepStartMs !== undefined && firstChunkAt !== undefined && firstChunkAt >= stepStartMs
      ? firstChunkAt - stepStartMs
      : null

  let durationMs: number | null = null
  if (stepStartMs !== undefined && lastChunkAt !== undefined && lastChunkAt >= stepStartMs) {
    durationMs = lastChunkAt - stepStartMs
  } else if (firstChunkAt !== undefined && lastChunkAt !== undefined && lastChunkAt >= firstChunkAt) {
    durationMs = lastChunkAt - firstChunkAt
  } else if (stepStartMs !== undefined && eventTimeMs >= stepStartMs) {
    durationMs = eventTimeMs - stepStartMs
  }

  const decodeMs =
    firstChunkAt !== undefined && lastChunkAt !== undefined && lastChunkAt > firstChunkAt
      ? lastChunkAt - firstChunkAt
      : durationMs

  return {
    ttftMs,
    thinkingMs: hasThinking ? thinkingTotal : null,
    generationMs: hasGeneration ? generationTotal : null,
    durationMs,
    decodeMs,
  }
}

function extractContentPreviews(content: unknown): {
  readonly reasoningPreview?: string
  readonly replyPreview?: string
} {
  if (!Array.isArray(content)) return {}
  const reasoningParts: string[] = []
  const replyParts: string[] = []
  for (const block of content) {
    if (!isRecord(block)) continue
    const bType = readStr(block, ['type'])
    const text = typeof block.text === 'string' ? block.text : ''
    if (!text) continue
    if (bType === 'reasoning' || bType === 'thinking') {
      reasoningParts.push(text)
    } else if (bType === 'text') {
      replyParts.push(text)
    }
  }
  return {
    reasoningPreview: clampPreview(reasoningParts.join('\n')),
    replyPreview: clampPreview(replyParts.join('\n')),
  }
}

function extractFinishError(
  stream: unknown,
): { message: string; code?: string; status?: number } | undefined {
  if (!Array.isArray(stream)) return undefined
  for (const entry of stream) {
    if (!isRecord(entry)) continue
    const chunk = isRecord(entry.chunk) ? entry.chunk : undefined
    if (!chunk || readStr(chunk, ['type']) !== 'finish') continue
    const reason = isRecord(chunk.reason) ? chunk.reason : undefined
    if (!reason || readStr(reason, ['kind']) !== 'error') continue
    const failure = isRecord(reason.failure) ? reason.failure : (isRecord(reason.error) ? reason.error : reason)
    const message = readStr(failure, ['message']) ?? '请求失败'
    const code = readStr(failure, ['code'])
    const status = typeof failure.status === 'number' ? failure.status : undefined
    return { message, code, status }
  }
  return undefined
}

function formatFullModel(provider: string | undefined, model: string | undefined): string {
  if (!model) return 'default'
  if (provider && !model.startsWith(`${provider}/`)) {
    return `${provider}/${model}`
  }
  return model
}

export class SessionCallCollector {
  readonly #sessionId: string
  readonly #calls: SessionCallRecord[] = []
  readonly #stepStarts = new Map<string, number>()
  readonly #turnStartTime = new Map<number, number>()
  readonly #errorTurnsRecorded = new Set<number>()
  #provider = ''
  #model = 'default'
  #reasoningEffort: ReasoningEffortBucket = 'none'
  #seq = 0

  constructor(sessionId: string) {
    this.#sessionId = sessionId
  }

  observeEvent(
    evType: string,
    eventTimeMs: number,
    parsed: Record<string, unknown>,
    data: Record<string, unknown> | undefined,
  ): void {
    if (evType === 'model/selection' && data) {
      const p = readStr(data, ['provider'])
      const m = readStr(data, ['model', 'modelId'])
      if (p) this.#provider = p
      if (m) this.#model = formatFullModel(p ?? (this.#provider || undefined), m)
      const eff = readStr(data, ['reasoningEffort', 'reasoning_effort'])
      if (eff) this.#reasoningEffort = normalizeReasoningEffort(eff)
      return
    }

    if (evType === 'request/header' && data) {
      const header = isRecord(data.header) ? data.header : undefined
      const cfg = header && isRecord(header.config) ? header.config : data
      const p = readStr(cfg, ['provider'])
      const m = readStr(cfg, ['model', 'modelId'])
      if (p) this.#provider = p
      if (m) this.#model = formatFullModel(p ?? (this.#provider || undefined), m)
      const eff = readStr(cfg, ['reasoningEffort', 'reasoning_effort'])
      if (eff) this.#reasoningEffort = normalizeReasoningEffort(eff)
      return
    }

    if (evType === 'request/context' && data) {
      const p = readStr(data, ['provider'])
      const m = readStr(data, ['model', 'modelId'])
      if (p) this.#provider = p
      if (m) this.#model = formatFullModel(p ?? (this.#provider || undefined), m)
      return
    }

    if (evType === 'turn/start' && data && eventTimeMs > 0) {
      const turn = typeof data.turn === 'number' ? data.turn : undefined
      if (turn !== undefined) this.#turnStartTime.set(turn, eventTimeMs)
      return
    }

    if (evType === 'step/start' && data && eventTimeMs > 0) {
      const turn = typeof data.turn === 'number' ? data.turn : 0
      const step = typeof data.step === 'number' ? data.step : 0
      this.#stepStarts.set(`${turn}:${step}`, eventTimeMs)
      return
    }

    if ((evType === 'assistant/message' || evType === 'assistant') && data) {
      if (!isRecord(data.usage)) return
      const usage = normalizeUsageBreakdown(data.usage)
      const turn = typeof data.turn === 'number' ? data.turn : 0
      const step = typeof data.step === 'number' ? data.step : 0
      const stepStartMs = this.#stepStarts.get(`${turn}:${step}`) ?? this.#turnStartTime.get(turn)

      const msgObj = isRecord(data.message) ? data.message : undefined
      const msgSource = msgObj && isRecord(msgObj.source) ? msgObj.source : undefined
      const provider = (msgSource ? readStr(msgSource, ['provider']) : undefined) ?? this.#provider
      const rawModel = msgSource ? readStr(msgSource, ['model', 'modelId']) : undefined
      const model = rawModel ? formatFullModel(provider || undefined, rawModel) : this.#model

      const timing = parseStreamTiming(data.stream, stepStartMs, eventTimeMs)
      const effectiveSpeedMs =
        timing.decodeMs !== null && timing.decodeMs >= 50
          ? timing.decodeMs
          : timing.durationMs !== null && timing.durationMs >= 50
            ? timing.durationMs
            : null
      const tokensPerSec =
        effectiveSpeedMs !== null && usage.outputTokens > 0
          ? Number((usage.outputTokens / (effectiveSpeedMs / 1000)).toFixed(1))
          : null
      const previews = extractContentPreviews(msgObj?.content)

      this.#seq += 1
      this.#calls.push({
        id: `${this.#sessionId}-call-${this.#seq}`,
        sessionId: this.#sessionId,
        sessionTitle: '',
        project: '',
        provider,
        model,
        timestampMs: eventTimeMs,
        reasoningEffort: this.#reasoningEffort,
        sourceKind: 'conversation',
        uncachedInputTokens: usage.uncachedInputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        replyOutputTokens: usage.replyOutputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        totalTokens: usage.totalTokens,
        ttftMs: timing.ttftMs,
        thinkingMs: timing.thinkingMs,
        generationMs: timing.generationMs,
        durationMs: timing.durationMs,
        tokensPerSec,
        status: 'ok',
        reasoningPreview: previews.reasoningPreview,
        replyPreview: previews.replyPreview,
      })
      return
    }

    if (evType === 'compaction/summary' && data && isRecord(data.usage)) {
      const usage = normalizeUsageBreakdown(data.usage)
      const provider = readStr(data, ['provider']) ?? this.#provider
      const rawModel = readStr(data, ['model', 'modelId'])
      const model = rawModel ? formatFullModel(provider || undefined, rawModel) : this.#model

      this.#seq += 1
      this.#calls.push({
        id: `${this.#sessionId}-call-${this.#seq}`,
        sessionId: this.#sessionId,
        sessionTitle: '',
        project: '',
        provider,
        model,
        timestampMs: eventTimeMs,
        reasoningEffort: this.#reasoningEffort,
        sourceKind: 'compaction',
        uncachedInputTokens: usage.uncachedInputTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.reasoningTokens,
        replyOutputTokens: usage.replyOutputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        totalTokens: usage.totalTokens,
        ttftMs: null,
        thinkingMs: null,
        generationMs: null,
        durationMs: null,
        tokensPerSec: null,
        status: 'ok',
      })
      return
    }

    if (evType === 'assistant/attempt' && data) {
      const err = extractFinishError(data.stream)
      if (!err) return
      const turn = typeof data.turn === 'number' ? data.turn : 0
      const step = typeof data.step === 'number' ? data.step : 0
      const stepStartMs = this.#stepStarts.get(`${turn}:${step}`) ?? this.#turnStartTime.get(turn)
      const durationMs =
        stepStartMs !== undefined && eventTimeMs >= stepStartMs ? eventTimeMs - stepStartMs : null

      this.#errorTurnsRecorded.add(turn)
      this.#seq += 1
      this.#calls.push({
        id: `${this.#sessionId}-err-${this.#seq}`,
        sessionId: this.#sessionId,
        sessionTitle: '',
        project: '',
        provider: this.#provider,
        model: this.#model,
        timestampMs: eventTimeMs,
        reasoningEffort: this.#reasoningEffort,
        sourceKind: 'conversation',
        uncachedInputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        replyOutputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: 0,
        ttftMs: null,
        thinkingMs: null,
        generationMs: null,
        durationMs,
        tokensPerSec: null,
        status: 'error',
        errorCode: err.code,
        errorStatus: err.status,
        errorMessage: err.message,
      })
      return
    }

    if (evType === 'turn/end' && data) {
      const turn = typeof data.turn === 'number' ? data.turn : 0
      const reason = isRecord(data.reason) ? data.reason : undefined
      if (reason && readStr(reason, ['kind']) === 'error' && !this.#errorTurnsRecorded.has(turn)) {
        const errObj = isRecord(reason.error) ? reason.error : reason
        const message = readStr(errObj, ['message']) ?? '请求失败'
        const code = readStr(errObj, ['code'])
        const status = typeof errObj.status === 'number' ? errObj.status : undefined
        const turnStart = this.#turnStartTime.get(turn)
        const durationMs =
          turnStart !== undefined && eventTimeMs >= turnStart ? eventTimeMs - turnStart : null

        this.#errorTurnsRecorded.add(turn)
        this.#seq += 1
        this.#calls.push({
          id: `${this.#sessionId}-err-${this.#seq}`,
          sessionId: this.#sessionId,
          sessionTitle: '',
          project: '',
          provider: this.#provider,
          model: this.#model,
          timestampMs: eventTimeMs,
          reasoningEffort: this.#reasoningEffort,
          sourceKind: 'conversation',
          uncachedInputTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          replyOutputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 0,
          ttftMs: null,
          thinkingMs: null,
          generationMs: null,
          durationMs,
          tokensPerSec: null,
          status: 'error',
          errorCode: code,
          errorStatus: status,
          errorMessage: message,
        })
      }
      return
    }

    // Check top-level model/provider hints if present on legacy events.
    const topModel = readStr(parsed, ['model', 'modelId'])
    if (topModel && this.#model === 'default') {
      this.#model = topModel
    }
  }

  finalize(sessionTitle: string, project: string): readonly SessionCallRecord[] | undefined {
    if (this.#calls.length === 0) return undefined
    return this.#calls.map((c) => ({
      ...c,
      sessionTitle,
      project,
    }))
  }
}

function pctDelta(curr: number, prev: number): number | null {
  if (!Number.isFinite(prev) || prev <= 0) return null
  return Number((((curr - prev) / prev) * 100).toFixed(1))
}

function round1(val: number): number {
  return Number(val.toFixed(1))
}

function computeLevel(value: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (value <= 0 || max <= 0) return 0
  const ratio = value / max
  if (ratio <= 0.25) return 1
  if (ratio <= 0.5) return 2
  if (ratio <= 0.75) return 3
  return 4
}

interface CallWindowTotals {
  totalTokens: number
  uncachedInputTokens: number
  outputTokens: number
  reasoningTokens: number
  replyOutputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  nonCachedTokens: number
  totalCalls: number
  conversationCount: number
  errorCount: number
  slowCount: number
  cacheHitRatePercent: number | null
  avgTokensPerSec: number | null
  avgTtftMs: number | null
}

function summarizeCallWindow(calls: readonly SessionCallRecord[]): CallWindowTotals {
  let totalTokens = 0
  let uncachedInputTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let replyOutputTokens = 0
  let cacheReadTokens = 0
  let cacheWriteTokens = 0
  let errorCount = 0
  let slowCount = 0
  let tpsSum = 0
  let tpsCount = 0
  let ttftSum = 0
  let ttftCount = 0
  const sessions = new Set<string>()

  for (const c of calls) {
    sessions.add(c.sessionId)
    totalTokens += c.totalTokens
    uncachedInputTokens += c.uncachedInputTokens
    outputTokens += c.outputTokens
    reasoningTokens += c.reasoningTokens
    replyOutputTokens += c.replyOutputTokens
    cacheReadTokens += c.cacheReadTokens
    cacheWriteTokens += c.cacheWriteTokens
    if (c.status === 'error') errorCount += 1
    if (c.durationMs !== null && c.durationMs >= SLOW_REQUEST_THRESHOLD_MS) slowCount += 1
    if (c.tokensPerSec !== null && Number.isFinite(c.tokensPerSec) && c.tokensPerSec > 0) {
      tpsSum += c.tokensPerSec
      tpsCount += 1
    }
    if (c.ttftMs !== null && Number.isFinite(c.ttftMs) && c.ttftMs >= 0) {
      ttftSum += c.ttftMs
      ttftCount += 1
    }
  }

  const cacheDenom = cacheReadTokens + uncachedInputTokens
  const cacheHitRatePercent =
    cacheDenom > 0 ? round1((cacheReadTokens / cacheDenom) * 100) : null

  return {
    totalTokens,
    uncachedInputTokens,
    outputTokens,
    reasoningTokens,
    replyOutputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    nonCachedTokens: uncachedInputTokens + outputTokens,
    totalCalls: calls.length,
    conversationCount: sessions.size,
    errorCount,
    slowCount,
    cacheHitRatePercent,
    avgTokensPerSec: tpsCount > 0 ? Math.round(tpsSum / tpsCount) : null,
    avgTtftMs: ttftCount > 0 ? Math.round(ttftSum / ttftCount) : null,
  }
}

function buildDistribution(
  buckets: Map<string, { label: string; tokens: number; calls: number }>,
  totalTokens: number,
  totalCalls: number,
): readonly DistributionSlice[] {
  return [...buckets.entries()]
    .map(([key, item]) => ({
      key,
      label: item.label,
      tokens: item.tokens,
      calls: item.calls,
      tokenSharePercent: totalTokens > 0 ? round1((item.tokens / totalTokens) * 100) : 0,
      callSharePercent: totalCalls > 0 ? round1((item.calls / totalCalls) * 100) : 0,
    }))
    .sort((a, b) => b.tokens - a.tokens || b.calls - a.calls)
}

function extractSourceLabel(call: SessionCallRecord): { key: string; label: string } {
  if (call.sourceKind === 'compaction') {
    return { key: 'compaction', label: '上下文压缩' }
  }
  if (call.provider) {
    return { key: `provider:${call.provider}`, label: call.provider }
  }
  const slashIdx = call.model.indexOf('/')
  if (slashIdx > 0) {
    const inferred = call.model.slice(0, slashIdx)
    return { key: `provider:${inferred}`, label: inferred }
  }
  return { key: 'conversation', label: '主对话' }
}

export function aggregateModelAnalytics(
  allThreads: readonly SessionRecordInput[],
  range: WorkbenchTimeRange = 'all',
  nowMs: number = Date.now(),
  maxRecords: number = DEFAULT_MAX_RECORDS,
): ModelAnalyticsSummary {
  const allCalls: SessionCallRecord[] = []

  for (const thread of allThreads) {
    if (thread.calls && thread.calls.length > 0) {
      for (const call of thread.calls) {
        allCalls.push({
          ...call,
          sessionTitle: call.sessionTitle || thread.title,
          project: call.project || thread.project,
        })
      }
    } else if (thread.totalTokens > 0 || thread.messageCount > 0) {
      // Synthesize a deterministic fallback call when a SessionRecordInput fixture
      // or legacy session.jsonl lacks per-step assistant/message usage events.
      const inferredProvider = thread.model.includes('/') ? thread.model.split('/')[0]! : ''
      allCalls.push({
        id: `${thread.id}-summary`,
        sessionId: thread.id,
        sessionTitle: thread.title,
        project: thread.project || 'default-workspace',
        provider: inferredProvider,
        model: thread.model || 'default',
        timestampMs: thread.updatedAtMs,
        reasoningEffort: 'none',
        sourceKind: 'conversation' as ModelCallSourceKind,
        uncachedInputTokens: thread.totalTokens,
        outputTokens: 0,
        reasoningTokens: 0,
        replyOutputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        totalTokens: thread.totalTokens,
        ttftMs: null,
        thinkingMs: null,
        generationMs: null,
        durationMs: null,
        tokensPerSec: null,
        status: 'ok',
      })
    }
  }

  let currentCalls: SessionCallRecord[]
  let previousCalls: SessionCallRecord[] = []

  if (range === '7d') {
    const cutoff = nowMs - 7 * DAY_MS
    const prevCutoff = nowMs - 14 * DAY_MS
    currentCalls = allCalls.filter((c) => c.timestampMs >= cutoff)
    previousCalls = allCalls.filter((c) => c.timestampMs >= prevCutoff && c.timestampMs < cutoff)
  } else if (range === '30d') {
    const cutoff = nowMs - 30 * DAY_MS
    const prevCutoff = nowMs - 60 * DAY_MS
    currentCalls = allCalls.filter((c) => c.timestampMs >= cutoff)
    previousCalls = allCalls.filter((c) => c.timestampMs >= prevCutoff && c.timestampMs < cutoff)
  } else {
    currentCalls = allCalls
  }

  const curr = summarizeCallWindow(currentCalls)
  const prev = previousCalls.length > 0 ? summarizeCallWindow(previousCalls) : null

  const kpis: ModelAnalyticsKpis = {
    totalTokens: curr.totalTokens,
    uncachedInputTokens: curr.uncachedInputTokens,
    outputTokens: curr.outputTokens,
    reasoningTokens: curr.reasoningTokens,
    replyOutputTokens: curr.replyOutputTokens,
    cacheReadTokens: curr.cacheReadTokens,
    cacheWriteTokens: curr.cacheWriteTokens,
    nonCachedTokens: curr.nonCachedTokens,
    totalCalls: curr.totalCalls,
    conversationCount: curr.conversationCount,
    errorCount: curr.errorCount,
    slowCount: curr.slowCount,
    inputSharePercent: curr.totalTokens > 0 ? round1((curr.uncachedInputTokens / curr.totalTokens) * 100) : 0,
    reasoningShareOfOutputPercent:
      curr.outputTokens > 0 ? Math.round((curr.reasoningTokens / curr.outputTokens) * 100) : 0,
    cacheHitRatePercent: curr.cacheHitRatePercent,
    avgTokensPerSec: curr.avgTokensPerSec,
    avgTtftMs: curr.avgTtftMs,
    deltas: {
      totalTokensPct: prev ? pctDelta(curr.totalTokens, prev.totalTokens) : null,
      inputTokensPct: prev ? pctDelta(curr.uncachedInputTokens, prev.uncachedInputTokens) : null,
      outputTokensPct: prev ? pctDelta(curr.outputTokens, prev.outputTokens) : null,
      cacheTokensPct: prev ? pctDelta(curr.cacheReadTokens, prev.cacheReadTokens) : null,
      cacheHitRatePts:
        prev && curr.cacheHitRatePercent !== null && prev.cacheHitRatePercent !== null
          ? round1(curr.cacheHitRatePercent - prev.cacheHitRatePercent)
          : null,
    },
  }

  // 24-hour distribution
  const hourlyBuckets = Array.from({ length: 24 }, () => ({
    uncachedInputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    totalTokens: 0,
    calls: 0,
    errors: 0,
    tpsSum: 0,
    tpsCount: 0,
  }))

  // 7x24 activity matrix (dayOfWeek 0..6, hour 0..23)
  const heatMatrix = Array.from({ length: 7 * 24 }, () => ({ calls: 0, tokens: 0 }))
  const hourTotals = new Array<number>(24).fill(0)
  const dayBuckets = new Map<string, { calls: number; tokens: number }>()

  const modelBuckets = new Map<string, { label: string; tokens: number; calls: number }>()
  const projectBuckets = new Map<string, { label: string; tokens: number; calls: number }>()
  const reasoningBuckets = new Map<string, { label: string; tokens: number; calls: number }>()
  const sourceBuckets = new Map<string, { label: string; tokens: number; calls: number }>()

  for (const call of currentCalls) {
    const dt = new Date(call.timestampMs)
    const hour = dt.getHours()
    const dow = dt.getDay()

    const hb = hourlyBuckets[hour]!
    hb.uncachedInputTokens += call.uncachedInputTokens
    hb.outputTokens += call.outputTokens
    hb.cacheReadTokens += call.cacheReadTokens
    hb.totalTokens += call.totalTokens
    hb.calls += 1
    if (call.status === 'error') hb.errors += 1
    if (call.tokensPerSec !== null && call.tokensPerSec > 0) {
      hb.tpsSum += call.tokensPerSec
      hb.tpsCount += 1
    }

    const cell = heatMatrix[dow * 24 + hour]!
    cell.calls += 1
    cell.tokens += call.totalTokens
    hourTotals[hour] = (hourTotals[hour] ?? 0) + 1

    const iso = toIsoDayLocal(call.timestampMs)
    const db = dayBuckets.get(iso) ?? { calls: 0, tokens: 0 }
    db.calls += 1
    db.tokens += call.totalTokens
    dayBuckets.set(iso, db)

    const mKey = call.model || 'default'
    const mb = modelBuckets.get(mKey) ?? { label: mKey, tokens: 0, calls: 0 }
    mb.tokens += call.totalTokens
    mb.calls += 1
    modelBuckets.set(mKey, mb)

    const pKey = call.project || 'default-workspace'
    const pb = projectBuckets.get(pKey) ?? { label: pKey, tokens: 0, calls: 0 }
    pb.tokens += call.totalTokens
    pb.calls += 1
    projectBuckets.set(pKey, pb)

    const rKey = call.reasoningEffort
    const rb = reasoningBuckets.get(rKey) ?? {
      label: formatReasoningEffortLabel(rKey),
      tokens: 0,
      calls: 0,
    }
    rb.tokens += call.totalTokens
    rb.calls += 1
    reasoningBuckets.set(rKey, rb)

    const src = extractSourceLabel(call)
    const sb = sourceBuckets.get(src.key) ?? { label: src.label, tokens: 0, calls: 0 }
    sb.tokens += call.totalTokens
    sb.calls += 1
    sourceBuckets.set(src.key, sb)
  }

  const hourlyTrend: HourlyTrendPoint[] = hourlyBuckets.map((hb, hour) => {
    const denom = hb.cacheReadTokens + hb.uncachedInputTokens
    return {
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      uncachedInputTokens: hb.uncachedInputTokens,
      outputTokens: hb.outputTokens,
      cacheReadTokens: hb.cacheReadTokens,
      totalTokens: hb.totalTokens,
      calls: hb.calls,
      errors: hb.errors,
      cacheHitRatePercent: denom > 0 ? round1((hb.cacheReadTokens / denom) * 100) : null,
      avgTokensPerSec: hb.tpsCount > 0 ? Math.round(hb.tpsSum / hb.tpsCount) : null,
    }
  })

  let maxHeatCalls = 0
  for (const item of heatMatrix) {
    if (item.calls > maxHeatCalls) maxHeatCalls = item.calls
  }

  const heatmapCells: HourlyHeatmapCell[] = []
  for (let dow = 0; dow < 7; dow += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const item = heatMatrix[dow * 24 + hour]!
      heatmapCells.push({
        dayOfWeek: dow,
        hour,
        calls: item.calls,
        tokens: item.tokens,
        level: computeLevel(item.calls, maxHeatCalls),
      })
    }
  }

  // Find peak 4-hour sliding window across the 24-hour clock.
  let bestStartHour = 0
  let bestWindowCalls = 0
  for (let start = 0; start < 24; start += 1) {
    let sum = 0
    for (let offset = 0; offset < 4; offset += 1) {
      sum += hourTotals[(start + offset) % 24] ?? 0
    }
    if (sum > bestWindowCalls) {
      bestWindowCalls = sum
      bestStartHour = start
    }
  }
  const endHour = (bestStartHour + 4) % 24
  const peakWindowLabel =
    bestWindowCalls > 0
      ? `${String(bestStartHour).padStart(2, '0')}:00–${String(endHour).padStart(2, '0')}:00`
      : '—'

  // Calendar view: recent 12 weeks (84 days)
  const calWeeks = 12
  const endDate = new Date(nowMs)
  endDate.setHours(0, 0, 0, 0)
  const endDow = endDate.getDay()
  const gridStartMs = endDate.getTime() - (endDow + (calWeeks - 1) * 7) * DAY_MS

  let maxDayCalls = 0
  for (let w = 0; w < calWeeks; w += 1) {
    for (let d = 0; d < 7; d += 1) {
      const iso = toIsoDayLocal(gridStartMs + (w * 7 + d) * DAY_MS)
      const val = dayBuckets.get(iso)?.calls ?? 0
      if (val > maxDayCalls) maxDayCalls = val
    }
  }

  const calMonths: HeatmapMonthLabel[] = []
  const calCells: DailyActivityCell[] = []
  let lastMonth = -1
  for (let w = 0; w < calWeeks; w += 1) {
    for (let d = 0; d < 7; d += 1) {
      const cellMs = gridStartMs + (w * 7 + d) * DAY_MS
      const cellDate = new Date(cellMs)
      if (d === 0 && cellDate.getMonth() !== lastMonth) {
        lastMonth = cellDate.getMonth()
        calMonths.push({ label: `${lastMonth + 1}月`, weekIndex: w })
      }
      const iso = toIsoDayLocal(cellMs)
      const stat = dayBuckets.get(iso) ?? { calls: 0, tokens: 0 }
      calCells.push({
        date: iso,
        dayOfWeek: d,
        weekIndex: w,
        calls: stat.calls,
        tokens: stat.tokens,
        level: computeLevel(stat.calls, maxDayCalls),
      })
    }
  }

  const sortedRecords = currentCalls
    .slice()
    .sort((a, b) => b.timestampMs - a.timestampMs || b.totalTokens - a.totalTokens)

  const tokenComposition: TokenComposition = {
    cacheReadTokens: curr.cacheReadTokens,
    uncachedInputTokens: curr.uncachedInputTokens,
    cacheWriteTokens: curr.cacheWriteTokens,
    replyOutputTokens: curr.replyOutputTokens,
    reasoningOutputTokens: curr.reasoningTokens,
  }

  return {
    range,
    kpis,
    hourlyTrend,
    activityHeatmap: {
      cells: heatmapCells,
      peakWindowLabel,
      peakWindowCalls: bestWindowCalls,
      totalCalls: curr.totalCalls,
    },
    calendarActivity: {
      months: calMonths,
      cells: calCells,
    },
    modelDistribution: buildDistribution(modelBuckets, curr.totalTokens, curr.totalCalls),
    projectDistribution: buildDistribution(projectBuckets, curr.totalTokens, curr.totalCalls),
    reasoningDistribution: buildDistribution(reasoningBuckets, curr.totalTokens, curr.totalCalls),
    tokenComposition,
    sourceDistribution: buildDistribution(sourceBuckets, curr.totalTokens, curr.totalCalls),
    records: sortedRecords.slice(0, maxRecords),
    totalRecordCount: sortedRecords.length,
    errorRecordCount: curr.errorCount,
    slowRecordCount: curr.slowCount,
    slowThresholdMs: SLOW_REQUEST_THRESHOLD_MS,
  }
}
