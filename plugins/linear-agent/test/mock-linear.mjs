/**
 * 有状态、契约兼容的 mock Linear provider：实现与 lib/linear-api.js 相同的端口，用于测试协调器、授权与写回。
 * 覆盖：client credentials 开关、Secret 错误、令牌过期/撤销、应用删除、不可达、限流、分页、评论作者、delegate 变化、状态流转、
 * 负责人（assignee）变化、个人 API key（personalViewer）、应用额度（quota → rateLimit()，用完时限流并给出恢复时间）。
 */
import { LinearError } from '../lib/errors.js'

export const APP_USER = { id: 'app-dsh', name: 'dsh', displayName: 'dsh' }
export const HUMAN = { id: 'u-human', name: 'qqq-ppp', displayName: 'qqq-ppp', url: 'https://linear.app/ai4e/profiles/qqq-ppp' }
export const OTHER_APP = { id: 'app-other', name: 'Symphony', displayName: 'Symphony' }
export const COLLEAGUE = { id: 'u-colleague', name: 'colleague', displayName: 'colleague', url: 'https://linear.app/ai4e/profiles/colleague' }
export const HUMAN_KEY = 'lin_api_human'
export const COLLEAGUE_KEY = 'lin_api_colleague'

const STATES = [
  { id: 's-backlog', name: 'Backlog', type: 'backlog', position: 0 },
  { id: 's-todo', name: 'Todo', type: 'unstarted', position: 1 },
  { id: 's-progress', name: 'In Progress', type: 'started', position: 2 },
  { id: 's-review', name: 'In Review', type: 'started', position: 3 },
  { id: 's-rework', name: 'Rework', type: 'started', position: 2.5 },
  { id: 's-human-review', name: 'Human Review', type: 'started', position: 3.2 },
  { id: 's-auto-review', name: 'Auto Review', type: 'started', position: 3.4 },
  { id: 's-merging', name: 'Merging', type: 'started', position: 3.6 },
  { id: 's-done', name: 'Done', type: 'completed', position: 4 },
  { id: 's-canceled', name: 'Canceled', type: 'canceled', position: 5 },
]

export class MockLinear {
  constructor({ clientId = 'cid-1234', clientSecret = 'secret-5678', pageSize = 50, tokenTtlMs = 30 * 86400_000, clock } = {}) {
    this.app = { clientId, clientSecret, clientCredentials: true, deleted: false }
    this.pageSize = pageSize
    this.tokenTtlMs = tokenTtlMs
    this.clock = clock ?? (() => Date.now())
    this.tokens = new Map()
    this.issues = new Map()
    this.commentStore = new Map()
    this.projectUpdateStore = []
    this.seq = 0
    this.unreachable = false
    this.rateLimited = false
    this.calls = []
    /** 应用额度：{limit, remaining, resetAt}；null 表示不返回额度头 */
    this.quota = null
    this.personalKeys = new Map([[HUMAN_KEY, { ...HUMAN, email: 'qqq@example.com' }], [COLLEAGUE_KEY, { ...COLLEAGUE, email: 'colleague@example.com' }]])
    this.teams = new Map([['t-a4a', { id: 't-a4a', key: 'A4A', name: 'AI4Alpha', states: STATES.map((s) => ({ ...s })), labels: [{ id: 'l-plugin', name: 'plugin', color: '#4ea7fc' }, { id: 'l-bug', name: 'bug', color: '#eb5757' }] }]])
    this.created = { issues: [], projects: [] }
    this.projects = new Map([['p-workbench', { id: 'p-workbench', name: 'workbench' }], ['p-other', { id: 'p-other', name: 'other' }]])
  }

  // ---------------------------------------------------------------- 场景控制

  tick() {
    this.seq += 1
    return new Date(Date.UTC(2026, 10, 17, 0, 0, this.seq)).toISOString()
  }

  addIssue({ id, identifier, title = 'Issue', description = '', projectId = 'p-workbench', stateId = 's-todo', assignee = HUMAN, delegate = APP_USER, labels = [], blockedBy = [], teamId = 't-a4a' } = {}) {
    const issue = { id, identifier, title, description, teamId, projectId, stateId, assigneeId: assignee?.id ?? null, delegateId: delegate?.id ?? null, labels: [...labels], blockedBy: [...blockedBy], updatedAt: this.tick() }
    this.issues.set(id, issue)
    this.commentStore.set(id, [])
    return issue
  }

  addComment(issueId, { body, author = HUMAN }) {
    const comment = { id: `c-${++this.seq}`, body, createdAt: this.tick(), updatedAt: null, authorId: author.id }
    comment.updatedAt = comment.createdAt
    this.commentStore.get(issueId).push(comment)
    return comment
  }

  setDelegate(issueId, user) {
    this.issues.get(issueId).delegateId = user?.id ?? null
  }

  /** 给团队加一个状态（如 Rework、Human Review），返回状态 id。 */
  addState(name, type = 'started') {
    const id = `s-${name.toLowerCase().replace(/\s+/g, '-')}`
    if (this.teams.get('t-a4a').states.some((s) => s.id === id)) return id
    this.teams.get('t-a4a').states.push({ id, name, type, position: this.teams.get('t-a4a').states.length })
    return id
  }

  renameState(id, name) {
    for (const team of this.teams.values()) for (const s of team.states) if (s.id === id) s.name = name
  }

  renameProject(id, name) {
    this.projects.get(id).name = name
  }

  /** 第二个团队（状态名不同），返回团队 id */
  addTeam({ id = 't-ops', key = 'OPS', name = 'Ops', states = [{ id: 'o-todo', name: 'Queued', type: 'unstarted', position: 0 }, { id: 'o-doing', name: 'Doing', type: 'started', position: 1 }, { id: 'o-review', name: 'Review', type: 'started', position: 1.5 }, { id: 'o-done', name: 'Shipped', type: 'completed', position: 2 }] } = {}) {
    this.teams.set(id, { id, key, name, states: states.map((s) => ({ ...s })) })
    return id
  }

  async catalog(token) {
    this.gate('catalog')
    this.check(token)
    return {
      teams: [...this.teams.values()].map((t) => ({ id: t.id, key: t.key, name: t.name, states: t.states.map((s) => ({ color: '#95a2b3', ...s })), labels: (t.labels ?? []).map((l) => ({ ...l })) })),
      projects: [...this.projects.values()].map((p) => ({ ...p })),
    }
  }

  removeState(name) {
    const team = this.teams.get('t-a4a')
    team.states = team.states.filter((s) => s.name !== name)
  }

  /** 关联附件（如 GitHub PR）：[{url, metadata}] */
  setAttachments(issueId, attachments) {
    this.issues.get(issueId).attachments = attachments.map((a) => ({ url: a.url, sourceType: a.sourceType ?? 'github', metadata: a.metadata ?? {} }))
  }

  setLabels(issueId, labels) {
    this.issues.get(issueId).labels = [...labels]
  }

  setAssignee(issueId, user) {
    this.issues.get(issueId).assigneeId = user?.id ?? null
  }

  revokePersonalKey(key) {
    this.personalKeys.delete(key)
  }

  /** 应用请求的调用名（不含个人 key 的 personalViewer）。 */
  appCalls() {
    return this.calls.filter((name) => name !== 'personalViewer' && name !== 'catalog')
  }

  setState(issueId, stateId) {
    this.issues.get(issueId).stateId = stateId
  }

  setDescription(issueId, description) {
    this.issues.get(issueId).description = description
  }

  revokeTokens() {
    for (const t of this.tokens.values()) t.revoked = true
  }

  deleteApp() {
    this.app.deleted = true
    this.revokeTokens()
  }

  issueView(id) {
    return this.issues.get(id)
  }

  appComments(issueId) {
    return this.commentStore.get(issueId).filter((c) => c.authorId === APP_USER.id)
  }

  // ---------------------------------------------------------------- 端口实现

  gate(name, { personal = false } = {}) {
    this.calls.push(name)
    if (this.unreachable) throw new LinearError('unreachable', '无法连接 Linear：ECONNREFUSED')
    if (this.rateLimited) throw new LinearError('rate-limited', 'Linear 限流，下一轮再试')
    if (!personal && this.quota) {
      if (this.quota.resetAt <= this.clock()) this.quota.remaining = this.quota.limit
      this.quota.observedAt = this.clock()
      if (this.quota.remaining <= 0) throw new LinearError('rate-limited', 'Linear 限流，等额度恢复后再获取', { retryAt: this.quota.resetAt })
      this.quota.remaining -= 1
    }
  }

  rateLimit() {
    if (!this.quota || this.quota.observedAt === undefined) return null
    return { requests: { limit: this.quota.limit, remaining: this.quota.remaining, resetAt: this.quota.resetAt }, complexity: null, cost: null, observedAt: this.quota.observedAt }
  }

  async personalViewer(apiKey) {
    this.gate('personalViewer', { personal: true })
    const user = this.personalKeys.get(apiKey)
    if (!user) throw new LinearError('auth', '个人 API key 无效或已被撤销')
    return { id: user.id, name: user.name, displayName: user.displayName, email: user.email }
  }

  /** 一次请求：应用用户 + 委托 issue + 每个 issue 最近 comments 条评论（按更新时间，新的在前）。 */
  async round(token, { after = null, first, comments = 15 } = {}) {
    this.gate('round')
    this.check(token)
    const list = [...this.issues.values()]
      .filter((i) => i.delegateId === APP_USER.id)
      .map((i) => {
        const all = this.commentStore.get(i.id).map((c) => this.renderComment(c)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        const blockedBy = (i.blockedBy ?? []).map((bid) => this.issues.get(bid)).filter(Boolean).map((b) => ({ id: b.id, identifier: b.identifier, stateType: this.render(b).state.type }))
        return { ...this.render(i), comments: { items: all.slice(0, comments), complete: all.length <= comments }, labels: [...(i.labels ?? [])], blockedBy, attachments: (i.attachments ?? []).map((a) => ({ ...a, metadata: { ...a.metadata } })) }
      })
      .filter((i) => !['completed', 'canceled'].includes(i.state.type))
    const { items, pageInfo } = this.page(list, after, first)
    return { appUser: { ...APP_USER }, issues: items, pageInfo }
  }

  check(token) {
    const t = this.tokens.get(token)
    if (!t || t.revoked || t.expiresAt <= this.clock()) throw new LinearError('auth', '授权无效或已被撤销')
  }

  user(id) {
    if (!id) return null
    return [APP_USER, HUMAN, OTHER_APP, COLLEAGUE].find((u) => u.id === id) ?? { id, name: id, displayName: id }
  }

  render(issue) {
    const team = this.teams.get(issue.teamId)
    const state = team.states.find((s) => s.id === issue.stateId)
    const assignee = this.user(issue.assigneeId)
    const delegate = this.user(issue.delegateId)
    return {
      id: issue.id,
      identifier: issue.identifier,
      title: issue.title,
      description: issue.description,
      url: `https://linear.app/ai4e/issue/${issue.identifier}`,
      updatedAt: issue.updatedAt,
      state: { id: state.id, name: state.name, type: state.type },
      team: { id: team.id, key: team.key, name: team.name },
      project: issue.projectId ? { ...this.projects.get(issue.projectId) } : null,
      assignee: assignee ? { id: assignee.id, name: assignee.name, displayName: assignee.displayName, url: assignee.url ?? null } : null,
      delegate: delegate ? { id: delegate.id, name: delegate.name } : null,
    }
  }

  renderComment(c) {
    const u = this.user(c.authorId)
    return { id: c.id, body: c.body, createdAt: c.createdAt, updatedAt: c.updatedAt, resolvedAt: c.resolvedAt ?? null, parentId: c.parentId ?? null, author: { id: u.id, name: u.displayName, isMe: u.id === APP_USER.id, app: u.id.startsWith('app-') } }
  }

  page(list, after, first) {
    const start = after ? Number(after) : 0
    const size = Math.min(first ?? this.pageSize, this.pageSize)
    const items = list.slice(start, start + size)
    const end = start + items.length
    return { items, pageInfo: { hasNextPage: end < list.length, endCursor: end < list.length ? String(end) : null } }
  }

  async exchangeToken({ clientId, clientSecret, scopes }) {
    this.gate('exchangeToken')
    if (this.app.deleted || clientId !== this.app.clientId || clientSecret !== this.app.clientSecret) throw new LinearError('invalid-client', 'Client ID 或 Secret 不被接受：invalid_client')
    if (!this.app.clientCredentials) throw new LinearError('grant-disabled', '应用没有开启 client credentials：请在 Linear 应用设置里打开')
    const accessToken = `tok-${++this.seq}`
    this.tokens.set(accessToken, { expiresAt: this.clock() + this.tokenTtlMs, revoked: false, scopes })
    return { accessToken, expiresAt: this.clock() + this.tokenTtlMs, scope: scopes.join(',') }
  }

  async viewer(token) {
    this.gate('viewer')
    this.check(token)
    return { ...APP_USER }
  }

  async delegatedIssues(token, { after = null, first } = {}) {
    this.gate('delegatedIssues')
    this.check(token)
    const list = [...this.issues.values()]
      .filter((i) => i.delegateId === APP_USER.id)
      .map((i) => this.render(i))
      .filter((i) => !['completed', 'canceled'].includes(i.state.type))
    const { items, pageInfo } = this.page(list, after, first)
    return { issues: items, pageInfo }
  }

  async issue(token, id) {
    this.gate('issue')
    this.check(token)
    const issue = this.issues.get(id)
    return issue ? this.render(issue) : null
  }

  async comments(token, issueId, { after = null, first } = {}) {
    this.gate('comments')
    this.check(token)
    const list = this.commentStore.get(issueId)
    if (!list) throw new LinearError('not-found', 'issue 不存在或无权访问')
    const { items, pageInfo } = this.page(list.map((c) => this.renderComment(c)), after, first)
    return { comments: items, pageInfo }
  }

  async teamStates(token, teamId) {
    this.gate('teamStates')
    this.check(token)
    return this.teams.get(teamId).states.map((s) => ({ ...s }))
  }

  async updateIssueState(token, issueId, stateId) {
    this.gate('updateIssueState')
    this.check(token)
    const issue = this.issues.get(issueId)
    issue.stateId = stateId
    issue.updatedAt = this.tick()
    const state = this.teams.get(issue.teamId).states.find((s) => s.id === stateId)
    return { id: issueId, state: { id: state.id, name: state.name, type: state.type } }
  }

  async createComment(token, issueId, body) {
    this.gate('createComment')
    this.check(token)
    return this.renderComment(this.addComment(issueId, { body, author: APP_USER }))
  }

  async updateComment(token, commentId, body) {
    this.gate('updateComment')
    this.check(token)
    for (const list of this.commentStore.values()) {
      const c = list.find((x) => x.id === commentId)
      if (c) {
        if (c.authorId !== APP_USER.id) throw new LinearError('forbidden', '只能修改自己的评论')
        c.body = body
        c.updatedAt = this.tick()
        return this.renderComment(c)
      }
    }
    throw new LinearError('not-found', 'comment not found')
  }

  async resolveComment(token, commentId) {
    this.gate('resolveComment')
    this.check(token)
    for (const list of this.commentStore.values()) {
      const c = list.find((x) => x.id === commentId)
      if (c) {
        c.resolvedAt = this.tick()
        return this.renderComment(c)
      }
    }
    throw new LinearError('not-found', 'comment not found')
  }

  async deleteComment(token, commentId) {
    this.gate('deleteComment')
    this.check(token)
    for (const list of this.commentStore.values()) {
      const index = list.findIndex((x) => x.id === commentId)
      if (index >= 0) {
        list.splice(index, 1)
        return { ok: true }
      }
    }
    throw new LinearError('not-found', 'comment not found')
  }

  // ---------------------------------------------------------------- 项目周报

  /** 设置一个项目的动态（项目周报用）：{issues, comments, inProgress}，按端口形状；projectActivity 按时间过滤。 */
  setActivity(projectId, activity) {
    this.activity = this.activity ?? new Map()
    this.activity.set(projectId, { issues: [], comments: [], inProgress: [], ...activity })
  }

  async projectActivity(token, { projectId, since, until }) {
    this.gate('projectActivity')
    this.check(token)
    const a = this.activity?.get(projectId) ?? { issues: [], comments: [], inProgress: [] }
    const s = Date.parse(since)
    const u = Date.parse(until)
    const touched = (i) => [i.createdAt, i.completedAt, i.canceledAt, ...(i.history ?? []).map((h) => h.createdAt)].some((t) => Date.parse(t) >= s)
    return {
      issues: a.issues.filter(touched),
      comments: a.comments.filter((c) => Date.parse(c.createdAt) >= s && Date.parse(c.createdAt) <= u),
      inProgress: a.inProgress,
      truncated: false,
    }
  }

  async projectUpdates(token, { projectId, after, first = 100 }) {
    this.gate('projectUpdates')
    this.check(token)
    const entries = this.projectUpdateStore.filter((entry) => entry.projectId === projectId)
      .map((entry) => ({ ...entry, projectId, body: entry.body ?? '' }))
    const { items, pageInfo } = this.page(entries, after, first)
    return { updates: items, pageInfo }
  }

  async createIssue(token, { teamId, projectId, title, description, labelIds, assigneeId, delegateId }) {
    this.gate('createIssue')
    this.check(token)
    const team = this.teams.get(teamId)
    if (!team) throw new LinearError('invalid-response', 'team not found')
    const id = 'i-new-' + (this.created.issues.length + 1)
    const issue = this.addIssue({ id, identifier: team.key + '-' + (900 + this.created.issues.length), title, description: description ?? '', projectId: projectId ?? null, teamId, assignee: { id: assigneeId }, delegate: { id: delegateId } })
    issue.labelIds = [...(labelIds ?? [])]
    this.created.issues.push(issue)
    // 委托给应用 dsh 的新 issue：Linear 自动建会话（autoSession=false 模拟没有自动出现）
    if (delegateId === APP_USER.id && this.autoSession !== false) this.addSession(id)
    return { id, identifier: issue.identifier, title, url: 'https://linear.app/x/issue/' + issue.identifier }
  }

  // ---------------------------------------------------------------- Agent Session 与清理（连接诊断）

  addSession(issueId, status = 'pending') {
    this.sessions ??= []
    const session = { id: 's-' + (this.sessions.length + 1), status, issueId, activities: [] }
    this.sessions.unshift(session)
    return session
  }

  /** 故障开关：{ activity: 'forbidden', delete: 'forbidden', archive: 'forbidden', sessionList: 'forbidden', sessionCreate: 'forbidden' } */
  fail(map) {
    this.failures = { ...(this.failures ?? {}), ...map }
  }

  breakIf(name) {
    const mode = this.failures?.[name]
    if (mode) throw new LinearError(mode, name + ' 被拒绝（' + mode + '）')
  }

  async agentSessions(token, { first = 50 } = {}) {
    this.gate('agentSessions')
    this.check(token)
    this.breakIf('sessionList')
    return (this.sessions ?? []).slice(0, first).map((s) => ({ id: s.id, status: s.status, issueId: s.issueId }))
  }

  async createAgentSession(token, issueId) {
    this.gate('createAgentSession')
    this.check(token)
    this.breakIf('sessionCreate')
    const session = this.addSession(issueId, 'active')
    return { id: session.id, status: session.status }
  }

  async createAgentActivity(token, sessionId, content) {
    this.gate('createAgentActivity')
    this.check(token)
    this.breakIf('activity')
    const session = (this.sessions ?? []).find((s) => s.id === sessionId)
    if (!session) throw new LinearError('invalid-response', 'session not found')
    session.activities.push(content)
    return { id: 'a-' + session.activities.length }
  }

  async deleteIssue(token, issueId) {
    this.gate('deleteIssue')
    this.check(token)
    this.breakIf('delete')
    this.issues.get(issueId).trashed = true
    return { id: issueId }
  }

  async archiveIssue(token, issueId) {
    this.gate('archiveIssue')
    this.check(token)
    this.breakIf('archive')
    this.issues.get(issueId).archived = true
    return { id: issueId }
  }

  async issueTrash(token, issueId) {
    this.gate('issueTrash')
    this.check(token)
    const issue = this.issues.get(issueId)
    return issue ? { trashed: issue.trashed === true, archived: issue.archived === true, state: null } : null
  }

  async createLabel(token, { teamId, name }) {
    this.gate('createLabel')
    this.check(token)
    const team = this.teams.get(teamId)
    if (!team) throw new LinearError('invalid-response', 'team not found')
    const label = { id: 'l-new-' + ((this.created.labels = this.created.labels ?? []).length + 1), name, color: '#888888' }
    team.labels.push(label)
    this.created.labels.push({ ...label, teamId })
    return { ...label }
  }

  async createProject(token, { name, teamIds }) {
    this.gate('createProject')
    this.check(token)
    const id = 'p-new-' + (this.created.projects.length + 1)
    const project = { id, name, teamIds: [...teamIds] }
    this.projects.set(id, { id, name })
    this.created.projects.push(project)
    return { id, name }
  }

  async createProjectUpdate(token, { projectId, body, health }) {
    this.gate('createProjectUpdate')
    this.check(token)
    if (!this.projects.has(projectId)) throw new LinearError('not-found', 'project not found')
    const update = { id: `pu-${++this.seq}`, url: `https://linear.app/ai4e/project/${projectId}/updates#pu-${this.seq}`, createdAt: new Date(this.clock()).toISOString(), projectId, body, health }
    this.projectUpdateStore.push(update)
    return { id: update.id, url: update.url, createdAt: update.createdAt }
  }
}

/** 记录建对话、投递、停止的 mock DSH 会话适配器。 */
export class MockHost {
  constructor() {
    this.sessions = new Map()
    this.next = 0
    this.failDeliveries = 0
    this.goneSessions = new Set()
    /** 正在运行回合的对话 */
    this.runningSessions = new Set()
    /** 设置后 requireRoute / createSession 抛出这个错误（模型已不可用） */
    this.routeError = null
    this.routeChecks = []
  }

  async requireRoute(route) {
    this.routeChecks.push(route)
    if (this.routeError) throw this.routeError
  }

  sessionState(sessionId) {
    const live = this.sessions.has(sessionId) && !this.goneSessions.has(sessionId)
    return { live, running: live && this.runningSessions.has(sessionId) }
  }

  async createSession({ cwd, title, route }) {
    if (this.routeError) throw this.routeError
    const sessionId = `sess-${++this.next}`
    this.sessions.set(sessionId, { cwd, title, route, messages: [], stopped: null })
    return { sessionId }
  }

  async deliver(sessionId, text) {
    if (this.goneSessions.has(sessionId)) throw Object.assign(new Error('对话已不存在'), { code: 'session-gone' })
    if (this.failDeliveries > 0) {
      this.failDeliveries -= 1
      throw Object.assign(new Error('会话存储没有确认这条消息'), { code: 'not-persisted' })
    }
    this.sessions.get(sessionId).messages.push(text)
    return { messageId: `m-${this.sessions.get(sessionId).messages.length}` }
  }

  async stop(sessionId, text) {
    this.sessions.get(sessionId).stopped = text
    return { stopped: true }
  }
}
