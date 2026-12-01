import type { ReactElement } from 'react'
import type { GitHubConnectorStatus, GitHubOrganizationItem } from '../types.js'

export interface GitHubSyncBarProps {
  readonly status: GitHubConnectorStatus | null
  readonly organizations: readonly GitHubOrganizationItem[]
  readonly selectedOrg: string
  readonly syncing: boolean
  readonly syncError: string | null
  readonly onSelectOrg: (org: string) => void
  readonly onSync: () => void
}

function formatSyncTime(ms: number | undefined): string {
  if (!ms) return '尚未同步'
  try {
    return new Date(ms).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return '已同步'
  }
}

export function GitHubSyncBar({
  status,
  organizations,
  selectedOrg,
  syncing,
  syncError,
  onSelectOrg,
  onSync,
}: GitHubSyncBarProps): ReactElement {
  const connected = Boolean(status?.configured || status?.connected)
  const accountText = status?.accountLabel || (status?.login ? `@${status.login}` : 'GitHub 连接器')

  return (
    <div className="wb-card wb-gh-bar" data-wb-github-bar="true">
      <div className="wb-gh-bar-row">
        <div className="wb-gh-bar-meta">
          <span className="wb-pill" data-tone={connected ? 'success' : 'muted'}>
            <span className="wb-dot" data-status={connected ? 'completed' : 'pending'} />
            <span>{connected ? `连接器已接入 · ${accountText}` : 'GitHub 连接器未授权'}</span>
          </span>
          {connected ? (
            <span style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
              {`组织 ${status?.counts.organizations ?? 0} · 项目/仓库 ${(status?.counts.projects ?? 0) + (status?.counts.repos ?? 0)} · Open Issue ${status?.counts.openTasks ?? 0} · 上次同步 ${formatSyncTime(status?.lastSyncAtMs)}`}
            </span>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--wb-text-muted)' }}>
              请在「设置 → 连接器 → GitHub」完成 OAuth / 设备流或 Token 授权后同步组织、项目与 Issue。
            </span>
          )}
        </div>

        <button
          type="button"
          className="wb-btn wb-btn-primary"
          data-wb-github-sync="true"
          disabled={syncing || !connected}
          onClick={onSync}
        >
          {syncing ? '同步中…' : '同步 GitHub'}
        </button>
      </div>

      {organizations.length > 0 && (
        <div className="wb-chip-row" aria-label="GitHub 组织筛选">
          <button
            type="button"
            className="wb-chip"
            data-active={selectedOrg === '' ? 'true' : 'false'}
            onClick={() => onSelectOrg('')}
          >
            {`全部组织 (${organizations.length})`}
          </button>
          {organizations.map((org) => (
            <button
              key={org.login}
              type="button"
              className="wb-chip"
              data-active={selectedOrg === org.login ? 'true' : 'false'}
              onClick={() => onSelectOrg(org.login)}
            >
              {org.name !== org.login ? `${org.name} (${org.login})` : org.login}
            </button>
          ))}
        </div>
      )}

      {(syncError || status?.warning) && (
        <div role="alert" style={{ marginTop: 8, fontSize: 12, color: '#dc2626' }}>
          {syncError || status?.warning}
        </div>
      )}
    </div>
  )
}
