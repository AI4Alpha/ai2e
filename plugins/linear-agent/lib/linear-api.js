/**
 * 真实 Linear provider：client credentials 换令牌 + GraphQL 读写。只实现端口，不含任何业务判断；
 * 测试用同形的有状态 mock（test/mock-linear.mjs）替换它。
 *
 * 端口方法（全部 async，失败抛 LinearError）：
 * - exchangeToken({clientId, clientSecret, scopes}) → {accessToken, expiresAt, scope}
 * - viewer(token) → {id, name, displayName}
 * - round(token, {after?, first?, comments?}) → {appUser, issues: Issue[], pageInfo}
 *     一次请求取得应用用户、委托给它的未结束 issue（按更新时间，新的在前）与每个 issue 最近更新的
 *     comments 条评论：Issue.comments = {items: Comment[], complete: boolean}（complete=false 表示还有更早的评论），
 *     Issue.labels（标签名）、Issue.blockedBy（inverseRelations 中 type=blocks 的来源 issue：{id, identifier, stateType}）
 *     与 Issue.attachments（{url, sourceType, metadata}，用于识别关联的 GitHub PR）
 * - personalViewer(apiKey) → {id, name, displayName, email}：用个人 API key 确认本机负责人（不用于获取或写回）
 * - catalog(token) → {teams: [{id, key, name, states: [{id, name, type, color, position}]}], projects: [{id, name}]}
 *     低频的团队状态与项目目录（页面打开、「刷新」或缓存过期时查询），不计入每轮 1 个请求
 * - rateLimit() → 最近一次应用令牌请求的额度响应头（见 readRateLimit），没有时为 null
 * - delegatedIssues(token, {after?, first?}) → {issues: Issue[], pageInfo: {hasNextPage, endCursor}}
 *     viewer.delegatedIssues，只取未结束（state.type 不是 completed / canceled）的 issue
 * - humanReviewIssues(token, {assigneeId, stateName?, after?, first?}) → {issues: Issue[], pageInfo}
 *     只读：assignee 是 assigneeId、状态名（不区分大小写）是 stateName（默认 Human Review）且 state.type 不是 completed / canceled 的 issue，按更新时间；
 *     给 lib/review-feed.js（审核插件的「待处理 Human Review」清单）用，不计入每轮 1 个请求
 * - issue(token, id) → Issue | null
 * - comments(token, issueId, {after?, first?}) → {comments: Comment[], pageInfo}
 * - teamStates(token, teamId) → [{id, name, type, position}]
 * - updateIssueState(token, issueId, stateId) → {id, state}
 * - createComment(token, issueId, body) → Comment
 * - updateComment(token, commentId, body) → Comment
 * - resolveComment(token, commentId) → Comment（标记 resolved）
 * - deleteComment(token, commentId) → {ok: true}
 * - projectActivity(token, {projectId, since, until}) → {issues, comments, inProgress, truncated}
 *     项目周报用的低频查询（一次请求，不计入每轮 1 个请求）：项目里 since 之后更新过的 issue（带创建 / 完成 / 取消时间与最近的
 *     状态变化历史）、since–until 之间的评论（带所属 issue）与当前进行中（state.type = started）的 issue
 * - createProjectUpdate(token, {projectId, body, health}) → {id, url, createdAt}：发布 Linear Project update（应用 dsh 身份）
 *
 * 用 node:https 而不是全局 fetch：其他插件会包装全局 fetch（见 ai2e-balance 的说明）。
 * 字段名依据 Linear 公开 GraphQL schema（Issue.delegate、User.delegatedIssues、IssueFilter.delegate）。
 */
import http from 'node:http'
import https from 'node:https'
import { LinearError } from './errors.js'

export const TOKEN_URL = 'https://api.linear.app/oauth/token'
export const GRAPHQL_URL = 'https://api.linear.app/graphql'
export const TIMEOUT_MS = 20_000
/**
 * 每轮请求的规模：issue 每页条数、每个 issue 带回的最近评论 / 标签 / inverseRelations 条数。
 * 按官方复杂度规则（属性 0.1、对象 1、连接乘以 first）估算约 50 × 90 ≈ 4.5k 点（单次上限 10k；30 秒一轮每小时约 0.55M，应用额度 2M）。
 */
export const ROUND_PAGE_SIZE = 50
export const ROUND_COMMENTS = 10
/** 每个 issue 带回的标签数与「被阻塞」关系数 */
export const ROUND_LABELS = 10
export const ROUND_RELATIONS = 10
/** 每个 issue 带回的附件数（识别关联的 GitHub PR 及其 metadata） */
export const ROUND_ATTACHMENTS = 5
/**
 * 项目周报查询的规模：每个连接最多 100 条，每个 issue 最近 10 条历史。按官方复杂度规则估算约 3.5k 点（单次上限 10k）。
 */
export const ACTIVITY_PAGE_SIZE = 100
export const ACTIVITY_HISTORY = 10
const MAX_BODY = 8 * 1024 * 1024

/** 一次 HTTP 请求：{status, text}；网络错误抛 LinearError('unreachable')。 */
export function httpRequest({ url, method = 'POST', headers = {}, body, timeoutMs = TIMEOUT_MS }) {
  return new Promise((resolve, reject) => {
    let u
    try {
      u = new URL(url)
    } catch {
      reject(new LinearError('unreachable', '地址无效'))
      return
    }
    const lib = u.protocol === 'http:' ? http : https
    const req = lib.request(u, { method, headers, timeout: timeoutMs }, (res) => {
      const chunks = []
      let size = 0
      res.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BODY) {
          req.destroy(new Error('response too large'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }))
      res.on('error', (error) => reject(new LinearError('unreachable', `读取响应失败：${error.message}`)))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (error) => reject(new LinearError('unreachable', `无法连接 Linear：${error.message}`)))
    if (body !== undefined) req.write(body)
    req.end()
  })
}

const ISSUE_FIELDS = `
  id identifier title description url updatedAt trashed
  state { id name type }
  team { id key name }
  project { id name }
  assignee { id name displayName url }
  delegate { id name }
`
const COMMENT_FIELDS = 'id body createdAt updatedAt resolvedAt parent { id } user { id name displayName isMe app }'
const PAGE = 'pageInfo { hasNextPage endCursor }'

export const QUERIES = Object.freeze({
  viewer: 'query DshViewer { viewer { id name displayName } }',
  round: `query DshRound($first: Int!, $after: String, $comments: Int!, $labels: Int!, $relations: Int!, $attachments: Int!) {
  viewer { id name displayName delegatedIssues(first: $first, after: $after, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
    nodes { ${ISSUE_FIELDS}
      labels(first: $labels) { nodes { name } }
      inverseRelations(first: $relations) { nodes { type issue { id identifier state { type } } } }
      attachments(first: $attachments) { nodes { url sourceType metadata } }
      comments(first: $comments, orderBy: updatedAt) { nodes { ${COMMENT_FIELDS} } pageInfo { hasNextPage } } } ${PAGE} } }
}`,
  personalViewer: 'query DshOwner { viewer { id name displayName email } }',
  catalog: `query DshCatalog { teams(first: 25) { nodes { id key name states(first: 100) { nodes { id name type color position } } labels(first: 100) { nodes { id name color } } } }
  projects(first: 100) { nodes { id name } } }`,
  delegatedIssues: `query DshDelegated($first: Int!, $after: String) {
  viewer { delegatedIssues(first: $first, after: $after, filter: { state: { type: { nin: ["completed", "canceled"] } } }) {
    nodes { ${ISSUE_FIELDS} } ${PAGE} } }
}`,
  // 审核插件用（lib/review-feed.js）：负责人名下、状态名为 Human Review、未完成的 issue；字段只取审核清单需要的
  humanReview: `query DshHumanReview($assigneeId: ID!, $stateName: String!, $first: Int!, $after: String) {
  issues(first: $first, after: $after, orderBy: updatedAt, filter: { assignee: { id: { eq: $assigneeId } }, state: { name: { eqIgnoreCase: $stateName }, type: { nin: ["completed", "canceled"] } } }) {
    nodes { id identifier title description url updatedAt state { id name type } project { id name } assignee { id name displayName } } ${PAGE} }
}`,
  issue: `query DshIssue($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`,
  comments: `query DshComments($id: String!, $first: Int!, $after: String) {
  issue(id: $id) { comments(first: $first, after: $after) { nodes { ${COMMENT_FIELDS} } ${PAGE} } }
}`,
  teamStates: `query DshTeamStates($teamId: ID!) {
  workflowStates(first: 100, filter: { team: { id: { eq: $teamId } } }) { nodes { id name type position } }
}`,
  createIssue: `mutation DshIssueCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) { success issue { id identifier title url } }
}`,
  createLabel: `mutation DshLabelCreate($input: IssueLabelCreateInput!) {
  issueLabelCreate(input: $input) { success issueLabel { id name color } }
}`,
  createProject: `mutation DshProjectCreate($input: ProjectCreateInput!) {
  projectCreate(input: $input) { success project { id name } }
}`,
  agentSessions: `query DshAgentSessions($first: Int!) {
  agentSessions(first: $first, orderBy: createdAt) { nodes { id status issue { id } } }
}`,
  createAgentSession: `mutation DshAgentSessionCreate($input: AgentSessionCreateOnIssue!) {
  agentSessionCreateOnIssue(input: $input) { success agentSession { id status } }
}`,
  createAgentActivity: `mutation DshAgentActivityCreate($input: AgentActivityCreateInput!) {
  agentActivityCreate(input: $input) { success agentActivity { id } }
}`,
  deleteIssue: `mutation DshIssueDelete($id: String!) { issueDelete(id: $id) { success } }`,
  archiveIssue: `mutation DshIssueArchive($id: String!) { issueArchive(id: $id) { success } }`,
  issueTrash: `query DshIssueTrash($id: String!) { issue(id: $id) { id trashed archivedAt state { id name type } } }`,
  updateIssueState: `mutation DshIssueState($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success issue { id state { id name type } } }
}`,
  createComment: `mutation DshCommentCreate($issueId: String!, $body: String!) {
  commentCreate(input: { issueId: $issueId, body: $body }) { success comment { ${COMMENT_FIELDS} } }
}`,
  updateComment: `mutation DshCommentUpdate($id: String!, $body: String!) {
  commentUpdate(id: $id, input: { body: $body }) { success comment { ${COMMENT_FIELDS} } }
}`,
  resolveComment: `mutation DshCommentResolve($id: String!) {
  commentResolve(id: $id) { success comment { ${COMMENT_FIELDS} } }
}`,
  deleteComment: 'mutation DshCommentDelete($id: String!) { commentDelete(id: $id) { success } }',
  projectActivity: `query DshProjectActivity($projectId: ID!, $since: DateTimeOrDuration!, $until: DateTimeOrDuration!, $first: Int!, $history: Int!) {
  issues(first: $first, orderBy: updatedAt, filter: { project: { id: { eq: $projectId } }, updatedAt: { gte: $since } }) {
    nodes { id identifier title url description createdAt completedAt canceledAt state { name type }
      history(first: $history) { nodes { createdAt fromState { name type } toState { name type } } } }
    pageInfo { hasNextPage } }
  comments(first: $first, filter: { createdAt: { gte: $since, lte: $until }, issue: { project: { id: { eq: $projectId } } } }) {
    nodes { createdAt body user { isMe } issue { id identifier title url state { name type } } }
    pageInfo { hasNextPage } }
  inProgress: issues(first: $first, filter: { project: { id: { eq: $projectId } }, state: { type: { eq: "started" } } }) {
    nodes { id identifier title url description state { name type } }
    pageInfo { hasNextPage } }
}`,
  projectUpdates: `query DshProjectUpdates($projectId: String!, $first: Int!, $after: String) {
    project(id: $projectId) { id projectUpdates(first: $first, after: $after, includeArchived: true) {
      nodes { id body url createdAt project { id } } pageInfo { hasNextPage endCursor }
    } }
  }`,
  createProjectUpdate: `mutation DshProjectUpdate($projectId: String!, $body: String!, $health: ProjectUpdateHealthType) {
  projectUpdateCreate(input: { projectId: $projectId, body: $body, health: $health }) { success projectUpdate { id url createdAt } }
}`,
})

function parseJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** 把 GraphQL 返回的 issue 规范化为端口的 Issue。 */
export function normalizeIssue(node) {
  if (!node || typeof node !== 'object' || typeof node.id !== 'string') throw new LinearError('invalid-response', 'issue 缺少 id')
  const user = (u) => (u && typeof u === 'object' ? { id: String(u.id), name: u.name ?? '', displayName: u.displayName ?? u.name ?? '', url: u.url ?? null } : null)
  return {
    id: node.id,
    identifier: String(node.identifier ?? ''),
    title: String(node.title ?? ''),
    description: typeof node.description === 'string' ? node.description : '',
    url: typeof node.url === 'string' ? node.url : null,
    updatedAt: node.updatedAt ?? null,
    trashed: node.trashed === true,
    state: node.state ? { id: String(node.state.id), name: String(node.state.name ?? ''), type: String(node.state.type ?? '') } : null,
    team: node.team ? { id: String(node.team.id), key: String(node.team.key ?? ''), name: String(node.team.name ?? '') } : null,
    project: node.project ? { id: String(node.project.id), name: String(node.project.name ?? '') } : null,
    assignee: user(node.assignee),
    delegate: node.delegate ? { id: String(node.delegate.id), name: node.delegate.name ?? '' } : null,
  }
}

export function normalizeComment(node) {
  if (!node || typeof node !== 'object' || typeof node.id !== 'string') throw new LinearError('invalid-response', '评论缺少 id')
  const u = node.user
  return {
    id: node.id,
    body: typeof node.body === 'string' ? node.body : '',
    createdAt: node.createdAt ?? null,
    updatedAt: node.updatedAt ?? null,
    resolvedAt: node.resolvedAt ?? null,
    parentId: node.parent?.id ? String(node.parent.id) : null,
    author: u ? { id: String(u.id), name: u.displayName || u.name || '', isMe: u.isMe === true, app: u.app === true } : null,
  }
}

function pageInfo(value) {
  return { hasNextPage: value?.hasNextPage === true, endCursor: typeof value?.endCursor === 'string' ? value.endCursor : null }
}

const num = (value) => {
  const n = Number(Array.isArray(value) ? value[0] : value)
  return Number.isFinite(n) ? n : null
}

/**
 * 读取额度响应头（https://linear.app/developers/rate-limiting）：请求数与复杂度各自的 limit / remaining / reset（UTC 毫秒）。
 * 没有任何额度头时返回 null。
 */
export function readRateLimit(headers, now = Date.now()) {
  const h = headers ?? {}
  const get = (name) => num(h[name] ?? h[name.toLowerCase()])
  const pick = (kind) => {
    const limit = get(`x-ratelimit-${kind}-limit`)
    const remaining = get(`x-ratelimit-${kind}-remaining`)
    const resetAt = get(`x-ratelimit-${kind}-reset`)
    return limit === null && remaining === null ? null : { limit, remaining, resetAt }
  }
  const requests = pick('requests')
  const complexity = pick('complexity')
  if (!requests && !complexity) return null
  return { requests, complexity, cost: get('x-complexity'), observedAt: now }
}

/** 限流时最早可以再试的时间：Retry-After（秒）优先，其次已用完的那项额度（或单接口额度）的重置时间；都没有为 null。 */
export function retryAt(headers, now = Date.now()) {
  const h = headers ?? {}
  const after = num(h['retry-after'])
  if (after !== null && after >= 0) return now + after * 1000
  const limits = readRateLimit(h, now)
  const exhausted = [limits?.requests, limits?.complexity].filter((x) => x && x.remaining !== null && x.remaining <= 0 && x.resetAt > now)
  if (exhausted.length > 0) return Math.max(...exhausted.map((x) => x.resetAt))
  const endpoint = num(h['x-ratelimit-endpoint-requests-reset'])
  if (endpoint !== null && endpoint > now) return endpoint
  return null
}

/** GraphQL 错误 → LinearError。 */
export function classifyGraphqlErrors(errors) {
  const first = errors[0] ?? {}
  const code = String(first.extensions?.code ?? first.extensions?.type ?? '').toUpperCase()
  const message = String(first.message ?? 'Linear 返回错误').slice(0, 300)
  if (code.includes('AUTHENTICATION')) return new LinearError('auth', `授权无效：${message}`)
  if (code.includes('FORBIDDEN')) return new LinearError('forbidden', `没有权限：${message}`)
  if (code.includes('RATELIMIT')) return new LinearError('rate-limited', 'Linear 限流，下一轮再试')
  if (code.includes('NOT_FOUND') || /not found|could not find/i.test(message)) return new LinearError('not-found', message)
  return new LinearError('invalid-response', message)
}

/**
 * @param {{request?: typeof httpRequest, tokenUrl?: string, graphqlUrl?: string, timeoutMs?: number, pageSize?: number}} [options]
 */
export function createLinearApi(options = {}) {
  const request = options.request ?? httpRequest
  const tokenUrl = options.tokenUrl ?? TOKEN_URL
  const graphqlUrl = options.graphqlUrl ?? GRAPHQL_URL
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS
  const pageSize = options.pageSize ?? 50

  let lastRateLimit = null

  /** personal=true：个人 API key（Authorization 直接放 key），额度属于个人，不记进应用额度。 */
  async function graphql(token, query, variables, { personal = false } = {}) {
    if (typeof token !== 'string' || token === '') throw new LinearError('auth', '没有可用的令牌')
    const response = await request({
      url: graphqlUrl,
      method: 'POST',
      headers: { authorization: personal ? token : `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      timeoutMs,
    })
    const now = Date.now()
    if (!personal) lastRateLimit = readRateLimit(response.headers, now) ?? lastRateLimit
    const data = parseJson(response.text)
    const limited = () => new LinearError('rate-limited', 'Linear 限流，等额度恢复后再获取', { retryAt: retryAt(response.headers, now) })
    if (response.status === 401) throw new LinearError('auth', personal ? '个人 API key 无效或已被撤销' : '授权无效或已被撤销')
    if (response.status === 429) throw limited()
    if (response.status >= 500) throw new LinearError('unreachable', `Linear 暂时不可用（HTTP ${response.status}）`)
    if (Array.isArray(data?.errors) && data.errors.length > 0) {
      const error = classifyGraphqlErrors(data.errors)
      if (error.code === 'rate-limited') throw limited()
      if (personal && error.code === 'auth') throw new LinearError('auth', `个人 API key 无效：${error.message.replace(/^授权无效：/, '')}`)
      throw error
    }
    if (response.status === 403) throw new LinearError('forbidden', '没有权限')
    if (response.status < 200 || response.status >= 300 || !data || typeof data.data !== 'object' || data.data === null) {
      throw new LinearError('invalid-response', `Linear 返回异常（HTTP ${response.status}）`)
    }
    return data.data
  }

  function mutationResult(data, field) {
    const payload = data?.[field]
    if (!payload || payload.success !== true) throw new LinearError('invalid-response', `${field} 没有成功`)
    return payload
  }

  return {
    rateLimit() {
      return lastRateLimit
    },

    async round(token, { after = null, first = ROUND_PAGE_SIZE, comments = ROUND_COMMENTS, labels = ROUND_LABELS, relations = ROUND_RELATIONS, attachments = ROUND_ATTACHMENTS } = {}) {
      const data = await graphql(token, QUERIES.round, { first, after, comments, labels, relations, attachments })
      const v = data.viewer
      const connection = v?.delegatedIssues
      if (!v?.id || !connection || !Array.isArray(connection.nodes)) throw new LinearError('invalid-response', 'delegatedIssues 返回异常')
      return {
        appUser: { id: String(v.id), name: String(v.name ?? ''), displayName: String(v.displayName ?? v.name ?? '') },
        issues: connection.nodes.filter((node) => node?.trashed !== true).map((node) => {
          const issue = normalizeIssue(node)
          const nested = node.comments
          issue.comments = Array.isArray(nested?.nodes) ? { items: nested.nodes.map(normalizeComment), complete: nested.pageInfo?.hasNextPage !== true } : null
          issue.labels = Array.isArray(node.labels?.nodes) ? node.labels.nodes.map((l) => String(l?.name ?? '')).filter(Boolean) : []
          // inverseRelations 里 type=blocks 的来源 issue 阻塞本 issue
          issue.blockedBy = Array.isArray(node.inverseRelations?.nodes)
            ? node.inverseRelations.nodes.filter((r) => r?.type === 'blocks' && r.issue?.id).map((r) => ({ id: String(r.issue.id), identifier: String(r.issue.identifier ?? ''), stateType: String(r.issue.state?.type ?? '') }))
            : []
          issue.attachments = Array.isArray(node.attachments?.nodes)
            ? node.attachments.nodes.filter((x) => typeof x?.url === 'string').map((x) => ({ url: x.url, sourceType: x.sourceType ?? null, metadata: x.metadata && typeof x.metadata === 'object' ? x.metadata : {} }))
            : []
          return issue
        }),
        pageInfo: pageInfo(connection.pageInfo),
      }
    },

    async catalog(token) {
      const data = await graphql(token, QUERIES.catalog, {})
      const teams = data.teams?.nodes
      if (!Array.isArray(teams)) throw new LinearError('invalid-response', 'teams 返回异常')
      return {
        teams: teams.map((t) => ({
          id: String(t.id),
          key: String(t.key ?? ''),
          name: String(t.name ?? ''),
          states: (t.states?.nodes ?? []).map((s) => ({ id: String(s.id), name: String(s.name ?? ''), type: String(s.type ?? ''), color: typeof s.color === 'string' ? s.color : null, position: Number(s.position ?? 0) })),
          labels: (t.labels?.nodes ?? []).map((l) => ({ id: String(l.id), name: String(l.name ?? ''), color: typeof l.color === 'string' ? l.color : null })),
        })),
        projects: (data.projects?.nodes ?? []).map((p) => ({ id: String(p.id), name: String(p.name ?? '') })),
      }
    },

    async personalViewer(apiKey) {
      const data = await graphql(String(apiKey ?? '').trim(), QUERIES.personalViewer, {}, { personal: true })
      const v = data.viewer
      if (!v?.id) throw new LinearError('invalid-response', 'viewer 缺少 id')
      return { id: String(v.id), name: String(v.name ?? ''), displayName: String(v.displayName ?? v.name ?? ''), email: typeof v.email === 'string' ? v.email : null }
    },

    async exchangeToken({ clientId, clientSecret, scopes }) {
      if (!clientId || !clientSecret) throw new LinearError('invalid-client', '缺少 Client ID 或 Secret')
      const form = new URLSearchParams({ grant_type: 'client_credentials', scope: scopes.join(',') })
      const basic = Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')
      const response = await request({
        url: tokenUrl,
        method: 'POST',
        headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: form.toString(),
        timeoutMs,
      })
      const data = parseJson(response.text)
      if (response.status >= 500) throw new LinearError('unreachable', `Linear 暂时不可用（HTTP ${response.status}）`)
      if (response.status === 429) throw new LinearError('rate-limited', 'Linear 限流，下一轮再试')
      if (response.status < 200 || response.status >= 300 || typeof data?.access_token !== 'string') {
        const description = String(data?.error_description ?? data?.error ?? `HTTP ${response.status}`).slice(0, 300)
        if (/client_credentials/i.test(description)) throw new LinearError('grant-disabled', '应用没有开启 client credentials：请在 Linear 应用设置里打开')
        if (/scope/i.test(description)) throw new LinearError('forbidden', `权限范围不被接受：${description}`)
        throw new LinearError('invalid-client', `Client ID 或 Secret 不被接受：${description}`)
      }
      const expiresIn = Number(data.expires_in)
      return {
        accessToken: data.access_token,
        expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : null,
        scope: typeof data.scope === 'string' ? data.scope : scopes.join(','),
      }
    },

    async viewer(token) {
      const data = await graphql(token, QUERIES.viewer, {})
      const v = data.viewer
      if (!v?.id) throw new LinearError('invalid-response', 'viewer 缺少 id')
      return { id: String(v.id), name: String(v.name ?? ''), displayName: String(v.displayName ?? v.name ?? '') }
    },

    async delegatedIssues(token, { after = null, first = pageSize } = {}) {
      const data = await graphql(token, QUERIES.delegatedIssues, { first, after })
      const connection = data.viewer?.delegatedIssues
      if (!connection || !Array.isArray(connection.nodes)) throw new LinearError('invalid-response', 'delegatedIssues 返回异常')
      return { issues: connection.nodes.filter((node) => node?.trashed !== true).map(normalizeIssue), pageInfo: pageInfo(connection.pageInfo) }
    },

    async humanReviewIssues(token, { assigneeId, stateName = 'Human Review', after = null, first = pageSize, personal = false } = {}) {
      const data = await graphql(token, QUERIES.humanReview, { assigneeId, stateName, first, after }, { personal })
      const connection = data.issues
      if (!connection || !Array.isArray(connection.nodes)) throw new LinearError('invalid-response', 'issues 返回异常')
      return { issues: connection.nodes.map(normalizeIssue), pageInfo: pageInfo(connection.pageInfo) }
    },

    async issue(token, id) {
      try {
        const data = await graphql(token, QUERIES.issue, { id })
        // 已删除（进回收站）的 issue 当作不存在：不再获取、不再跟踪
        return data.issue && data.issue.trashed !== true ? normalizeIssue(data.issue) : null
      } catch (error) {
        if (error instanceof LinearError && error.code === 'not-found') return null
        throw error
      }
    },

    async comments(token, issueId, { after = null, first = pageSize } = {}) {
      const data = await graphql(token, QUERIES.comments, { id: issueId, first, after })
      const connection = data.issue?.comments
      if (!connection || !Array.isArray(connection.nodes)) throw new LinearError('not-found', 'issue 不存在或无权访问')
      return { comments: connection.nodes.map(normalizeComment), pageInfo: pageInfo(connection.pageInfo) }
    },

    async teamStates(token, teamId) {
      const data = await graphql(token, QUERIES.teamStates, { teamId })
      const nodes = data.workflowStates?.nodes
      if (!Array.isArray(nodes)) throw new LinearError('invalid-response', 'workflowStates 返回异常')
      return nodes.map((s) => ({ id: String(s.id), name: String(s.name ?? ''), type: String(s.type ?? ''), position: Number(s.position ?? 0) }))
    },

    /** 创建 issue：assigneeId 是本人、delegateId 是应用 dsh（都由调用方给出）。 */
    async createIssue(token, { teamId, projectId, title, description, labelIds, assigneeId, delegateId }) {
      const input = { teamId, projectId, title, assigneeId, delegateId }
      if (typeof description === 'string' && description !== '') input.description = description
      if (Array.isArray(labelIds) && labelIds.length > 0) input.labelIds = labelIds
      const payload = mutationResult(await graphql(token, QUERIES.createIssue, { input }), 'issueCreate')
      const issue = payload.issue
      if (!issue?.id) throw new LinearError('invalid-response', 'issueCreate 没有返回 id')
      return { id: String(issue.id), identifier: String(issue.identifier ?? ''), title: String(issue.title ?? title), url: typeof issue.url === 'string' ? issue.url : null }
    },

    async createLabel(token, { teamId, name }) {
      const payload = mutationResult(await graphql(token, QUERIES.createLabel, { input: { teamId, name } }), 'issueLabelCreate')
      const label = payload.issueLabel
      if (!label?.id) throw new LinearError('invalid-response', 'issueLabelCreate 没有返回 id')
      return { id: String(label.id), name: String(label.name ?? name), color: typeof label.color === 'string' ? label.color : null }
    },

    async createProject(token, { name, teamIds }) {
      const payload = mutationResult(await graphql(token, QUERIES.createProject, { input: { name, teamIds } }), 'projectCreate')
      const project = payload.project
      if (!project?.id) throw new LinearError('invalid-response', 'projectCreate 没有返回 id')
      return { id: String(project.id), name: String(project.name ?? name) }
    },

    /** 最近的 Agent Session（新的在前）：{id, status, issueId}；诊断用，不参与日常获取。 */
    async agentSessions(token, { first = 50 } = {}) {
      const data = await graphql(token, QUERIES.agentSessions, { first })
      const nodes = data.agentSessions?.nodes
      if (!Array.isArray(nodes)) throw new LinearError('invalid-response', 'agentSessions 返回异常')
      return nodes.map((n) => ({ id: String(n.id), status: String(n.status ?? ''), issueId: n.issue?.id ? String(n.issue.id) : null }))
    },

    /** 主动在 issue 上建一个会话（诊断用）：返回 {id, status}。 */
    async createAgentSession(token, issueId) {
      const payload = mutationResult(await graphql(token, QUERIES.createAgentSession, { input: { issueId } }), 'agentSessionCreateOnIssue')
      if (!payload.agentSession?.id) throw new LinearError('invalid-response', 'agentSessionCreateOnIssue 没有返回会话 id')
      return { id: String(payload.agentSession.id), status: String(payload.agentSession.status ?? '') }
    },

    /** 向会话发一条活动（content 是 {type, body}）：返回活动 id。 */
    async createAgentActivity(token, sessionId, content) {
      const payload = mutationResult(await graphql(token, QUERIES.createAgentActivity, { input: { agentSessionId: sessionId, content } }), 'agentActivityCreate')
      return { id: payload.agentActivity?.id ? String(payload.agentActivity.id) : null }
    },

    /** 把 issue 移入回收站（30 天内可恢复；不永久删除）。 */
    async deleteIssue(token, issueId) {
      mutationResult(await graphql(token, QUERIES.deleteIssue, { id: issueId }), 'issueDelete')
      return { id: issueId }
    },

    async archiveIssue(token, issueId) {
      mutationResult(await graphql(token, QUERIES.archiveIssue, { id: issueId }), 'issueArchive')
      return { id: issueId }
    },

    /** issue 的回收状态：null（已读不到）或 {trashed, archived, state}。 */
    async issueTrash(token, issueId) {
      try {
        const data = await graphql(token, QUERIES.issueTrash, { id: issueId })
        const n = data.issue
        return n ? { trashed: n.trashed === true, archived: Boolean(n.archivedAt), state: n.state ?? null } : null
      } catch (error) {
        if (error instanceof LinearError && error.code === 'not-found') return null
        throw error
      }
    },

    async updateIssueState(token, issueId, stateId) {
      const payload = mutationResult(await graphql(token, QUERIES.updateIssueState, { id: issueId, stateId }), 'issueUpdate')
      return { id: issueId, state: payload.issue?.state ?? null }
    },

    async createComment(token, issueId, body) {
      const payload = mutationResult(await graphql(token, QUERIES.createComment, { issueId, body }), 'commentCreate')
      return normalizeComment(payload.comment)
    },

    async updateComment(token, commentId, body) {
      const payload = mutationResult(await graphql(token, QUERIES.updateComment, { id: commentId, body }), 'commentUpdate')
      return normalizeComment(payload.comment)
    },

    /** 把评论所在的讨论串标为 resolved（回复要传根评论 id；Linear 以根评论为准）。 */
    async resolveComment(token, commentId) {
      const payload = mutationResult(await graphql(token, QUERIES.resolveComment, { id: commentId }), 'commentResolve')
      return normalizeComment(payload.comment)
    },

    async deleteComment(token, commentId) {
      mutationResult(await graphql(token, QUERIES.deleteComment, { id: commentId }), 'commentDelete')
      return { ok: true }
    },

    async projectActivity(token, { projectId, since, until, first = ACTIVITY_PAGE_SIZE, history = ACTIVITY_HISTORY }) {
      const data = await graphql(token, QUERIES.projectActivity, { projectId, since, until, first, history })
      if (!Array.isArray(data.issues?.nodes) || !Array.isArray(data.comments?.nodes) || !Array.isArray(data.inProgress?.nodes)) throw new LinearError('invalid-response', '项目动态返回异常')
      const state = (s) => (s ? { name: String(s.name ?? ''), type: String(s.type ?? '') } : null)
      const brief = (n) => ({ id: String(n.id), identifier: String(n.identifier ?? ''), title: String(n.title ?? ''), url: typeof n.url === 'string' ? n.url : null, state: state(n.state) })
      return {
        issues: data.issues.nodes.filter((n) => n?.id).map((n) => ({
          ...brief(n),
          description: typeof n.description === 'string' ? n.description.slice(0, 6000) : '',
          createdAt: n.createdAt ?? null,
          completedAt: n.completedAt ?? null,
          canceledAt: n.canceledAt ?? null,
          history: (n.history?.nodes ?? []).filter((x) => x?.toState).map((x) => ({ createdAt: x.createdAt ?? null, from: state(x.fromState), to: state(x.toState) })),
        })),
        comments: data.comments.nodes.filter((n) => n?.issue?.id).map((n) => ({ createdAt: n.createdAt ?? null, body: typeof n.body === 'string' ? n.body.slice(0, 3000) : '', isMe: n.user?.isMe === true, issue: brief(n.issue) })),
        inProgress: data.inProgress.nodes.filter((n) => n?.id).map((n) => ({ ...brief(n), description: typeof n.description === 'string' ? n.description.slice(0, 6000) : '' })),
        truncated: data.issues.pageInfo?.hasNextPage === true || data.comments.pageInfo?.hasNextPage === true || data.inProgress.pageInfo?.hasNextPage === true,
      }
    },

    async projectUpdates(token, {projectId, first=100, after}={}) {
      if(typeof projectId!=='string'||!projectId||!Number.isInteger(first)||first<1||first>100||(after!==undefined&&(typeof after!=='string'||!after||after.length>4096)))throw new LinearError('invalid-input','周报查询参数无效')
      let data
      try{data=await graphql(token,QUERIES.projectUpdates,{projectId,first,...after?{after}:{}})}
      catch(error){
        const code=['auth','invalid-client','grant-disabled','forbidden','unreachable','rate-limited','invalid-response'].includes(error?.code)?error.code:'unreachable'
        throw new LinearError(code,'读取远端周报失败，已暂停生成或发布')
      }
      const connection=data.project?.projectUpdates
      if(data.project?.id!==projectId||!Array.isArray(connection?.nodes)||typeof connection.pageInfo?.hasNextPage!=='boolean')throw new LinearError('invalid-response','项目周报查询返回异常')
      const updates=connection.nodes.map(n=>{
        if(typeof n?.id!=='string'||!n.id||typeof n.body!=='string'||n.project?.id!==projectId||typeof n.createdAt!=='string'||!Number.isFinite(Date.parse(n.createdAt)))throw new LinearError('invalid-response','项目周报记录返回异常')
        return {id:n.id,body:n.body,createdAt:n.createdAt,projectId:n.project.id,url:typeof n.url==='string'?n.url:null}
      })
      return {updates,pageInfo:{hasNextPage:connection.pageInfo.hasNextPage,endCursor:connection.pageInfo.endCursor??null}}
    },

    async createProjectUpdate(token, { projectId, body, health }) {
      const payload = mutationResult(await graphql(token, QUERIES.createProjectUpdate, { projectId, body, health }), 'projectUpdateCreate')
      const u = payload.projectUpdate
      if (!u?.id) throw new LinearError('invalid-response', 'projectUpdateCreate 没有返回 id')
      return { id: String(u.id), url: typeof u.url === 'string' ? u.url : null, createdAt: u.createdAt ?? null }
    },
  }
}
