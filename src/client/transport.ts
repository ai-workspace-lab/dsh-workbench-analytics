import type {
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  TaskBoardCreateInput,
  TaskBoardItem,
  TaskBoardListResponse,
  TaskBoardSyncGitHubRequest,
  TaskBoardSyncGitHubResponse,
  TaskBoardUpdateInput,
  WorkbenchAnalyticsSummary,
  WorkbenchTimeRange,
} from '../types.js'

export interface WorkbenchClientTransport {
  getSummary(range: WorkbenchTimeRange): Promise<WorkbenchAnalyticsSummary>
  listBoardTasks?(options?: { readonly includeArchived?: boolean }): Promise<TaskBoardListResponse>
  createBoardTask?(input: TaskBoardCreateInput): Promise<TaskBoardItem>
  updateBoardTask?(input: TaskBoardUpdateInput): Promise<TaskBoardItem>
  deleteBoardTask?(id: string): Promise<void>
  syncBoardFromGitHub?(request?: TaskBoardSyncGitHubRequest): Promise<TaskBoardSyncGitHubResponse>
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

    async listBoardTasks(options) {
      const includeArchived = options?.includeArchived ? 'true' : 'false'
      return requestJson<TaskBoardListResponse>(
        `/plugins/workbench-analytics/board?includeArchived=${includeArchived}`,
      )
    },

    async createBoardTask(input) {
      const payload = await requestJson<{ item: TaskBoardItem }>(
        '/plugins/workbench-analytics/board',
        { method: 'POST', body: JSON.stringify(input) },
      )
      return payload.item
    },

    async updateBoardTask(input) {
      const payload = await requestJson<{ item: TaskBoardItem }>(
        '/plugins/workbench-analytics/board',
        { method: 'PATCH', body: JSON.stringify(input) },
      )
      return payload.item
    },

    async deleteBoardTask(id) {
      await requestJson<{ deleted: boolean }>(
        `/plugins/workbench-analytics/board?id=${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      )
    },

    async syncBoardFromGitHub(request) {
      return requestJson<TaskBoardSyncGitHubResponse>(
        '/plugins/workbench-analytics/board/sync-github',
        { method: 'POST', body: JSON.stringify(request ?? {}) },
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
