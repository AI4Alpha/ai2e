import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLinearApi, QUERIES } from '../lib/linear-api.js'
import { LinearError } from '../lib/errors.js'
import { TokenManager } from '../lib/auth.js'
import { OwnerIdentity, RECHECK_MS } from '../lib/owner.js'
import { createMemoryVault } from '../lib/vault.js'
import { apply } from '../index.js'
import { CACHE_MS, createReviewFeed, DESCRIPTION_LIMIT, HUMAN_REVIEW_STATE, scrub, SERVICE_NAME } from '../lib/review-feed.js'
import { HUMAN, HUMAN_KEY, COLLEAGUE, MockLinear } from './mock-linear.mjs'
import { ownerRecord, tempDir } from './helpers.mjs'

/** 按 humanReview 查询语义实现的 mock 端口；leak=true 模拟上游没有按条件过滤（验证服务自己的过滤）。 */
class ReviewMock extends MockLinear {
  constructor(options) {
    super(options)
    this.leak = false
    this.reviewCalls = []
    this.failWith = null
  }

  async humanReviewIssues(token, { assigneeId, stateName, after = null, first, personal = false } = {}) {
    this.gate('humanReviewIssues')
    this.reviewCalls.push({ token, assigneeId, stateName, after, first, personal })
    if (!personal) throw new LinearError('auth', '审核扫描必须用个人 API key')
    if (!this.personalKeys.get(token)) throw new LinearError('auth', '个人 API key 无效或已被撤销')
    if (this.failWith) throw this.failWith
    let list = [...this.issues.values()].map((i) => this.render(i))
    if (!this.leak) {
      list = list.filter((i) => i.assignee?.id === assigneeId && i.state.name.toLowerCase() === stateName.toLowerCase() && !['completed', 'canceled'].includes(i.state.type))
    }
    list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    const { items, pageInfo } = this.page(list, after, first)
    return { issues: items, pageInfo }
  }
}

async function setup({ projectDirs, owner = HUMAN, configureApp = true, pageSize, cacheMs, clock, linear = new ReviewMock(), ownerRecordOverride } = {}) {
  const now = { value: Date.UTC(2026, 10, 20, 8, 0, 0) }
  const tick = clock ?? (() => now.value)
  const vault = createMemoryVault()
  const ownerVault = createMemoryVault(ownerRecordOverride ?? (owner ? ownerRecord(owner, owner.id === HUMAN.id ? HUMAN_KEY : 'lin_api_colleague', tick()) : undefined))
  const auth = new TokenManager({ vault, api: linear, clock: tick })
  const ownerIdentity = new OwnerIdentity({ vault: ownerVault, api: linear, clock: tick })
  if (configureApp) {
    const result = await auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
    assert.equal(result.ok, true)
  }
  const warnings = []
  const feed = createReviewFeed({ api: linear, owner: ownerIdentity, projectDirs, clock: tick, cacheMs, pageSize, logger: { warn: (m) => warnings.push(m) } })
  return { linear, vault, ownerVault, auth, owner: ownerIdentity, feed, service: feed.service, now, warnings }
}

const HR = 's-human-review'
const add = (linear, id, over = {}) => linear.addIssue({ id, identifier: `A4A-${id}`, title: `T ${id}`, stateId: HR, ...over })
const secretsOf = async (m) => [m.linear.app.clientSecret, HUMAN_KEY]
const assertNoSecrets = (value, secrets) => {
  const text = JSON.stringify(value)
  for (const secret of secrets) assert.equal(text.includes(secret), false, `结果含敏感内容 ${secret.slice(0, 4)}…`)
  assert.equal(/lin_(api|oauth)_/.test(text), false)
}

test('正常返回：负责人名下的 Human Review issue，字段与契约一致', async () => {
  const m = await setup()
  add(m.linear, 'a1', { title: '待审核一', projectId: 'p-workbench' })
  add(m.linear, 'a2', { title: '待审核二', projectId: null })
  const result = await m.service.listHumanReview()
  assert.equal(result.ok, true)
  assert.equal(result.issues.length, 2)
  const byId = Object.fromEntries(result.issues.map((i) => [i.identifier, i]))
  assert.deepEqual(Object.keys(byId['A4A-a1']).sort(), ['assigneeName', 'description', 'identifier', 'projectName', 'projectPath', 'state', 'title', 'updatedAt', 'url'])
  assert.equal(byId['A4A-a1'].title, '待审核一')
  assert.equal(byId['A4A-a1'].url, 'https://linear.app/ai4e/issue/A4A-a1')
  assert.equal(byId['A4A-a1'].state, HUMAN_REVIEW_STATE)
  assert.equal(byId['A4A-a1'].projectName, 'workbench')
  assert.equal(byId['A4A-a1'].projectPath, null, '没有映射端口时没有路径')
  assert.equal(byId['A4A-a2'].projectName, null)
  assert.equal(byId['A4A-a1'].assigneeName, 'qqq-ppp')
  assert.equal(new Date(byId['A4A-a1'].updatedAt).toISOString(), byId['A4A-a1'].updatedAt)
  assert.equal(result.fetchedAt, new Date(m.now.value).toISOString())
  assert.equal(result.issues[0].identifier, 'A4A-a2', '按更新时间，新的在前')
  assert.equal(m.linear.reviewCalls[0].assigneeId, HUMAN.id)
  assert.equal(m.linear.reviewCalls[0].stateName, 'Human Review')
})

test('描述随结果返回（验收项清单），超长截断，缺失为空串', async () => {
  const m = await setup()
  add(m.linear, 'd1', { description: '- [ ] 第一项\n- [x] 第二项' })
  add(m.linear, 'd2', { description: 'x'.repeat(20_000) })
  add(m.linear, 'd3', { description: undefined })
  const result = await m.service.listHumanReview()
  const by = Object.fromEntries(result.issues.map((i) => [i.identifier, i]))
  assert.equal(by['A4A-d1'].description, '- [ ] 第一项\n- [x] 第二项')
  assert.equal(by['A4A-d2'].description.length, DESCRIPTION_LIMIT)
  assert.equal(by['A4A-d3'].description, '')
})

test('没有待处理 issue：ok 且为空数组', async () => {
  const m = await setup()
  const result = await m.service.listHumanReview()
  assert.deepEqual(result.issues, [])
  assert.equal(result.ok, true)
})

test('分页：按 endCursor 翻到最后一页', async () => {
  const m = await setup({ pageSize: 2 })
  for (let i = 1; i <= 5; i += 1) add(m.linear, `p${i}`)
  const result = await m.service.listHumanReview()
  assert.equal(result.ok, true)
  assert.deepEqual(result.issues.map((i) => i.identifier), ['A4A-p5', 'A4A-p4', 'A4A-p3', 'A4A-p2', 'A4A-p1'])
  assert.deepEqual(m.linear.reviewCalls.map((c) => c.after), [null, '2', '4'])
  assert.ok(m.linear.reviewCalls.every((c) => c.first === 2))
})

test('分页保护：endCursor 缺失或页数超限时停止，不无限翻页', async () => {
  const m = await setup()
  let calls = 0
  m.linear.humanReviewIssues = async () => {
    calls += 1
    return { issues: [], pageInfo: { hasNextPage: true, endCursor: null } }
  }
  assert.equal((await m.service.listHumanReview()).ok, true)
  assert.equal(calls, 1)
  const limited = await setup()
  let pages = 0
  limited.feed.invalidate()
  limited.linear.humanReviewIssues = async () => {
    pages += 1
    return { issues: [], pageInfo: { hasNextPage: true, endCursor: String(pages) } }
  }
  assert.equal((await limited.service.listHumanReview()).ok, true)
  assert.ok(pages <= 10, `页数 ${pages}`)
})

test('过滤：他人负责、其它状态、已完成 / 取消的 Human Review、重复项都不返回；状态名不区分大小写', async () => {
  const m = await setup()
  m.linear.leak = true
  m.linear.addState('human review', 'started')
  add(m.linear, 'ok1')
  add(m.linear, 'lower', { stateId: m.linear.addState('human review', 'started') })
  add(m.linear, 'colleague', { assignee: COLLEAGUE })
  add(m.linear, 'noassignee', { assignee: null })
  add(m.linear, 'progress', { stateId: 's-progress' })
  add(m.linear, 'autoreview', { stateId: 's-auto-review' })
  const ended = m.linear.teams.get('t-a4a').states.length
  m.linear.teams.get('t-a4a').states.push({ id: 's-hr-done', name: 'Human Review', type: 'completed', position: ended })
  add(m.linear, 'done', { stateId: 's-hr-done' })
  const original = m.linear.humanReviewIssues.bind(m.linear)
  m.linear.humanReviewIssues = async (...args) => {
    const r = await original(...args)
    return { ...r, issues: [...r.issues, r.issues[0]] }
  }
  const result = await m.service.listHumanReview()
  assert.equal(result.ok, true)
  assert.deepEqual(result.issues.map((i) => i.identifier).sort(), ['A4A-lower', 'A4A-ok1'])
})

test('not-configured：没有确认本机负责人；没有应用授权不影响', async () => {
  // 应用授权不影响这个只读扫描：没配置应用授权也能读（只用个人 key）
  const noApp = await setup({ configureApp: false })
  add(noApp.linear, 'na1')
  const first = await noApp.service.listHumanReview()
  assert.equal(first.ok, true)
  assert.equal(first.issues.length, 1)
  assert.ok(noApp.linear.reviewCalls.every((c) => c.personal === true), '只用个人 key')
  const noOwner = await setup({ owner: null })
  const second = await noOwner.service.listHumanReview()
  assert.deepEqual([second.ok, second.code], [false, 'not-configured'])
  assert.ok(second.message.length > 0)
  assert.equal(noOwner.linear.reviewCalls.length, 0)
})

test('unauthorized：个人 key 被拒绝；不改变负责人与应用授权的状态（只读扫描不能暂停委托）', async () => {
  const m = await setup()
  add(m.linear, 'x1')
  // 上游撤销了个人 key：请求被拒绝
  m.linear.revokePersonalKey(HUMAN_KEY)
  const a = await m.service.listHumanReview()
  assert.deepEqual([a.ok, a.code], [false, 'unauthorized'])
  assert.equal((await m.owner.status()).status, 'configured', '负责人状态没有被标成失效')
  assert.equal((await m.auth.status()).status, 'authorized', '应用授权没有被暂停')
  // 负责人已被标为失效（委托自己的复查所致）：直接 unauthorized，不请求
  const invalid = await setup()
  await invalid.ownerVault.modify(async (current) => ({ ...current, invalid: { reason: 'key 被拒绝', at: 1 } }))
  const before = invalid.linear.reviewCalls.length
  const b = await invalid.service.listHumanReview()
  assert.deepEqual([b.ok, b.code], [false, 'unauthorized'])
  assert.equal(invalid.linear.reviewCalls.length, before)
  const forbidden = await setup()
  forbidden.linear.failWith = new LinearError('forbidden', '没有权限：issues')
  assert.equal((await forbidden.service.listHumanReview()).code, 'unauthorized')
})

test('unavailable：网络 / 限流 / 接口异常 / 内部错误，都不抛异常且消息不含敏感内容', async () => {
  for (const failWith of [new LinearError('unreachable', '无法连接 Linear：ECONNREFUSED'), new LinearError('rate-limited', 'Linear 限流'), new LinearError('invalid-response', 'issues 返回异常'), new Error('boom')]) {
    const m = await setup()
    m.linear.failWith = failWith
    const result = await m.service.listHumanReview()
    assert.equal(result.ok, false)
    assert.equal(result.code, 'unavailable')
    assert.ok(result.message.length > 0)
    assertNoSecrets(result, await secretsOf(m))
  }
  const down = await setup()
  down.linear.unreachable = true
  assert.equal((await down.service.listHumanReview()).code, 'unavailable')
  const brokenOwner = await setup()
  brokenOwner.owner.status = async () => {
    throw new Error('vault unavailable')
  }
  const broken = await brokenOwner.service.listHumanReview()
  assert.deepEqual([broken.ok, broken.code], [false, 'unavailable'])
})

test('失败不进缓存：恢复后立即拿到数据', async () => {
  const m = await setup()
  add(m.linear, 'r1')
  m.linear.failWith = new LinearError('unreachable', '无法连接 Linear')
  assert.equal((await m.service.listHumanReview()).code, 'unavailable')
  m.linear.failWith = null
  const ok = await m.service.listHumanReview()
  assert.equal(ok.ok, true)
  assert.equal(ok.issues.length, 1)
})

test('fresh snapshot bypasses cache and observes issue leaving Human Review', async () => {
  const m=await setup();add(m.linear,'fresh')
  const first=await m.service.listHumanReview()
  assert.equal(first.fresh,true);assert.equal(first.complete,true)
  m.linear.setState('fresh','s-progress')
  const cached=await m.service.listHumanReview()
  assert.equal(cached.fresh,false);assert.equal(cached.issues.length,1)
  const fresh=await m.service.listHumanReview({fresh:true})
  assert.equal(fresh.fresh,true);assert.equal(fresh.complete,true);assert.deepEqual(fresh.issues,[])
  assert.equal(m.linear.reviewCalls.length,2)
})
test('fresh concurrent readers coalesce but never join an older cached request', async () => {
  const m=await setup(),old=Promise.withResolvers(),newer=Promise.withResolvers()
  let calls=0
  m.linear.humanReviewIssues=()=>{calls++;return calls===1?old.promise:newer.promise}
  const a=m.service.listHumanReview()
  await new Promise(r=>setImmediate(r))
  const b=m.service.listHumanReview({fresh:true}),c=m.service.listHumanReview({fresh:true})
  await new Promise(r=>setImmediate(r));assert.equal(calls,2)
  newer.resolve({issues:[],pageInfo:{hasNextPage:false,endCursor:null}})
  const [bf,cf]=await Promise.all([b,c]);assert.deepEqual(bf,cf);assert.equal(bf.complete,true)
  old.resolve({issues:[{identifier:'A4A-old',state:{name:'Human Review',type:'started'},assignee:{id:HUMAN.id}}],pageInfo:{hasNextPage:false,endCursor:null}})
  assert.equal((await a).issues.length,1)
  assert.deepEqual((await m.service.listHumanReview()).issues,[],'late stale result cannot overwrite fresh cache')
})
test('missing pagination metadata and truncated pagination cannot imply object removal',async()=>{
  const m=await setup()
  m.linear.humanReviewIssues=async()=>({issues:[]})
  assert.equal((await m.service.listHumanReview({fresh:true})).complete,false)
  let calls=0
  m.linear.humanReviewIssues=async()=>({issues:[],pageInfo:{hasNextPage:true,endCursor:String(++calls)}})
  const partial=await m.service.listHumanReview({fresh:true})
  assert.equal(partial.ok,true);assert.equal(partial.fresh,true);assert.equal(partial.complete,false);assert.equal(calls,10)
})
test('malformed successful page never becomes authoritative empty snapshot',async()=>{
  const m=await setup()
  for(const response of [{pageInfo:{hasNextPage:false}}, {issues:null,pageInfo:{hasNextPage:false}}, {issues:[{identifier:'A4A-malformed'}],pageInfo:{hasNextPage:false}}]){
    m.linear.humanReviewIssues=async()=>response
    const result=await m.service.listHumanReview({fresh:true})
    assert.equal(result.ok,true);assert.equal(result.complete,false)
  }
})
test('缓存：60 秒内命中不再请求，过期后重新获取；返回副本不会污染缓存', async () => {
  const m = await setup()
  add(m.linear, 'c1')
  const first = await m.service.listHumanReview()
  assert.equal(m.linear.reviewCalls.length, 1)
  first.issues.length = 0
  first.issues.push({ identifier: 'tampered' })
  m.now.value += CACHE_MS - 1
  add(m.linear, 'c2')
  const second = await m.service.listHumanReview()
  assert.equal(m.linear.reviewCalls.length, 1, '命中缓存')
  assert.deepEqual(second.issues.map((i) => i.identifier), ['A4A-c1'])
  assert.equal(second.fetchedAt, new Date(Date.UTC(2026, 10, 20, 8, 0, 0)).toISOString())
  m.now.value += 2
  const third = await m.service.listHumanReview()
  assert.equal(m.linear.reviewCalls.length, 2, '过期后重新获取')
  assert.deepEqual(third.issues.map((i) => i.identifier).sort(), ['A4A-c1', 'A4A-c2'])
  assert.ok(third.fetchedAt > second.fetchedAt)
})

test('缓存不遮蔽配置变化：清除个人 key 后立即 not-configured', async () => {
  const m = await setup()
  add(m.linear, 'c1')
  assert.equal((await m.service.listHumanReview()).ok, true)
  await m.owner.clear()
  assert.equal((await m.service.listHumanReview()).code, 'not-configured')
})

test('并发调用共用一次获取', async () => {
  const m = await setup()
  add(m.linear, 'k1')
  const [a, b, c] = await Promise.all([m.service.listHumanReview(), m.service.listHumanReview(), m.service.listHumanReview()])
  assert.equal(m.linear.reviewCalls.length, 1)
  assert.deepEqual(a, b)
  assert.deepEqual(b, c)
})

test('返回值、错误与日志不含令牌或密钥；错误消息里的令牌被抹掉', async () => {
  const m = await setup()
  add(m.linear, 's1')
  const ok = await m.service.listHumanReview()
  assertNoSecrets(ok, [m.linear.app.clientSecret, HUMAN_KEY])
  const leaky = await setup()
  const leakyToken = HUMAN_KEY
  leaky.linear.failWith = new LinearError('invalid-response', `bad header Authorization: ${leakyToken} and lin_api_abcdef123456 and ${leakyToken}`)
  const failed = await leaky.service.listHumanReview()
  assert.equal(failed.code, 'unavailable')
  assertNoSecrets(failed, [leakyToken, 'lin_api_abcdef123456'])
  assertNoSecrets(leaky.warnings, [leakyToken, 'lin_api_abcdef123456'])
  assert.equal(scrub('x lin_oauth_AAAA1111 y Bearer abc.def'), 'x *** y Bearer ***')
})

test('signal：已中止或中途中止都返回结果而不抛异常，不污染缓存', async () => {
  const m = await setup()
  add(m.linear, 'g1')
  const controller = new AbortController()
  controller.abort()
  const pre = await m.service.listHumanReview({ signal: controller.signal })
  assert.deepEqual([pre.ok, pre.code], [false, 'unavailable'])

  const slow = await setup()
  add(slow.linear, 'g2')
  let release
  slow.linear.humanReviewIssues = () => new Promise((resolve) => { release = () => resolve({ issues: [], pageInfo: { hasNextPage: false, endCursor: null } }) })
  const mid = new AbortController()
  const pending = slow.service.listHumanReview({ signal: mid.signal })
  await new Promise((r) => setImmediate(r))
  mid.abort()
  const aborted = await pending
  assert.deepEqual([aborted.ok, aborted.code], [false, 'unavailable'])
  release()
  await new Promise((r) => setImmediate(r))
  const next = await slow.service.listHumanReview()
  assert.equal(next.ok, true, '获取完成后结果进入缓存，后续调用可用')
})

test('服务对象只读：冻结，只有 listHumanReview', async () => {
  const m = await setup()
  assert.equal(Object.isFrozen(m.service), true)
  assert.deepEqual(Object.keys(m.service), ['listHumanReview'])
})

test('真实 provider：humanReviewIssues 的查询条件与变量、解析', async () => {
  assert.match(QUERIES.humanReview, /assignee: \{ id: \{ eq: \$assigneeId \} \}/)
  assert.match(QUERIES.humanReview, /name: \{ eqIgnoreCase: \$stateName \}/)
  assert.match(QUERIES.humanReview, /type: \{ nin: \["completed", "canceled"\] \}/)
  assert.match(QUERIES.humanReview, /pageInfo \{ hasNextPage endCursor \}/)
  assert.equal(/\b(mutation|comments|attachments)\b/.test(QUERIES.humanReview), false, '只读，只多取描述')
  assert.match(QUERIES.humanReview, /\bdescription\b/, '描述（验收项清单）用于写出具体的审核内容')
  const calls = []
  const request = async (req) => {
    calls.push(req)
    return { status: 200, headers: {}, text: JSON.stringify({ data: { issues: { nodes: [{ id: 'i1', identifier: 'A4A-1', title: 'T', url: 'https://linear.app/x', updatedAt: '2026-11-20T00:00:00.000Z', state: { id: 's', name: 'Human Review', type: 'started' }, project: { id: 'p', name: 'workbench' }, assignee: { id: 'u-human', name: 'qqq-ppp', displayName: 'qqq-ppp' } }], pageInfo: { hasNextPage: true, endCursor: 'c1' } } } }) }
  }
  const api = createLinearApi({ request })
  const page = await api.humanReviewIssues('tok-x', { assigneeId: 'u-human' })
  const personalPage = await api.humanReviewIssues('lin_api_x', { assigneeId: 'u-human', personal: true })
  assert.equal(calls[1].headers.authorization, 'lin_api_x', '个人 key 直接放在 Authorization')
  assert.equal(personalPage.issues.length, 1)
  assert.equal(JSON.parse(calls[0].body).variables.assigneeId, 'u-human')
  assert.equal(JSON.parse(calls[0].body).variables.stateName, 'Human Review')
  assert.equal(calls[0].headers.authorization, 'Bearer tok-x')
  assert.equal(page.issues[0].identifier, 'A4A-1')
  assert.deepEqual(page.pageInfo, { hasNextPage: true, endCursor: 'c1' })
  const bad = createLinearApi({ request: async () => ({ status: 200, headers: {}, text: JSON.stringify({ data: { issues: null } }) }) })
  await assert.rejects(() => bad.humanReviewIssues('tok-x', { assigneeId: 'u' }), (e) => e.code === 'invalid-response')
})

test('projectPath：按项目名（不区分大小写）与项目 id 解析，没有项目 / 没配置目录为 null', async () => {
  const m = await setup({ projectDirs: async () => ({ Workbench: '/Users/x/Project/workbench', 'p-other': '/Users/x/Project/other' }) })
  add(m.linear, 'n1', { projectId: 'p-workbench' })
  add(m.linear, 'n2', { projectId: 'p-other' })
  add(m.linear, 'n3', { projectId: null })
  m.linear.projects.set('p-third', { id: 'p-third', name: 'third' })
  add(m.linear, 'n4', { projectId: 'p-third' })
  const result = await m.service.listHumanReview()
  const by = Object.fromEntries(result.issues.map((i) => [i.identifier, i.projectPath]))
  assert.deepEqual(by, { 'A4A-n1': '/Users/x/Project/workbench', 'A4A-n2': '/Users/x/Project/other', 'A4A-n3': null, 'A4A-n4': null })
  // 上级目录写法 / 非字符串的映射值不算已配置
  const bad = await setup({ projectDirs: () => ({ workbench: '../relative/dir', other: 42 }) })
  add(bad.linear, 'b1')
  assert.equal((await bad.service.listHumanReview()).issues[0].projectPath, null)
})

test('projectPath：缓存的是 issue，路径每次按当时的映射重新解析（映射变化立即生效、不多发请求）', async () => {
  let dirs = { workbench: '/a/one' }
  const m = await setup({ projectDirs: () => dirs })
  add(m.linear, 'm1')
  assert.equal((await m.service.listHumanReview()).issues[0].projectPath, '/a/one')
  dirs = { workbench: '/b/two' }
  assert.equal((await m.service.listHumanReview()).issues[0].projectPath, '/b/two')
  dirs = {}
  assert.equal((await m.service.listHumanReview()).issues[0].projectPath, null)
  assert.equal(m.linear.reviewCalls.length, 1, '命中缓存，只请求一次')
})

test('projectPath：映射读取失败不影响清单，路径为 null 并记一条不含路径的警告', async () => {
  const m = await setup({ projectDirs: async () => { throw new Error('state 坏了') } })
  add(m.linear, 'f1')
  const result = await m.service.listHumanReview()
  assert.equal(result.ok, true)
  assert.equal(result.issues[0].projectPath, null)
  assert.ok(m.warnings.some((w) => w.includes('项目目录映射')))
})

test('projectPath：映射里的路径只出现在 projectPath，不泄漏到其它字段，也不写进状态', async () => {
  const m = await setup({ projectDirs: () => ({ workbench: '/Users/secret/Project/workbench' }) })
  add(m.linear, 'l1', { title: '普通标题' })
  const result = await m.service.listHumanReview()
  const { projectPath, ...rest } = result.issues[0]
  assert.equal(projectPath, '/Users/secret/Project/workbench')
  assert.equal(JSON.stringify(rest).includes('/Users/secret'), false)
  assert.equal(JSON.stringify({ ...result, issues: result.issues.map(({ projectPath: _p, ...o }) => o) }).includes('/Users/secret'), false)
})

test('Host 接线：apply 提供的 projectDirs 合并插件配置与状态文件映射（状态优先）', async () => {
  const root = await tempDir()
  await (await import('node:fs/promises')).writeFile(`${root}/state.json`, JSON.stringify({ version: 1, projects: { workbench: '/state/workbench' } }))
  const provided = new Map()
  const ctx = {
    logger: { warn() {}, info() {} },
    connection: { fetch: { register: () => () => {} } },
    effect(fn) { fn() },
    inject() {},
    on() {},
    get() {},
    provide(name, value) { provided.set(name, value); return () => provided.delete(name) },
  }
  const { createLinearAgent } = await import('../index.js')
  const { resolveConfig } = await import('../lib/config.js')
  const linear = new ReviewMock()
  add(linear, 'w1')
  add(linear, 'w2', { projectId: 'p-other' })
  const ownerVault = createMemoryVault(ownerRecord(HUMAN, HUMAN_KEY, Date.now()))
  const agent = createLinearAgent(ctx, resolveConfig({ root, enabled: false, projects: { workbench: '/config/workbench', other: '/config/other' } }), { api: linear, vault: createMemoryVault(), ownerVault })
  const result = await agent.reviewFeed.service.listHumanReview()
  assert.equal(result.ok, true, result.message)
  const by = Object.fromEntries(result.issues.map((i) => [i.identifier, i.projectPath]))
  assert.deepEqual(by, { 'A4A-w1': '/state/workbench', 'A4A-w2': '/config/other' })
})

test('Host 接线：apply 注册 linearReview 服务，停用时注销', async () => {
  const root = await tempDir()
  const provided = new Map()
  const disposers = []
  const ctx = {
    logger: { warn() {}, info() {} },
    connection: { fetch: { register: () => () => {} } },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    inject() {},
    on() {},
    get() {},
    provide(name, value) {
      provided.set(name, value)
      return () => provided.delete(name)
    },
  }
  apply(ctx, { root, enabled: false })
  assert.equal(typeof provided.get(SERVICE_NAME)?.listHumanReview, 'function')
  // 没配置授权：返回 not-configured 而不是抛异常（凭据服务缺失也算不可用，不抛）
  const result = await provided.get(SERVICE_NAME).listHumanReview()
  assert.equal(result.ok, false)
  assert.ok(['not-configured', 'unavailable'].includes(result.code))
  for (const dispose of disposers) dispose()
  assert.equal(provided.has(SERVICE_NAME), false)
  // 宿主没有 ctx.provide 时不报错
  const bare = { ...ctx, provide: undefined }
  assert.doesNotThrow(() => apply(bare, { root, enabled: false }))
})
