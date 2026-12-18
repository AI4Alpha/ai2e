import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyGraphqlErrors, createLinearApi, GRAPHQL_URL, normalizeIssue, QUERIES, readRateLimit, retryAt, TOKEN_URL } from '../lib/linear-api.js'
import { LinearError } from '../lib/errors.js'

function fakeRequest(responses) {
  const calls = []
  const request = async (req) => {
    calls.push(req)
    const next = responses.shift()
    if (next instanceof Error) throw next
    return { status: next.status ?? 200, text: typeof next.body === 'string' ? next.body : JSON.stringify(next.body) }
  }
  return { request, calls }
}

test('client credentials 请求：Basic 认证、grant_type、scope 逗号分隔', async () => {
  const { request, calls } = fakeRequest([{ body: { access_token: 'tok', token_type: 'Bearer', expires_in: 2591999, scope: 'read write' } }])
  const api = createLinearApi({ request })
  const before = Date.now()
  const token = await api.exchangeToken({ clientId: 'cid', clientSecret: 'sec', scopes: ['read', 'write', 'app:assignable'] })
  assert.equal(calls[0].url, TOKEN_URL)
  assert.equal(calls[0].headers.authorization, `Basic ${Buffer.from('cid:sec').toString('base64')}`)
  assert.equal(calls[0].headers['content-type'], 'application/x-www-form-urlencoded')
  const form = new URLSearchParams(calls[0].body)
  assert.equal(form.get('grant_type'), 'client_credentials')
  assert.equal(form.get('scope'), 'read,write,app:assignable')
  assert.equal(form.get('client_secret'), null, 'Secret 只在 Basic 头里')
  assert.equal(token.accessToken, 'tok')
  assert.ok(token.expiresAt >= before + 2591999 * 1000)
})

test('令牌接口错误分类', async () => {
  const cases = [
    [{ status: 400, body: { error: 'Error', error_description: 'Client does not support the client_credentials grant type' } }, 'grant-disabled'],
    [{ status: 401, body: { error: 'invalid_client' } }, 'invalid-client'],
    [{ status: 503, body: 'down' }, 'unreachable'],
    [new LinearError('unreachable', 'ECONNREFUSED'), 'unreachable'],
  ]
  for (const [response, code] of cases) {
    const api = createLinearApi({ request: fakeRequest([response]).request })
    await assert.rejects(api.exchangeToken({ clientId: 'a', clientSecret: 'b', scopes: ['read'] }), (e) => e.code === code)
  }
})

test('GraphQL：Bearer 令牌、按委托取未结束 issue、分页信息、字段规范化', async () => {
  const node = {
    id: 'uuid-1', identifier: 'A4A-1', title: 'T', description: null, url: 'https://linear.app/x', updatedAt: '2026-11-17T00:00:00Z',
    state: { id: 's', name: 'Todo', type: 'unstarted' }, team: { id: 't', key: 'A4A', name: 'AI4Alpha' }, project: null,
    assignee: { id: 'u', name: 'n', displayName: 'd', url: 'https://linear.app/p' }, delegate: { id: 'app', name: 'dsh' },
  }
  const { request, calls } = fakeRequest([{ body: { data: { viewer: { delegatedIssues: { nodes: [node], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } } } }])
  const api = createLinearApi({ request })
  const page = await api.delegatedIssues('tok', { after: 'c0' })
  assert.equal(calls[0].url, GRAPHQL_URL)
  assert.equal(calls[0].headers.authorization, 'Bearer tok')
  const body = JSON.parse(calls[0].body)
  assert.match(body.query, /delegatedIssues\(first: \$first, after: \$after, filter: \{ state: \{ type: \{ nin: \["completed", "canceled"\] \} \} \}\)/)
  assert.match(body.query, /delegate \{ id name \}/)
  assert.deepEqual(body.variables, { first: 50, after: 'c0' })
  assert.deepEqual(page.pageInfo, { hasNextPage: true, endCursor: 'c1' })
  assert.equal(page.issues[0].description, '')
  assert.equal(page.issues[0].delegate.id, 'app')
  assert.equal(page.issues[0].project, null)
})

test('GraphQL 错误分类：401、AUTHENTICATION_ERROR、限流、5xx、网络错误', async () => {
  const cases = [
    [{ status: 401, body: {} }, 'auth'],
    [{ status: 200, body: { errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] } }, 'auth'],
    [{ status: 429, body: {} }, 'rate-limited'],
    [{ status: 400, body: { errors: [{ message: 'ratelimited', extensions: { code: 'RATELIMITED' } }] } }, 'rate-limited'],
    [{ status: 502, body: 'bad gateway' }, 'unreachable'],
    [new LinearError('unreachable', 'timeout'), 'unreachable'],
    [{ status: 200, body: { data: null } }, 'invalid-response'],
  ]
  for (const [response, code] of cases) {
    const api = createLinearApi({ request: fakeRequest([response]).request })
    await assert.rejects(api.viewer('tok'), (e) => e.code === code, code)
  }
  await assert.rejects(createLinearApi({ request: fakeRequest([]).request }).viewer(''), (e) => e.code === 'auth')
})

test('写操作：评论与状态更新的变量、success=false 视为失败', async () => {
  const comment = { id: 'c1', body: 'b', createdAt: 'x', updatedAt: 'x', user: { id: 'app', name: 'dsh', displayName: 'dsh', isMe: true, app: true } }
  const { request, calls } = fakeRequest([
    { body: { data: { commentCreate: { success: true, comment } } } },
    { body: { data: { issueUpdate: { success: true, issue: { id: 'i', state: { id: 's2', name: 'In Progress', type: 'started' } } } } } },
    { body: { data: { commentUpdate: { success: false } } } },
  ])
  const api = createLinearApi({ request })
  const created = await api.createComment('tok', 'i', 'hello')
  assert.deepEqual(JSON.parse(calls[0].body).variables, { issueId: 'i', body: 'hello' })
  assert.equal(created.author.isMe, true)
  await api.updateIssueState('tok', 'i', 's2')
  assert.deepEqual(JSON.parse(calls[1].body).variables, { id: 'i', stateId: 's2' })
  assert.doesNotMatch(calls[1].body, /assignee|delegate/, '不改 assignee / delegate')
  await assert.rejects(api.updateComment('tok', 'c1', 'x'), (e) => e.code === 'invalid-response')
})

test('issue 不存在返回 null', async () => {
  const api = createLinearApi({ request: fakeRequest([{ body: { errors: [{ message: 'Entity not found', extensions: { code: 'INVALID_INPUT' } }] } }]).request })
  assert.equal(await api.issue('tok', 'x'), null)
})

test('已删除（回收站）的 issue：单个读取当作不存在，委托列表里不返回', async () => {
  const live = { id: 'a', identifier: 'A4A-1', title: 't', trashed: false }
  const dead = { id: 'b', identifier: 'A4A-2', title: 'gone', trashed: true }
  const one = createLinearApi({ request: fakeRequest([{ body: { data: { issue: dead } } }, { body: { data: { issue: live } } }]).request })
  assert.equal(await one.issue('tok', 'b'), null, 'trashed → null')
  assert.equal((await one.issue('tok', 'a')).identifier, 'A4A-1')
  const list = createLinearApi({ request: fakeRequest([{ body: { data: { viewer: { delegatedIssues: { nodes: [live, dead], pageInfo: { hasNextPage: false, endCursor: null } } } } } }]).request })
  assert.deepEqual((await list.delegatedIssues('tok')).issues.map((i) => i.identifier), ['A4A-1'])
  const round = createLinearApi({ request: fakeRequest([{ body: { data: { viewer: { id: 'u', name: 'n', delegatedIssues: { nodes: [live, dead], pageInfo: { hasNextPage: false, endCursor: null } } } } } }]).request })
  assert.deepEqual((await round.round('tok')).issues.map((i) => i.identifier), ['A4A-1'])
})

test('normalizeIssue 拒绝缺少 id 的节点；分类兜底', () => {
  assert.throws(() => normalizeIssue({}), (e) => e.code === 'invalid-response')
  assert.equal(classifyGraphqlErrors([{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }]).code, 'forbidden')
})

test('一轮一个请求：viewer + 委托 issue（按更新时间）+ 每个 issue 最近评论；读额度响应头', async () => {
  const calls = []
  const headers = { 'x-ratelimit-requests-limit': '5000', 'x-ratelimit-requests-remaining': '4990', 'x-ratelimit-requests-reset': '1800000000000', 'x-ratelimit-complexity-limit': '2000000', 'x-ratelimit-complexity-remaining': '1999000', 'x-ratelimit-complexity-reset': '1800000000000', 'x-complexity': '812' }
  const node = { id: 'i1', identifier: 'A4A-1', title: 'T', state: { id: 's', name: 'Todo', type: 'unstarted' }, comments: { nodes: [{ id: 'c1', body: 'b', createdAt: '1', updatedAt: '1', user: { id: 'u', name: 'n', displayName: 'N', isMe: false, app: false } }], pageInfo: { hasNextPage: true } } }
  const api = createLinearApi({ request: async (req) => { calls.push(req); return { status: 200, headers, text: JSON.stringify({ data: { viewer: { id: 'app', name: 'dsh', displayName: 'dsh', delegatedIssues: { nodes: [node], pageInfo: { hasNextPage: false, endCursor: null } } } } }) } } })
  assert.equal(api.rateLimit(), null)
  const result = await api.round('tok')
  assert.equal(calls.length, 1)
  const body = JSON.parse(calls[0].body)
  assert.equal(body.query, QUERIES.round)
  assert.match(body.query, /delegatedIssues\(first: \$first, after: \$after, orderBy: updatedAt/)
  assert.match(body.query, /comments\(first: \$comments, orderBy: updatedAt\)/)
  assert.deepEqual(body.variables, { first: 50, after: null, comments: 10, labels: 10, relations: 10, attachments: 5 })
  assert.equal(result.appUser.id, 'app')
  assert.equal(result.issues[0].comments.complete, false)
  assert.equal(result.issues[0].comments.items[0].author.name, 'N')
  const rl = api.rateLimit()
  assert.deepEqual(rl.requests, { limit: 5000, remaining: 4990, resetAt: 1800000000000 })
  assert.equal(rl.complexity.remaining, 1999000)
  assert.equal(rl.cost, 812)
})

test('额度头解析与限流恢复时间；429 带恢复时间', async () => {
  assert.equal(readRateLimit({}), null)
  const now = 1000
  assert.equal(retryAt({ 'retry-after': '60' }, now), 61000)
  assert.equal(retryAt({ 'x-ratelimit-requests-limit': '10', 'x-ratelimit-requests-remaining': '0', 'x-ratelimit-requests-reset': '9000' }, now), 9000)
  assert.equal(retryAt({}, now), null)
  const api = createLinearApi({ request: async () => ({ status: 429, headers: { 'retry-after': '30' }, text: JSON.stringify({ errors: [{ message: 'x', extensions: { code: 'RATELIMITED' } }] }) }) })
  await assert.rejects(api.round('tok'), (e) => e.code === 'rate-limited' && e.details.retryAt > Date.now())
})

test('个人 API key：Authorization 直接放 key（不加 Bearer），不计入应用额度；无效时为 auth', async () => {
  const calls = []
  const api = createLinearApi({ request: async (req) => { calls.push(req); return { status: 200, headers: { 'x-ratelimit-requests-limit': '2500', 'x-ratelimit-requests-remaining': '1', 'x-ratelimit-requests-reset': '1' }, text: JSON.stringify({ data: { viewer: { id: 'u1', name: 'q', displayName: 'Q', email: 'q@x' } } }) } } })
  const user = await api.personalViewer(' lin_api_x ')
  assert.equal(calls[0].headers.authorization, 'lin_api_x')
  assert.equal(JSON.parse(calls[0].body).query, QUERIES.personalViewer)
  assert.deepEqual(user, { id: 'u1', name: 'q', displayName: 'Q', email: 'q@x' })
  assert.equal(api.rateLimit(), null, '个人额度不记进应用额度')
  const bad = createLinearApi({ request: async () => ({ status: 401, text: '{}' }) })
  await assert.rejects(bad.personalViewer('k'), (e) => e.code === 'auth' && /个人 API key/.test(e.message))
})
