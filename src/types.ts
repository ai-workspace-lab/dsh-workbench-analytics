export type WorkbenchTimeRange = 'all' | '30d' | '7d'

export type WorkbenchTabId = 'overview' | 'models' | 'todos' | 'projects' | 'inbox'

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
