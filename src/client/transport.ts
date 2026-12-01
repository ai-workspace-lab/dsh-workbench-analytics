import type {
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  WorkbenchAnalyticsSummary,
  WorkbenchScheduleCreateInput,
  WorkbenchScheduleItem,
  WorkbenchScheduleListResponse,
  WorkbenchScheduleUpdateInput,
  WorkbenchTimeRange,
} from '../types.js'

export interface WorkbenchClientTransport {
  getSummary(range: WorkbenchTimeRange): Promise<WorkbenchAnalyticsSummary>
  listSchedules?(): Promise<WorkbenchScheduleListResponse>
  createSchedule?(input: WorkbenchScheduleCreateInput): Promise<WorkbenchScheduleItem>
  updateSchedule?(input: WorkbenchScheduleUpdateInput): Promise<WorkbenchScheduleItem>
  runSchedule?(
    id: string,
  ): Promise<{ readonly status: 'delivered' | 'pending'; readonly item?: WorkbenchScheduleItem }>
  deleteSchedule?(id: string, expectedUpdatedAt?: string | null): Promise<void>
  clearEndedSchedules?(): Promise<{ readonly deleted: number }>
  getGitHubData?(): Promise<GitHubSyncDataResponse>
  syncGitHub?(request?: GitHubSyncRequest): Promise<GitHubSyncDataResponse>
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  })
  const payload = (await response.json()) as T & { readonly error?: string }
  if (!response.ok) {
    throw new Error(payload?.error || `Request failed (${response.status})`)
  }
  return payload
}

export function createHttpWorkbenchTransport(): WorkbenchClientTransport {
  return {
    async getSummary(range) {
      const payload = await requestJson<{ summary?: WorkbenchAnalyticsSummary }>(
        `/plugins/workbench-analytics/summary?range=${encodeURIComponent(range)}`,
      )
      if (!payload.summary) {
        throw new Error('Failed to load workbench analytics summary')
      }
      return payload.summary
    },

    async listSchedules() {
      return requestJson<WorkbenchScheduleListResponse>('/plugins/workbench-analytics/schedules')
    },

    async createSchedule(input) {
      const payload = await requestJson<{ item: WorkbenchScheduleItem }>(
        '/plugins/workbench-analytics/schedules',
        { method: 'POST', body: JSON.stringify(input) },
      )
      return payload.item
    },

    async updateSchedule(input) {
      const payload = await requestJson<{ item: WorkbenchScheduleItem }>(
        '/plugins/workbench-analytics/schedules',
        { method: 'PATCH', body: JSON.stringify(input) },
      )
      return payload.item
    },

    async runSchedule(id) {
      return requestJson<{ readonly status: 'delivered' | 'pending'; readonly item?: WorkbenchScheduleItem }>(
        '/plugins/workbench-analytics/schedules/run',
        { method: 'POST', body: JSON.stringify({ id }) },
      )
    },

    async deleteSchedule(id, expectedUpdatedAt) {
      const params = new URLSearchParams({ id })
      if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== null) {
        params.set('expectedUpdatedAt', expectedUpdatedAt)
      }
      await requestJson<{ deleted: boolean }>(
        `/plugins/workbench-analytics/schedules?${params.toString()}`,
        { method: 'DELETE' },
      )
    },

    async clearEndedSchedules() {
      return requestJson<{ readonly deleted: number }>(
        '/plugins/workbench-analytics/schedules?inactive=true',
        { method: 'DELETE' },
      )
    },

    async getGitHubData() {
      return requestJson<GitHubSyncDataResponse>('/plugins/workbench-analytics/github/data')
    },

    async syncGitHub(request) {
      return requestJson<GitHubSyncDataResponse>('/plugins/workbench-analytics/github/sync', {
        method: 'POST',
        body: JSON.stringify(request ?? {}),
      })
    },
  }
}
