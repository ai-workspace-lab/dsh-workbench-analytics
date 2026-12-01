export type WorkbenchTimeRange = 'all' | '30d' | '7d'

export type WorkbenchTabId =
  | 'overview'
  | 'models'
  | 'todos'
  | 'projects'
  | 'schedules'
  | 'inbox'

export type TaskThreadStatus = 'pending' | 'in_progress' | 'completed'

export interface SessionTodoEntry {
  readonly content: string
  readonly status: 'pending' | 'in_progress' | 'completed'
}

export interface SessionRecordInput {
  readonly id: string
  readonly title: string
  readonly project: string
  readonly workspacePath?: string
  readonly model: string
  readonly status: TaskThreadStatus
  readonly messageCount: number
  readonly totalTokens: number
  readonly artifactCount: number
  readonly createdAtMs: number
  readonly updatedAtMs: number
  readonly activityDates?: readonly string[]
  readonly pendingApproval?: boolean
  readonly summaryNote?: string
  readonly todos?: readonly SessionTodoEntry[]
}

export interface WorkbenchKpis {
  readonly taskThreads: number
  readonly messages: number
  readonly totalTokens: number
  readonly activeDays: number
  readonly pendingCount: number
  readonly activeProjects: number
  readonly archivedArtifacts: number
  readonly topModel: string
}

export interface HeatmapCell {
  readonly date: string
  readonly count: number
  readonly tokens: number
  readonly level: 0 | 1 | 2 | 3 | 4
  readonly dayOfWeek: number
  readonly weekIndex: number
}

export interface HeatmapMonthLabel {
  readonly label: string
  readonly weekIndex: number
}

export interface DailyWorkloadPoint {
  readonly date: string
  readonly label: string
  readonly count: number
  readonly tokens: number
}

export interface WeeklyRhythmStats {
  readonly completionRate: number
  readonly inProgressCount: number
  readonly rhythmIndex: number
}

export interface ModelBreakdownItem {
  readonly model: string
  readonly threadCount: number
  readonly messageCount: number
  readonly totalTokens: number
  readonly sharePercent: number
}

export interface ProjectSummaryItem {
  readonly project: string
  readonly workspacePath?: string
  readonly threadCount: number
  readonly pendingCount: number
  readonly completedCount: number
  readonly totalTokens: number
  readonly lastUpdatedAtMs: number
}

export interface InboxEntry {
  readonly id: string
  readonly kind: 'approval' | 'artifact' | 'followup'
  readonly title: string
  readonly detail: string
  readonly sessionId: string
  readonly timestampMs: number
}

export interface AiSuggestionItem {
  readonly id: string
  readonly text: string
  readonly sessionId?: string
}

export interface RecentThreadRow {
  readonly id: string
  readonly title: string
  readonly project: string
  readonly model: string
  readonly status: TaskThreadStatus
  readonly messageCount: number
  readonly totalTokens: number
  readonly artifactCount: number
  readonly updatedAtMs: number
}

export interface WorkbenchAnalyticsSummary {
  readonly range: WorkbenchTimeRange
  readonly generatedAtMs: number
  readonly kpis: WorkbenchKpis
  readonly heatmap: {
    readonly months: readonly HeatmapMonthLabel[]
    readonly cells: readonly HeatmapCell[]
  }
  readonly workload7d: readonly DailyWorkloadPoint[]
  readonly weeklyRhythm: WeeklyRhythmStats
  readonly aiSuggestions: readonly AiSuggestionItem[]
  readonly recentThreads: readonly RecentThreadRow[]
  readonly models: readonly ModelBreakdownItem[]
  readonly todos: readonly RecentThreadRow[]
  readonly projects: readonly ProjectSummaryItem[]
  readonly inbox: readonly InboxEntry[]
}

export interface WorkbenchAnalyticsConfig {
  readonly dshHome?: string
  readonly maxRecentRows?: number
}

export type WorkbenchScheduleStatus = 'active' | 'paused' | 'ended'

export type WorkbenchScheduleKind =
  | 'after'
  | 'at'
  | 'every'
  | 'daily'
  | 'weekly'
  | 'cron'
  | 'rrule'

export type WorkbenchScheduleTiming =
  | { readonly kind: 'after'; readonly after_seconds: number }
  | {
      readonly kind: 'at'
      readonly at: string | { readonly date: string; readonly time: string; readonly time_zone: string }
    }
  | { readonly kind: 'every'; readonly every_seconds: number }
  | { readonly kind: 'daily'; readonly daily: { readonly time: string; readonly time_zone: string } }
  | {
      readonly kind: 'weekly'
      readonly weekly: {
        readonly time: string
        readonly time_zone: string
        readonly weekdays: readonly number[]
      }
    }
  | {
      readonly kind: 'cron'
      readonly cron: { readonly expression: string; readonly time_zone: string }
    }
  | { readonly kind: 'rrule'; readonly rrule: string }

export interface WorkbenchScheduleDeliveryReceipt {
  readonly scheduledAt: string
  readonly deliveredAt: string
  readonly targetSessionId: string
}

export interface WorkbenchScheduleItem {
  readonly id: string
  readonly kind: WorkbenchScheduleKind
  readonly title: string
  readonly prompt: string
  readonly status: WorkbenchScheduleStatus
  readonly scheduledAt: string
  readonly ruleSummary: string
  readonly timeZone?: string
  readonly targetKind: 'session' | 'new_once' | 'new'
  readonly targetSessionId?: string
  readonly workspacePath?: string
  readonly createdAt?: string
  readonly updatedAt?: string
  readonly executionActive?: boolean
  readonly lastDelivery?: WorkbenchScheduleDeliveryReceipt
}

export interface WorkbenchScheduleCounts {
  readonly all: number
  readonly active: number
  readonly paused: number
  readonly ended: number
}

export interface WorkbenchScheduleListResponse {
  readonly available: boolean
  readonly items: readonly WorkbenchScheduleItem[]
  readonly counts: WorkbenchScheduleCounts
  readonly message?: string
}

export interface WorkbenchScheduleCreateInput {
  readonly title: string
  readonly prompt: string
  readonly timing: WorkbenchScheduleTiming
  readonly workspacePath?: string
  readonly targetMode?: 'new_once' | 'new'
}

export interface WorkbenchScheduleUpdateInput {
  readonly id: string
  readonly active?: boolean
  readonly title?: string
  readonly prompt?: string
  readonly timing?: WorkbenchScheduleTiming
  readonly expectedUpdatedAt?: string | null
}

export interface GitHubOrganizationItem {
  readonly login: string
  readonly name: string
  readonly description: string
  readonly avatarUrl?: string
  readonly htmlUrl: string
}

export interface GitHubProjectItem {
  readonly id: string
  readonly number: number
  readonly title: string
  readonly owner: string
  readonly ownerType: 'user' | 'org'
  readonly shortDescription: string
  readonly url: string
  readonly closed: boolean
  readonly itemCount: number
  readonly updatedAt: string
}

export interface GitHubRepoItem {
  readonly id: number
  readonly fullName: string
  readonly owner: string
  readonly name: string
  readonly description: string
  readonly htmlUrl: string
  readonly isPrivate: boolean
  readonly defaultBranch: string
  readonly language?: string
  readonly openIssuesCount: number
  readonly stargazersCount: number
  readonly updatedAt: string
  readonly isOrgRepo: boolean
}

export interface GitHubIssueTaskItem {
  readonly id: number
  readonly number: number
  readonly repoFullName: string
  readonly owner: string
  readonly title: string
  readonly state: 'open' | 'closed'
  readonly kind: 'issue' | 'pull_request'
  readonly htmlUrl: string
  readonly author: string
  readonly assignees: readonly string[]
  readonly labels: readonly string[]
  readonly taskTotal: number
  readonly taskDone: number
  readonly updatedAt: string
  readonly createdAt: string
}

export interface GitHubConnectorCounts {
  readonly organizations: number
  readonly projects: number
  readonly repos: number
  readonly issues: number
  readonly openTasks: number
}

export interface GitHubConnectorStatus {
  readonly connectorAvailable: boolean
  readonly configured: boolean
  readonly enabled: boolean
  readonly connected: boolean
  readonly accountLabel?: string
  readonly login?: string
  readonly apiBaseUrl: string
  readonly authSource?: string
  readonly lastSyncAtMs?: number
  readonly warning?: string
  readonly counts: GitHubConnectorCounts
}

export interface GitHubWorkbenchSnapshot {
  readonly syncedAtMs: number
  readonly login: string
  readonly apiBaseUrl: string
  readonly organizations: readonly GitHubOrganizationItem[]
  readonly projects: readonly GitHubProjectItem[]
  readonly repos: readonly GitHubRepoItem[]
  readonly issues: readonly GitHubIssueTaskItem[]
  readonly projectsV2Note?: string
}

export interface GitHubSyncDataResponse {
  readonly status: GitHubConnectorStatus
  readonly snapshot: GitHubWorkbenchSnapshot | null
}

export interface GitHubSyncRequest {
  readonly orgs?: readonly string[]
  readonly includeClosed?: boolean
}
