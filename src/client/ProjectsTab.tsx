import type { ReactElement } from 'react'
import type {
  GitHubConnectorStatus,
  GitHubWorkbenchSnapshot,
  ProjectSummaryItem,
} from '../types.js'
import { GitHubSyncBar } from './GitHubSyncBar.js'

export interface ProjectsTabProps {
  readonly localProjects: readonly ProjectSummaryItem[]
  readonly githubStatus: GitHubConnectorStatus | null
  readonly githubSnapshot: GitHubWorkbenchSnapshot | null
  readonly selectedOrg: string
  readonly syncingGitHub: boolean
  readonly syncError: string | null
  readonly onSelectOrg: (org: string) => void
  readonly onSyncGitHub: () => void
  readonly onStartPrompt?: (prompt: string) => void
}

function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${Math.round(value / 1_000)}K`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function safeExternalUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString()
  } catch {
    // Ignore malformed external URL.
  }
  return undefined
}

export function ProjectsTab({
  localProjects,
  githubStatus,
  githubSnapshot,
  selectedOrg,
  syncingGitHub,
  syncError,
  onSelectOrg,
  onSyncGitHub,
  onStartPrompt,
}: ProjectsTabProps): ReactElement {
  const orgs = githubSnapshot?.organizations ?? []
  const selectedLower = selectedOrg.trim().toLowerCase()
  const filteredProjects = (githubSnapshot?.projects ?? []).filter(
    (p) => !selectedLower || p.owner.toLowerCase() === selectedLower,
  )
  const filteredRepos = (githubSnapshot?.repos ?? []).filter(
    (r) => !selectedLower || r.owner.toLowerCase() === selectedLower,
  )

  return (
    <div data-wb-panel="projects" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <GitHubSyncBar
        status={githubStatus}
        organizations={orgs}
        selectedOrg={selectedOrg}
        syncing={syncingGitHub}
        syncError={syncError}
        onSelectOrg={onSelectOrg}
        onSync={onSyncGitHub}
      />

      {githubSnapshot && (
        <>
          <div className="wb-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 className="wb-section-title" style={{ margin: 0 }}>
                {`GitHub Projects (${filteredProjects.length})`}
              </h3>
              {githubSnapshot.projectsV2Note && (
                <span style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                  {githubSnapshot.projectsV2Note}
                </span>
              )}
            </div>

            {filteredProjects.length > 0 ? (
              <div className="wb-card-grid">
                {filteredProjects.map((proj) => {
                  const href = safeExternalUrl(proj.url)
                  return (
                    <div key={proj.id} className="wb-subcard">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <strong>{`${proj.title} #${proj.number}`}</strong>
                        <span className="wb-pill" data-tone={proj.closed ? 'muted' : 'info'}>
                          {proj.closed ? '已关闭' : `${proj.itemCount} 事项`}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--wb-text-muted)', marginTop: 4 }}>
                        {`${proj.ownerType === 'org' ? '组织' : '个人'} · ${proj.owner}`}
                        {proj.shortDescription ? ` · ${proj.shortDescription}` : ''}
                      </div>
                      {href && (
                        <div style={{ marginTop: 8 }}>
                          <a href={href} target="_blank" rel="noreferrer" className="wb-link-btn">
                            打开 Project ↗
                          </a>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              !githubSnapshot.projectsV2Note && (
                <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                  当前账号或所选组织暂无 GitHub Projects v2 看板。
                </div>
              )
            )}
          </div>

          <div className="wb-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h3 className="wb-section-title" style={{ margin: 0 }}>
              {`GitHub 组织与项目仓库 (${filteredRepos.length})`}
            </h3>
            {filteredRepos.length > 0 ? (
              filteredRepos.map((repo) => {
                const href = safeExternalUrl(repo.htmlUrl)
                return (
                  <div
                    key={repo.fullName}
                    className="wb-subcard"
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{repo.fullName}</strong>
                        <span className="wb-pill" data-tone="muted">
                          {repo.isPrivate ? 'Private' : 'Public'}
                        </span>
                        {repo.isOrgRepo && (
                          <span className="wb-pill" data-tone="info">Org</span>
                        )}
                        {repo.language && (
                          <span className="wb-pill" data-tone="muted">{repo.language}</span>
                        )}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--wb-text-muted)', marginTop: 4 }}>
                        {repo.description || '无仓库描述'}
                        {` · 分支 ${repo.defaultBranch} · Open Issues ${repo.openIssuesCount}`}
                      </div>
                    </div>

                    <div className="wb-toolbar-actions">
                      {href && (
                        <a href={href} target="_blank" rel="noreferrer" className="wb-btn">
                          GitHub ↗
                        </a>
                      )}
                      {onStartPrompt && (
                        <button
                          type="button"
                          className="wb-btn"
                          onClick={() =>
                            onStartPrompt(
                              `请检查 GitHub 仓库 ${repo.fullName}（默认分支 ${repo.defaultBranch}）的当前开放 Issue、PR 和待办任务，并给出下一步推进计划。`,
                            )
                          }
                        >
                          在 DSH 处理
                        </button>
                      )}
                    </div>
                  </div>
                )
              })
            ) : (
              <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                当前筛选下暂无仓库记录。
              </div>
            )}
          </div>
        </>
      )}

      <div className="wb-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 className="wb-section-title" style={{ margin: 0 }}>
          {`本地工作区 / 专项 (${localProjects.length})`}
        </h3>
        {localProjects.map((proj) => (
          <div
            key={proj.project}
            className="wb-subcard"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <div>
              <div style={{ fontWeight: 600 }}>{proj.project}</div>
              <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
                {`${proj.threadCount} 线程 · 待处理 ${proj.pendingCount} · 已完成 ${proj.completedCount}`}
              </div>
            </div>
            <strong>{`${formatCompactTokens(proj.totalTokens)} Tokens`}</strong>
          </div>
        ))}
        {localProjects.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
            暂无本地工作区 / 专项数据
          </div>
        )}
      </div>
    </div>
  )
}
