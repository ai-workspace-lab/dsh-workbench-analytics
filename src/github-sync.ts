import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {
  GitHubConnectorStatus,
  GitHubIssueTaskItem,
  GitHubOrganizationItem,
  GitHubProjectItem,
  GitHubRepoItem,
  GitHubSyncDataResponse,
  GitHubSyncRequest,
  GitHubWorkbenchSnapshot,
} from './types.js'

interface ConnectorViewLike {
  readonly definition?: { readonly id?: string; readonly defaultBaseUrl?: string; readonly defaultEnvRef?: string }
  readonly settings?: {
    readonly enabled?: boolean
    readonly baseUrl?: string
    readonly envRef?: string
    readonly authMethod?: string
  }
  readonly credential?: {
    readonly configured?: boolean
    readonly source?: string
  }
  readonly runtime?: {
    readonly state?: string
    readonly accountLabel?: string
    readonly message?: string
  }
}

interface ConnectorsServiceLike {
  getInstanceSettings?(id: string): {
    readonly enabled?: boolean
    readonly baseUrl?: string
    readonly envRef?: string
    readonly authMethod?: string
  }
  findDefinition?(id: string): {
    readonly defaultBaseUrl?: string
    readonly defaultEnvRef?: string
  } | undefined
  listViews?(): Promise<readonly ConnectorViewLike[]>
}

interface CredentialRecordLike {
  readonly kind?: string
  readonly key?: string
  readonly payload?: {
    readonly accessToken?: string
    readonly tokenType?: string
    readonly accountLabel?: string
  }
}

interface CredentialsServiceLike {
  readRecord?(key: string): Promise<CredentialRecordLike | undefined>
  describeRecord?(key: string): Promise<{ readonly configured?: boolean }>
  resolve?(ref: string): Promise<{ readonly value?: string; readonly source?: string } | undefined>
  describe?(ref: string): Promise<{ readonly configured?: boolean; readonly source?: string }>
}

interface ResolvedGitHubAuthContext {
  readonly connectorAvailable: boolean
  readonly configured: boolean
  readonly enabled: boolean
  readonly connected: boolean
  readonly accountLabel?: string
  readonly apiBaseUrl: string
  readonly authSource?: string
  readonly token?: string
  readonly warning?: string
}

export class GitHubSyncError extends Error {
  readonly statusCode: number
  readonly code: string

  constructor(message: string, statusCode = 400, code = 'github_sync_error') {
    super(message)
    this.name = 'GitHubSyncError'
    this.statusCode = statusCode
    this.code = code
  }
}

const DEFAULT_GITHUB_API_BASE = 'https://api.github.com'
const GITHUB_CREDENTIAL_KEY = 'connectors/github'
const ENV_REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

export function redactSecret(message: string, secret: string | undefined): string {
  if (!secret || secret.length < 4) return message
  return message.split(secret).join('***')
}

export function validateGitHubApiBaseUrl(rawUrl: string | undefined): string {
  const candidate = (rawUrl ?? '').trim() || DEFAULT_GITHUB_API_BASE
  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    throw new GitHubSyncError(`无效的 GitHub API 地址: ${candidate}`, 400, 'invalid_base_url')
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new GitHubSyncError(
      'GitHub 连接器 API 地址必须使用 HTTPS 协议',
      400,
      'insecure_base_url',
    )
  }
  return parsed.toString().replace(/\/+$/, '')
}

export function resolveGitHubGraphqlUrl(apiBaseUrl: string): string {
  const parsed = new URL(apiBaseUrl)
  if (parsed.hostname === 'api.github.com') {
    return `${parsed.origin}/graphql`
  }
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  if (trimmedPath.endsWith('/api/v3')) {
    return `${parsed.origin}${trimmedPath.slice(0, -3)}/graphql`
  }
  return `${apiBaseUrl}/graphql`
}

export function parseTaskCheckboxes(markdown: string | null | undefined): {
  readonly taskTotal: number
  readonly taskDone: number
} {
  if (!markdown) return { taskTotal: 0, taskDone: 0 }
  let taskTotal = 0
  let taskDone = 0
  const lines = markdown.split(/\r?\n/)
  for (const line of lines) {
    const match = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+/.exec(line)
    if (!match) continue
    taskTotal += 1
    if (match[1] === 'x' || match[1] === 'X') {
      taskDone += 1
    }
  }
  return { taskTotal, taskDone }
}

function emptyCounts(snapshot: GitHubWorkbenchSnapshot | null): GitHubConnectorStatus['counts'] {
  if (!snapshot) {
    return { organizations: 0, projects: 0, repos: 0, issues: 0, openTasks: 0 }
  }
  const openTasks = snapshot.issues.filter((i) => i.state === 'open').length
  return {
    organizations: snapshot.organizations.length,
    projects: snapshot.projects.length,
    repos: snapshot.repos.length,
    issues: snapshot.issues.length,
    openTasks,
  }
}

export class WorkbenchGitHubSyncService {
  readonly #ctx: Context
  readonly #cachePath: string
  readonly #fetchFn: typeof fetch
  readonly #nowFn: () => number

  constructor(
    ctx: Context,
    dshHomeDir: string,
    deps: {
      readonly fetchFn?: typeof fetch
      readonly nowFn?: () => number
    } = {},
  ) {
    this.#ctx = ctx
    this.#cachePath = path.join(dshHomeDir, 'storages', 'workbench-analytics-github.json')
    this.#fetchFn = deps.fetchFn ?? fetch
    this.#nowFn = deps.nowFn ?? Date.now
  }

  private getConnectors(): ConnectorsServiceLike | undefined {
    return (this.#ctx as unknown as { get?: (name: string) => unknown }).get?.('connectors') as
      | ConnectorsServiceLike
      | undefined
  }

  private getCredentials(): CredentialsServiceLike | undefined {
    return (this.#ctx as unknown as { get?: (name: string) => unknown }).get?.('credentials') as
      | CredentialsServiceLike
      | undefined
  }

  private async resolveAuthContext(): Promise<ResolvedGitHubAuthContext> {
    const connectors = this.getConnectors()
    const credentials = this.getCredentials()

    const def = connectors?.findDefinition?.('github')
    const settings = connectors?.getInstanceSettings?.('github')
    let view: ConnectorViewLike | undefined
    if (typeof connectors?.listViews === 'function') {
      try {
        const views = await connectors.listViews()
        view = views.find((v) => v.definition?.id === 'github')
      } catch {
        view = undefined
      }
    }

    const rawBaseUrl =
      settings?.baseUrl || view?.settings?.baseUrl || def?.defaultBaseUrl || DEFAULT_GITHUB_API_BASE
    let apiBaseUrl = DEFAULT_GITHUB_API_BASE
    let warning: string | undefined
    try {
      apiBaseUrl = validateGitHubApiBaseUrl(rawBaseUrl)
    } catch (error) {
      warning = error instanceof Error ? error.message : String(error)
    }

    const enabled = Boolean(settings?.enabled ?? view?.settings?.enabled ?? false)
    const fallbackEnvRef =
      settings?.envRef || view?.settings?.envRef || def?.defaultEnvRef || 'GITHUB_TOKEN'

    let token: string | undefined
    let authSource: string | undefined
    let accountLabel = view?.runtime?.accountLabel
    let configured = Boolean(view?.credential?.configured)

    if (credentials) {
      if (typeof credentials.readRecord === 'function') {
        const record = await credentials.readRecord(GITHUB_CREDENTIAL_KEY).catch(() => undefined)
        if (record?.kind === 'api-key' && record.key?.trim()) {
          token = record.key.trim()
          authSource = 'dsh-credentials:api-key'
          configured = true
        } else if (record?.kind === 'grant' && record.payload?.accessToken?.trim()) {
          token = record.payload.accessToken.trim()
          authSource = 'dsh-credentials:grant'
          accountLabel = accountLabel || record.payload.accountLabel
          configured = true
        }
      }

      if (!token && ENV_REF_PATTERN.test(fallbackEnvRef) && typeof credentials.resolve === 'function') {
        const envResolved = await credentials.resolve(fallbackEnvRef).catch(() => undefined)
        if (envResolved?.value?.trim()) {
          token = envResolved.value.trim()
          authSource = `env:${fallbackEnvRef}`
          configured = true
        }
      }

      if (!configured && typeof credentials.describeRecord === 'function') {
        const info = await credentials.describeRecord(GITHUB_CREDENTIAL_KEY).catch(() => undefined)
        if (info?.configured) configured = true
      }
    }

    const connected = Boolean(token) && (enabled || authSource !== undefined)
    return {
      connectorAvailable: Boolean(connectors || credentials),
      configured: configured || Boolean(token),
      enabled,
      connected: view?.runtime?.state === 'connected' || Boolean(token),
      accountLabel,
      apiBaseUrl,
      authSource,
      token,
      warning,
    }
  }

  private async readCachedSnapshot(): Promise<GitHubWorkbenchSnapshot | null> {
    try {
      const raw = await readFile(this.#cachePath, 'utf8')
      const parsed = JSON.parse(raw) as GitHubWorkbenchSnapshot
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.repos)) {
        return null
      }
      return parsed
    } catch {
      return null
    }
  }

  private async writeCachedSnapshot(snapshot: GitHubWorkbenchSnapshot): Promise<void> {
    const dir = path.dirname(this.#cachePath)
    await mkdir(dir, { recursive: true })
    const tmpPath = `${this.#cachePath}.tmp-${process.pid}-${this.#nowFn()}`
    await writeFile(tmpPath, JSON.stringify(snapshot, null, 2), 'utf8')
    await rename(tmpPath, this.#cachePath)
  }

  async getStatus(): Promise<GitHubConnectorStatus> {
    const [auth, snapshot] = await Promise.all([
      this.resolveAuthContext(),
      this.readCachedSnapshot(),
    ])
    return {
      connectorAvailable: auth.connectorAvailable,
      configured: auth.configured,
      enabled: auth.enabled,
      connected: auth.connected,
      accountLabel: auth.accountLabel,
      login: snapshot?.login || (auth.accountLabel?.startsWith('@') ? auth.accountLabel.slice(1) : undefined),
      apiBaseUrl: auth.apiBaseUrl,
      authSource: auth.authSource,
      lastSyncAtMs: snapshot?.syncedAtMs,
      warning: auth.warning,
      counts: emptyCounts(snapshot),
    }
  }

  async getData(): Promise<GitHubSyncDataResponse> {
    const [status, snapshot] = await Promise.all([this.getStatus(), this.readCachedSnapshot()])
    return { status, snapshot }
  }

  private async fetchJson<T>(
    url: string,
    token: string,
    init?: { readonly method?: string; readonly body?: string },
  ): Promise<{ readonly ok: boolean; readonly status: number; readonly data: T | null }> {
    const res = await this.#fetchFn(url, {
      method: init?.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'dsh-workbench-analytics/0.2.0',
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init?.body ? { body: init.body } : {}),
    })
    let data: T | null = null
    try {
      data = (await res.json()) as T
    } catch {
      data = null
    }
    return { ok: res.ok, status: res.status, data }
  }

  async sync(request: GitHubSyncRequest = {}): Promise<GitHubSyncDataResponse> {
    const auth = await this.resolveAuthContext()
    if (!auth.token) {
      throw new GitHubSyncError(
        'GitHub 连接器尚未配置或未授权，请先前往 设置 -> 连接器 -> GitHub 完成连接',
        401,
        'github_not_connected',
      )
    }
    if (auth.warning) {
      throw new GitHubSyncError(auth.warning, 400, 'invalid_base_url')
    }

    const token = auth.token
    const base = validateGitHubApiBaseUrl(auth.apiBaseUrl)
    const orgFilter = new Set(
      (request.orgs ?? []).map((o) => o.trim().toLowerCase()).filter(Boolean),
    )
    const issueState = request.includeClosed ? 'all' : 'open'

    try {
      // 1. Authenticated user
      const userRes = await this.fetchJson<{ readonly login?: string }>(
        `${base}/user`,
        token,
      )
      if (!userRes.ok || !userRes.data?.login) {
        throw new GitHubSyncError(
          `GitHub 身份校验失败 (HTTP ${userRes.status})，请检查连接器授权`,
          userRes.status === 401 || userRes.status === 403 ? 401 : 502,
          'github_auth_failed',
        )
      }
      const login = userRes.data.login

      // 2. Organizations
      const orgsRes = await this.fetchJson<
        Array<{
          readonly login?: string
          readonly name?: string | null
          readonly description?: string | null
          readonly avatar_url?: string
          readonly html_url?: string
        }>
      >(`${base}/user/orgs?per_page=100`, token)

      const organizations: GitHubOrganizationItem[] = (orgsRes.ok && Array.isArray(orgsRes.data) ? orgsRes.data : [])
        .filter((o) => typeof o.login === 'string' && o.login.length > 0)
        .map((o) => {
          const orgLogin = o.login!
          return {
            login: orgLogin,
            name: o.name?.trim() || orgLogin,
            description: o.description?.trim() || '',
            avatarUrl: o.avatar_url,
            htmlUrl: o.html_url || `https://github.com/${orgLogin}`,
          }
        })

      const orgLoginsLower = new Set(organizations.map((o) => o.login.toLowerCase()))

      // 3. Repositories (user + org repos)
      const repoMap = new Map<string, GitHubRepoItem>()
      const addRepo = (raw: {
        readonly id?: number
        readonly full_name?: string
        readonly name?: string
        readonly owner?: { readonly login?: string }
        readonly description?: string | null
        readonly html_url?: string
        readonly private?: boolean
        readonly default_branch?: string
        readonly language?: string | null
        readonly open_issues_count?: number
        readonly stargazers_count?: number
        readonly updated_at?: string
      }): void => {
        if (!raw.full_name || !raw.owner?.login) return
        if (orgFilter.size > 0 && !orgFilter.has(raw.owner.login.toLowerCase())) return
        repoMap.set(raw.full_name, {
          id: raw.id ?? 0,
          fullName: raw.full_name,
          owner: raw.owner.login,
          name: raw.name || raw.full_name.split('/')[1] || raw.full_name,
          description: raw.description?.trim() || '',
          htmlUrl: raw.html_url || `https://github.com/${raw.full_name}`,
          isPrivate: Boolean(raw.private),
          defaultBranch: raw.default_branch || 'main',
          language: raw.language || undefined,
          openIssuesCount: raw.open_issues_count ?? 0,
          stargazersCount: raw.stargazers_count ?? 0,
          updatedAt: raw.updated_at || new Date(this.#nowFn()).toISOString(),
          isOrgRepo: orgLoginsLower.has(raw.owner.login.toLowerCase()),
        })
      }

      const userReposRes = await this.fetchJson<Parameters<typeof addRepo>[0][]>(
        `${base}/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=100`,
        token,
      )
      if (userReposRes.ok && Array.isArray(userReposRes.data)) {
        for (const r of userReposRes.data) addRepo(r)
      }

      const targetOrgs = organizations
        .filter((o) => orgFilter.size === 0 || orgFilter.has(o.login.toLowerCase()))
        .slice(0, 10)
      for (const org of targetOrgs) {
        const orgReposRes = await this.fetchJson<Parameters<typeof addRepo>[0][]>(
          `${base}/orgs/${encodeURIComponent(org.login)}/repos?sort=updated&per_page=50`,
          token,
        )
        if (orgReposRes.ok && Array.isArray(orgReposRes.data)) {
          for (const r of orgReposRes.data) addRepo(r)
        }
      }

      const repos = Array.from(repoMap.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )

      // 4. Issues & Tasks (across user's /issues plus top active repos)
      const issueMap = new Map<string, GitHubIssueTaskItem>()
      const addIssue = (
        raw: {
          readonly id?: number
          readonly number?: number
          readonly title?: string
          readonly body?: string | null
          readonly state?: string
          readonly html_url?: string
          readonly user?: { readonly login?: string } | null
          readonly assignees?: ReadonlyArray<{ readonly login?: string }>
          readonly labels?: ReadonlyArray<{ readonly name?: string } | string>
          readonly pull_request?: unknown
          readonly repository?: { readonly full_name?: string }
          readonly updated_at?: string
          readonly created_at?: string
        },
        fallbackRepoFullName?: string,
      ): void => {
        const repoFullName =
          raw.repository?.full_name || fallbackRepoFullName || inferRepoFromUrl(raw.html_url)
        if (!repoFullName || typeof raw.number !== 'number' || !raw.title) return
        const owner = repoFullName.split('/')[0] || ''
        if (orgFilter.size > 0 && !orgFilter.has(owner.toLowerCase())) return
        const key = `${repoFullName}#${raw.number}`
        const { taskTotal, taskDone } = parseTaskCheckboxes(raw.body)
        const labels = (raw.labels ?? [])
          .map((l) => (typeof l === 'string' ? l : l?.name ?? ''))
          .filter(Boolean)
        const assignees = (raw.assignees ?? [])
          .map((a) => a.login ?? '')
          .filter(Boolean)

        issueMap.set(key, {
          id: raw.id ?? raw.number,
          number: raw.number,
          repoFullName,
          owner,
          title: raw.title,
          state: raw.state === 'closed' ? 'closed' : 'open',
          kind: raw.pull_request ? 'pull_request' : 'issue',
          htmlUrl: raw.html_url || `https://github.com/${repoFullName}/issues/${raw.number}`,
          author: raw.user?.login || login,
          assignees,
          labels,
          taskTotal,
          taskDone,
          updatedAt: raw.updated_at || new Date(this.#nowFn()).toISOString(),
          createdAt: raw.created_at || new Date(this.#nowFn()).toISOString(),
        })
      }

      const myIssuesRes = await this.fetchJson<Parameters<typeof addIssue>[0][]>(
        `${base}/issues?filter=all&state=${issueState}&sort=updated&per_page=100`,
        token,
      )
      if (myIssuesRes.ok && Array.isArray(myIssuesRes.data)) {
        for (const item of myIssuesRes.data) addIssue(item)
      }

      const reposWithIssues = repos
        .filter((r) => r.openIssuesCount > 0 || request.includeClosed)
        .slice(0, 10)
      for (const repo of reposWithIssues) {
        const repoIssuesRes = await this.fetchJson<Parameters<typeof addIssue>[0][]>(
          `${base}/repos/${repo.fullName}/issues?state=${issueState}&sort=updated&per_page=30`,
          token,
        )
        if (repoIssuesRes.ok && Array.isArray(repoIssuesRes.data)) {
          for (const item of repoIssuesRes.data) addIssue(item, repo.fullName)
        }
      }

      const issues = Array.from(issueMap.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      )

      // 5. GitHub Projects v2 via GraphQL (best-effort; degrades cleanly when read:project scope is absent)
      const { projects, note: projectsV2Note } = await this.syncProjectsV2(
        base,
        token,
        login,
        targetOrgs.slice(0, 5).map((o) => o.login),
      )

      const snapshot: GitHubWorkbenchSnapshot = {
        syncedAtMs: this.#nowFn(),
        login,
        apiBaseUrl: base,
        organizations,
        projects,
        repos,
        issues,
        projectsV2Note,
      }

      await this.writeCachedSnapshot(snapshot)

      const status: GitHubConnectorStatus = {
        connectorAvailable: auth.connectorAvailable,
        configured: auth.configured,
        enabled: auth.enabled,
        connected: true,
        accountLabel: auth.accountLabel || `@${login}`,
        login,
        apiBaseUrl: base,
        authSource: auth.authSource,
        lastSyncAtMs: snapshot.syncedAtMs,
        counts: emptyCounts(snapshot),
      }
      return { status, snapshot }
    } catch (error) {
      if (error instanceof GitHubSyncError) throw error
      const rawMessage = error instanceof Error ? error.message : String(error)
      throw new GitHubSyncError(
        `GitHub 同步失败: ${redactSecret(rawMessage, token)}`,
        502,
        'github_sync_failed',
      )
    }
  }

  private async syncProjectsV2(
    apiBaseUrl: string,
    token: string,
    login: string,
    orgLogins: readonly string[],
  ): Promise<{ readonly projects: GitHubProjectItem[]; readonly note?: string }> {
    const graphqlUrl = resolveGitHubGraphqlUrl(apiBaseUrl)
    const projectMap = new Map<string, GitHubProjectItem>()
    let note: string | undefined

    interface GraphQlProjectNode {
      readonly id?: string
      readonly number?: number
      readonly title?: string
      readonly shortDescription?: string | null
      readonly url?: string
      readonly closed?: boolean
      readonly updatedAt?: string
      readonly items?: { readonly totalCount?: number }
    }

    const viewerQuery = `
      query WorkbenchViewerProjects {
        viewer {
          projectsV2(first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { id number title shortDescription url closed updatedAt items { totalCount } }
          }
        }
      }
    `
    const viewerRes = await this.fetchJson<{
      readonly data?: { readonly viewer?: { readonly projectsV2?: { readonly nodes?: GraphQlProjectNode[] } } }
      readonly errors?: ReadonlyArray<{ readonly type?: string; readonly message?: string }>
    }>(graphqlUrl, token, {
      method: 'POST',
      body: JSON.stringify({ query: viewerQuery }),
    })

    if (!viewerRes.ok || (viewerRes.data?.errors && viewerRes.data.errors.length > 0)) {
      const msg = viewerRes.data?.errors?.[0]?.message || `HTTP ${viewerRes.status}`
      if (/scope|permission|INSUFFICIENT_SCOPES|read:project/i.test(msg) || viewerRes.status === 403) {
        note = 'GitHub Projects v2 需要 read:project 权限，已同步组织、仓库与 Issue/任务。'
      } else {
        note = `Projects v2 同步跳过 (${redactSecret(msg, token)})`
      }
      return { projects: [], note }
    }

    const pushNodes = (
      nodes: readonly GraphQlProjectNode[] | undefined,
      owner: string,
      ownerType: 'user' | 'org',
    ): void => {
      for (const n of nodes ?? []) {
        if (!n?.id || !n.title || typeof n.number !== 'number') continue
        projectMap.set(n.id, {
          id: n.id,
          number: n.number,
          title: n.title,
          owner,
          ownerType,
          shortDescription: n.shortDescription?.trim() || '',
          url: n.url || `https://github.com/users/${owner}/projects/${n.number}`,
          closed: Boolean(n.closed),
          itemCount: n.items?.totalCount ?? 0,
          updatedAt: n.updatedAt || new Date(this.#nowFn()).toISOString(),
        })
      }
    }

    pushNodes(viewerRes.data?.data?.viewer?.projectsV2?.nodes, login, 'user')

    const orgQuery = `
      query WorkbenchOrgProjects($login: String!) {
        organization(login: $login) {
          projectsV2(first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) {
            nodes { id number title shortDescription url closed updatedAt items { totalCount } }
          }
        }
      }
    `
    for (const orgLogin of orgLogins) {
      const orgRes = await this.fetchJson<{
        readonly data?: { readonly organization?: { readonly projectsV2?: { readonly nodes?: GraphQlProjectNode[] } } }
      }>(graphqlUrl, token, {
        method: 'POST',
        body: JSON.stringify({ query: orgQuery, variables: { login: orgLogin } }),
      })
      if (orgRes.ok) {
        pushNodes(orgRes.data?.data?.organization?.projectsV2?.nodes, orgLogin, 'org')
      }
    }

    return {
      projects: Array.from(projectMap.values()).sort((a, b) =>
        b.updatedAt.localeCompare(a.updatedAt),
      ),
      note,
    }
  }
}

function inferRepoFromUrl(htmlUrl: string | undefined): string | undefined {
  if (!htmlUrl) return undefined
  const match = /github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\//.exec(htmlUrl)
  return match?.[1]
}
