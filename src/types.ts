export type WorkbenchTimeRange = 'all' | '30d' | '7d'

export type WorkbenchTabId =
  | 'overview'
  | 'models'
  | 'todos'
  | 'projects'
  | 'board'
  | 'inbox'

export type TaskThreadStatus = 'pending' | 'in_progress' | 'completed'

export interface SessionTodoEntry {
  readonly content: string
  readonly status: 'pending' | 'in_progress' | 'completed'
}

export type ReasoningEffortBucket = 'max' | 'high' | 'medium' | 'low' | 'none'

export type ModelCallSourceKind = 'conversation' | 'compaction' | 'other'

export interface SessionCallRecord {
  readonly id: string
  readonly sessionId: string
  readonly sessionTitle: string
  readonly project: string
  readonly provider: string
  readonly model: string
  readonly timestampMs: number
  readonly reasoningEffort: ReasoningEffortBucket
  readonly sourceKind: ModelCallSourceKind
  readonly uncachedInputTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly replyOutputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly totalTokens: number
  readonly ttftMs: number | null
  readonly thinkingMs: number | null
  readonly generationMs: number | null
  readonly durationMs: number | null
  readonly tokensPerSec: number | null
  readonly status: 'ok' | 'error'
  readonly errorCode?: string
  readonly errorStatus?: number
  readonly errorMessage?: string
  readonly reasoningPreview?: string
  readonly replyPreview?: string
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
  readonly calls?: readonly SessionCallRecord[]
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

export interface ModelAnalyticsDeltas {
  readonly totalTokensPct: number | null
  readonly inputTokensPct: number | null
  readonly outputTokensPct: number | null
  readonly cacheTokensPct: number | null
  readonly cacheHitRatePts: number | null
}

export interface ModelAnalyticsKpis {
  readonly totalTokens: number
  readonly uncachedInputTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly replyOutputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly nonCachedTokens: number
  readonly totalCalls: number
  readonly conversationCount: number
  readonly errorCount: number
  readonly slowCount: number
  readonly inputSharePercent: number
  readonly reasoningShareOfOutputPercent: number
  readonly cacheHitRatePercent: number | null
  readonly avgTokensPerSec: number | null
  readonly avgTtftMs: number | null
  readonly deltas: ModelAnalyticsDeltas
}

export interface HourlyTrendPoint {
  readonly hour: number
  readonly label: string
  readonly uncachedInputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly totalTokens: number
  readonly calls: number
  readonly errors: number
  readonly cacheHitRatePercent: number | null
  readonly avgTokensPerSec: number | null
}

export interface HourlyHeatmapCell {
  readonly dayOfWeek: number
  readonly hour: number
  readonly calls: number
  readonly tokens: number
  readonly level: 0 | 1 | 2 | 3 | 4
}

export interface DailyActivityCell {
  readonly date: string
  readonly dayOfWeek: number
  readonly weekIndex: number
  readonly calls: number
  readonly tokens: number
  readonly level: 0 | 1 | 2 | 3 | 4
}

export interface DistributionSlice {
  readonly key: string
  readonly label: string
  readonly tokens: number
  readonly calls: number
  readonly tokenSharePercent: number
  readonly callSharePercent: number
}

export interface TokenComposition {
  readonly cacheReadTokens: number
  readonly uncachedInputTokens: number
  readonly cacheWriteTokens: number
  readonly replyOutputTokens: number
  readonly reasoningOutputTokens: number
}

export interface ModelAnalyticsSummary {
  readonly range: WorkbenchTimeRange
  readonly kpis: ModelAnalyticsKpis
  readonly hourlyTrend: readonly HourlyTrendPoint[]
  readonly activityHeatmap: {
    readonly cells: readonly HourlyHeatmapCell[]
    readonly peakWindowLabel: string
    readonly peakWindowCalls: number
    readonly totalCalls: number
  }
  readonly calendarActivity: {
    readonly months: readonly HeatmapMonthLabel[]
    readonly cells: readonly DailyActivityCell[]
  }
  readonly modelDistribution: readonly DistributionSlice[]
  readonly projectDistribution: readonly DistributionSlice[]
  readonly reasoningDistribution: readonly DistributionSlice[]
  readonly tokenComposition: TokenComposition
  readonly sourceDistribution: readonly DistributionSlice[]
  readonly records: readonly SessionCallRecord[]
  readonly totalRecordCount: number
  readonly errorRecordCount: number
  readonly slowRecordCount: number
  readonly slowThresholdMs: number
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
  readonly modelAnalytics?: ModelAnalyticsSummary
  readonly todos: readonly RecentThreadRow[]
  readonly projects: readonly ProjectSummaryItem[]
  readonly inbox: readonly InboxEntry[]
}

export interface WorkbenchAnalyticsConfig {
  readonly dshHome?: string
  readonly maxRecentRows?: number
}

export type TaskBoardColumn = 'backlog' | 'todo' | 'in_progress' | 'done' | 'failed'

export type TaskBoardPriority = 'low' | 'medium' | 'high'

export interface TaskBoardItem {
  readonly id: string
  readonly title: string
  readonly description: string
  readonly status: TaskBoardColumn
  readonly priority: TaskBoardPriority
  readonly project: string
  readonly org?: string
  readonly archived: boolean
  readonly source: 'local' | 'github'
  readonly githubRef?: string
  readonly githubUrl?: string
  readonly labels: readonly string[]
  readonly taskTotal: number
  readonly taskDone: number
  readonly createdAtMs: number
  readonly updatedAtMs: number
}

export interface TaskBoardCounts {
  readonly backlog: number
  readonly todo: number
  readonly in_progress: number
  readonly done: number
  readonly failed: number
  readonly archived: number
  readonly total: number
}

export interface TaskBoardListResponse {
  readonly items: readonly TaskBoardItem[]
  readonly counts: TaskBoardCounts
  readonly projects: readonly string[]
}

export interface TaskBoardCreateInput {
  readonly title: string
  readonly description?: string
  readonly status?: TaskBoardColumn
  readonly priority?: TaskBoardPriority
  readonly project?: string
  readonly org?: string
  readonly labels?: readonly string[]
}

export interface TaskBoardUpdateInput {
  readonly id: string
  readonly title?: string
  readonly description?: string
  readonly status?: TaskBoardColumn
  readonly priority?: TaskBoardPriority
  readonly project?: string
  readonly archived?: boolean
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

export interface TaskBoardSyncGitHubRequest extends GitHubSyncRequest {
  readonly useCache?: boolean
}

export interface TaskBoardSyncGitHubResponse {
  readonly imported: number
  readonly updated: number
  readonly board: TaskBoardListResponse
  readonly github: GitHubSyncDataResponse
}
