// 模型设置：没有默认值；没选齐审核插件不可用（不扫描、AI 不能提交、提示段落不出现）；设置页读写（owner、必须在目录里）；
// 初审记录写设置里的模型；新开的处理对话用设置里的模型，没设置就不开。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { ModelSettings, SETTINGS_FORMAT } from '../lib/model-settings.js'
import { normalizeRoute, readModelCatalog } from '../lib/model-route.js'
import { createSessionHost } from '../lib/host/session-host.js'
import { createReviewTools } from '../lib/host/tools.js'
import { createLlmRunner } from '../index.js'
import { COMMIT, fakeLlm, makeFixture, makeRepo, makeSessionHost, readyModels } from './helpers.js'

class FakeBase { constructor(ctx) { this.ctx = ctx } }
const Remote = () => () => {}
const AI = { kind: 'ai', sessionId: 's-alpha' }
const OWNER = { kind: 'user', via: 'remote', principal: 'owner' }

async function makeRemote(t, { principal = 'owner', modelSettings, llm = fakeLlm(), host = makeSessionHost(), getGlobalModel, describerEnabled, scanEnabled = false } = {}) {
  const fx = await makeFixture(t)
  const Cls = defineReviewRemote({ Base: FakeBase, Remote, ...(modelSettings ? { modelSettings } : {}), registry: () => fx.registry, clock: fx.clock.date, sessionHost: () => host })
  const ctx = { typert: { register() {} }, invocation: { peer: { principal: { kind: principal } } }, get: (name) => name === 'llm' ? llm : name === 'workbenchModelDefaults' && getGlobalModel ? { read: getGlobalModel } : undefined }
  return { fx, remote: new Cls(ctx, { root: fx.root, describer: { enabled: describerEnabled }, scan: { enabled: scanEnabled, linear: false } }), host }
}

test('设置文件：没有默认值，读写原子、权限 600、不含凭据；损坏或格式不对按未设置', async (t) => {
  const fx = await makeFixture(t)
  const models = new ModelSettings({ root: fx.root })
  assert.deepEqual(models.read(), { reviewer: null, describer: null, session: null, gate: null })
  assert.deepEqual(models.missing(), ['reviewer', 'describer', 'session'])
  assert.equal(models.ready(), false)
  models.write({ reviewer: { provider: 'acme', model: 'small' } })
  assert.equal(models.route('reviewer'), 'acme/small')
  assert.deepEqual(models.missing(), ['describer', 'session'])
  models.write({ describer: { provider: 'acme', model: 'x/y' }, session: { provider: 'zeta', model: 'z1' } })
  assert.equal(models.ready(), true)
  assert.equal(models.route('describer'), 'acme/x/y', '模型 id 里可以有斜杠')
  assert.equal(((await stat(join(fx.root, '_settings.json'))).mode & 0o777).toString(8), '600')
  assert.equal(((await stat(fx.root)).mode & 0o777).toString(8), '700')
  assert.equal(new ModelSettings({ root: fx.root }).ready(), true, '另一个进程读同一个文件立即一致')
  models.write({ session: null })
  assert.deepEqual(models.missing(), ['session'])
  assert.throws(() => models.write({ nope: { provider: 'a', model: 'b' } }), { code: 'INVALID' })
  assert.throws(() => models.write({ reviewer: { provider: 'a b', model: 'c' } }), { code: 'INVALID' })
  assert.equal(normalizeRoute({ provider: 'a/b', model: 'c' }), null, '提供商 id 不能含斜杠')
  const text = await readFile(join(fx.root, '_settings.json'), 'utf8')
  assert.equal(/key|token|secret/i.test(text), false)
  const optional = new ModelSettings({ root: fx.root, optional: ['describer', 'session'] })
  assert.deepEqual(optional.missing(), [], '可选项不算缺')
})

test('模型目录：宿主 llm 服务里已配置的提供商与模型；没有模型的提供商不出现；没有服务时不可用', async () => {
  const catalog = await readModelCatalog(() => fakeLlm())
  assert.deepEqual(catalog.providers.map((p) => [p.id, p.name, p.models.map((m) => m.id)]), [['acme', 'Acme', ['small', 'big']], ['zeta', 'Zeta', ['z1']]])
  assert.deepEqual(await readModelCatalog(() => undefined), { ok: false, providers: [] })
})

test('模型目录带每个模型自己的等级与默认等级；没有等级的模型 reasoning 为 null', async () => {
  const catalog = await readModelCatalog(() => fakeLlm())
  const [acme, zeta] = catalog.providers
  assert.deepEqual(acme.models.map((m) => [m.id, m.reasoning.efforts.map((e) => e.id), m.reasoning.defaultEffort]), [['small', ['low', 'high'], 'low'], ['big', ['low', 'medium', 'high'], 'medium']])
  assert.equal(zeta.models[0].reasoning, null)
})

test('设置带等级：reasoningEffort 随 provider/model 存取；旧文件（没有等级）仍然有效，表示模型默认；route 标签不含等级', async (t) => {
  const fx = await makeFixture(t)
  const models = new ModelSettings({ root: fx.root })
  models.write({ reviewer: { provider: 'acme', model: 'big', reasoningEffort: 'high' }, describer: { provider: 'acme', model: 'small' } })
  assert.deepEqual(models.pick('reviewer'), { provider: 'acme', model: 'big', reasoningEffort: 'high' })
  assert.deepEqual(models.pick('describer'), { provider: 'acme', model: 'small' })
  assert.equal(models.route('reviewer'), 'acme/big')
  assert.throws(() => models.write({ session: { provider: 'acme', model: 'big', reasoningEffort: 'a b' } }), { code: 'INVALID' })
  const saved = JSON.parse(await readFile(join(fx.root, '_settings.json'), 'utf8'))
  assert.equal(saved.format, SETTINGS_FORMAT)
  assert.deepEqual(saved.reviewer, { provider: 'acme', model: 'big', reasoningEffort: 'high' })
  assert.equal(/key|token|secret/i.test(JSON.stringify(saved)), false)
  const legacyRoot = join(fx.root, 'legacy')
  await mkdir(legacyRoot)
  await writeFile(join(legacyRoot, '_settings.json'), JSON.stringify({ format: SETTINGS_FORMAT, reviewer: { provider: 'acme', model: 'small' }, describer: null, session: { provider: 'zeta', model: 'z1' } }))
  const legacy = new ModelSettings({ root: legacyRoot })
  assert.deepEqual(legacy.pick('reviewer'), { provider: 'acme', model: 'small' })
  assert.deepEqual(legacy.missing(), ['describer'])
  legacy.write({ describer: { provider: 'acme', model: 'big', reasoningEffort: 'low' } })
  assert.deepEqual(legacy.pick('reviewer'), { provider: 'acme', model: 'small' }, '别的项不被改写、不被补上等级')
  assert.equal(legacy.ready(), true)
})

test('没选齐：AI 申请保留 pending 人工、不扫描；选齐后恢复', async (t) => {
  const { remote, fx } = await makeRemote(t, { modelSettings: readyModels({ session: null }) })
  const board = await remote.localService()
  assert.equal(remote.modelsReady(), false)
  const filed = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT });assert.equal(filed.status,'pending');assert.equal(filed.reviewAssignment,'human')
  await assert.rejects(board.scanNow(OWNER), (error) => error.code === 'UNAVAILABLE')
  const view = (await remote.getModels({})).value
  assert.deepEqual([view.ready, view.missing], [false, ['session']])
  board.models.write({ session: { provider: 'acme', model: 'big' } })
  assert.equal(remote.modelsReady(), true)
  assert.ok((await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })).reviewId)
  assert.ok(fx.root)
})

test('getModels 给出当前选择与可选项；setModels 只允许 owner，所选必须在目录里，null 清除', async (t) => {
  const { remote } = await makeRemote(t, { modelSettings: readyModels({ reviewer: null }) })
  const view = (await remote.getModels({})).value
  assert.deepEqual(view.providers.map((p) => p.id), ['acme', 'zeta'])
  assert.deepEqual([view.settings.reviewer, view.settings.session], [null, { provider: 'acme', model: 'big' }])
  assert.equal(view.catalogAvailable, true)
  const guest = await makeRemote(t, { principal: 'guest', modelSettings: readyModels() })
  assert.equal((await guest.remote.setModels({ settings: { reviewer: { provider: 'acme', model: 'small' } } })).error.code, 'FORBIDDEN')
  assert.equal((await remote.setModels({ settings: { reviewer: { provider: 'acme', model: 'nope' } } })).error.code, 'INVALID')
  assert.equal((await remote.setModels({ settings: { reviewer: { provider: 'ghost', model: 'small' } } })).error.code, 'INVALID')
  assert.equal((await remote.setModels({})).error.code, 'INVALID')
  assert.equal((await remote.setModels({ settings: { reviewer: { provider: 'acme', model: 'small', reasoningEffort: 'medium' } } })).error.code, 'INVALID', '该模型不提供的等级')
  assert.equal((await remote.setModels({ settings: { reviewer: { provider: 'zeta', model: 'z1', reasoningEffort: 'low' } } })).error.code, 'INVALID', '没有等级的模型不能带等级')
  const withLevel = (await remote.setModels({ settings: { reviewer: { provider: 'acme', model: 'big', reasoningEffort: 'high' } } })).value
  assert.deepEqual(withLevel.settings.reviewer, { provider: 'acme', model: 'big', reasoningEffort: 'high' })
  assert.deepEqual(withLevel.providers[0].models[1].reasoning.efforts.map((e) => e.id), ['low', 'medium', 'high'], 'getModels 的选项带每个模型的等级')
  const legacySave = (await remote.setModels({ settings: { reviewer: { provider: 'acme', model: 'big' } } })).value
  assert.deepEqual(legacySave.settings.reviewer, { provider: 'acme', model: 'big' }, '不带等级的保存仍有效')
  const saved = (await remote.setModels({ settings: { reviewer: { provider: 'zeta', model: 'z1' } } })).value
  assert.deepEqual([saved.settings.reviewer, saved.ready], [{ provider: 'zeta', model: 'z1' }, true])
  const cleared = (await remote.setModels({ settings: { reviewer: null } })).value
  assert.deepEqual([cleared.settings.reviewer, cleared.ready], [null, false])
  const noLlm = await makeRemote(t, { modelSettings: readyModels(), llm: null })
  assert.equal((await noLlm.remote.setModels({ settings: { reviewer: { provider: 'acme', model: 'small' } } })).error.code, 'UNAVAILABLE', '没有模型目录就不保存自定义路由')
  const enabled = await noLlm.remote.setModels({ settings: { reviewer: { followGlobal: true } } })
  assert.equal(enabled.value.globalAvailable, false)
  assert.deepEqual(enabled.value.settings.reviewer, { followGlobal: true })
  assert.equal((await noLlm.remote.setModels({ settings: { reviewer: null } })).value.settings.reviewer, null, '无目录时也可退出跟随模式')
})

test('Remote 模型设置：逐项显式跟随，实时解析默认路由；不可用时保留选择但不就绪', async (t) => {
  let globalRoute = { provider: 'acme', model: 'big', reasoningEffort: 'high' }
  const { remote, fx } = await makeRemote(t, { getGlobalModel: () => globalRoute })
  const board = await remote.localService()
  const follow = { followGlobal: true }
  const direct = { provider: 'zeta', model: 'z1' }
  const initial = (await remote.getModels({})).value
  assert.deepEqual(initial.globalRoute, globalRoute)
  assert.deepEqual(initial.missing, ['reviewer', 'describer', 'session'], '不隐式跟随')
  assert.equal((await remote.setModels({ settings: { reviewer: { ...follow, secret: 'not-a-setting' } } })).error.code, 'INVALID')
  const result = await remote.setModels({ settings: { reviewer: follow, describer: direct, session: follow } })
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.settings, { reviewer: follow, describer: direct, session: follow, gate: null })
  assert.equal(result.value.ready, true)
  assert.deepEqual(JSON.parse(await readFile(join(fx.root, '_settings.json'), 'utf8')).reviewer, follow)
  assert.deepEqual(board.models.pick('reviewer'), globalRoute)
  globalRoute = { provider: 'acme', model: 'small', reasoningEffort: 'low' }
  assert.deepEqual(board.models.pick('session'), globalRoute, '不需要重新保存')
  assert.deepEqual(board.models.pick('describer'), direct)
  globalRoute = { provider: 'acme', model: 'small', reasoningEffort: 'medium' }
  const stale = (await remote.getModels({})).value
  assert.deepEqual(stale.globalRoute, globalRoute)
  assert.equal(stale.globalAvailable, false)
  assert.deepEqual([stale.ready, stale.missing], [false, ['reviewer', 'session']])
  globalRoute = null
  assert.equal(board.models.pick('reviewer'), null)
  assert.equal(remote.modelsReady(), false)
  const unset = (await remote.getModels({})).value
  assert.deepEqual([unset.globalRoute, unset.globalAvailable, unset.settings.reviewer], [null, false, follow])
})

test('提交审核前只校验必选的跟随项；自定义项和可选的跟随项不查目录', async (t) => {
  let calls = 0
  const fake = fakeLlm()
  const llm = { ...fake, listProviders: () => { calls++; return fake.listProviders() } }
  let route = { provider: 'acme', model: 'small', reasoningEffort: 'medium' }
  const { remote } = await makeRemote(t, { llm, getGlobalModel: () => route, describerEnabled: false })
  const board = await remote.localService()
  const follow = { followGlobal: true }
  const custom = { provider: 'zeta', model: 'z1' }
  await remote.setModels({ settings: { reviewer: custom, describer: follow, session: custom } })
  calls = 0
  assert.ok((await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })).reviewId)
  assert.equal(calls, 0)
  await remote.setModels({ settings: { reviewer: follow, session: follow } })
  calls = 0
  const pending = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT });assert.equal(pending.status,'pending');assert.equal(pending.reviewAssignment,'human')
  assert.equal(calls, 0, '申请不依赖初审和返工模型目录；自动授权仍由门阀独立校验')
  assert.equal((await board.list(OWNER, {})).reviews.length, 2, '缺模型仍创建人工审核单')
  route = { provider: 'acme', model: 'small', reasoningEffort: 'high' }
  assert.ok((await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })).reviewId)
  assert.equal(calls, 0, '申请不需要重新保存审核设置或调用无关模型目录')
})

test('手动扫描异步接收后保留模型失败，定时扫描不忙重试；修复模型可重新扫描', async (t) => {
  let calls = 0
  const fake = fakeLlm()
  const llm = { ...fake, listProviders: () => { calls++; return fake.listProviders() } }
  let route = { provider: 'acme', model: 'gone' }
  const { fx, remote } = await makeRemote(t, { llm, getGlobalModel: () => route, scanEnabled: true })
  const board = await remote.localService()
  fx.workspaces.splice(0)
  await remote.setModels({ settings: { reviewer: { followGlobal: true }, describer: { followGlobal: true }, session: { followGlobal: true } } })
  calls = 0
  board.scanner.nextScanAt = fx.clock.state.now + 60000
  await board.scanner.tick()
  assert.equal(calls, 0, '未到期的轮询不查目录')
  const manual = await remote.scanNow({})
  assert.equal(manual.ok, true);assert.ok(['started','queued','running'].includes(manual.value.mode))
  await board.scanner.drain()
  assert.equal((await board.scanner.status()).progress.lastError.code, 'NOT_CONFIGURED')
  assert.equal(calls, 1)
  fx.clock.state.now = board.scanner.readinessRetryAt + 1
  await board.scanner.tick()
  assert.equal(calls, 2)
  assert.equal((await board.scanner.status()).scannedAt, null)
  await board.scanner.tick()
  assert.equal(calls, 2, '目录不可用时不在每次轮询重试')
  route = { provider: 'acme', model: 'small' }
  const recovered = await remote.scanNow({})
  assert.equal(recovered.ok, true);assert.ok(['started','queued','running'].includes(recovered.value.mode))
  await board.scanner.drain()
  assert.ok((await board.scanner.status()).scannedAt)
  assert.equal(calls, 3)
})

test('运行时重新读取跟随的模型与等级，失效不调用初审模型、不创建处理对话', async (t) => {
  const follow = { followGlobal: true }
  let route = { provider: 'acme', model: 'big', reasoningEffort: 'high' }
  const calls = []
  const llm = {
    ...fakeLlm(),
    async *stream({ provider, model, reasoningEffort }) {
      calls.push({ provider, model, reasoningEffort })
      yield { type: 'text-delta', text: '{"verdict":"pass","comment":"ok"}' }
    },
  }
  const { remote, host } = await makeRemote(t, { llm, getGlobalModel: () => route })
  const board = await remote.localService()
  const runner = createLlmRunner({ get: () => llm })
  await remote.setModels({ settings: { reviewer: follow, describer: follow, session: follow } })
  const first = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  route = { provider: 'acme', model: 'small', reasoningEffort: 'low' }
  const initial = await board.startInitialReview('ws-alpha', first.reviewId, runner)
  assert.equal(initial.provider, 'acme/small')
  assert.deepEqual(calls, [route])
  const second = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  route = { provider: 'acme', model: 'small', reasoningEffort: 'medium' }
  const invalid = await board.startInitialReview('ws-alpha', second.reviewId, runner)
  assert.equal(invalid.error, 'global-model-unavailable')
  assert.equal(calls.length, 1, '不回退到旧路由或模型默认等级')
  route = null
  const rejected = await board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: second.reviewId, decision: 'rejected', rework: 'new' })
  assert.equal(rejected.review.rounds[0].rework.error, 'global-model-unavailable')
  assert.deepEqual(host.log.created, [])
  const pending = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT });assert.equal(pending.status,'pending');assert.equal(pending.reviewAssignment,'human')
})

test('扫描描述明确跟随但全局等级失效时保留模板，不调用独立初审模型兜底', async (t) => {
  const repo = await makeRepo(t)
  const fx = await makeFixture(t, { workspaces: [{ id: 'ws-alpha', title: 'alpha', path: repo.work, sessionIds: [] }] })
  const fake = fakeLlm()
  let route = { provider: 'acme', model: 'small', reasoningEffort: 'high' }
  let invalidateAfterRead = false
  let streams = 0
  const llm = {
    ...fake,
    listProviders() {
      // 开扫校验已经读到有效路由；向模型分派时应重新读取并拒绝新路由。
      if (invalidateAfterRead) route = { ...route, reasoningEffort: 'medium' }
      return fake.listProviders()
    },
    async *stream() { streams++ },
  }
  const services = { llm, workbenchModelDefaults: { read: () => route } }
  const Cls = defineReviewRemote({ Base: FakeBase, Remote, registry: () => fx.registry, clock: fx.clock.date })
  const remote = new Cls({ typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } }, get: (name) => services[name] }, { root: fx.root, scan: { linear: false, gitChanges: true } })
  const board = await remote.localService()
  const custom = { provider: 'zeta', model: 'z1' }
  await remote.setModels({ settings: { reviewer: custom, describer: { followGlobal: true }, session: custom } })
  let fallbacks = 0
  board.setInitialReviewRunner(async () => { fallbacks++; return '{"verdict":"pass","comment":"ok"}' })
  await repo.commit('b.txt', '2\n', 'one')
  invalidateAfterRead = true
  await board.scanNow(OWNER)
  await board.scanner.drain()
  await board.scanner.describing
  const row = (await board.list(OWNER, {})).reviews.find((review) => review.type === 'push')
  const result = (await board.get(OWNER, { workspaceId: 'ws-alpha', reviewId: row.id })).review.rounds[0]
  assert.equal(result.describer.error, 'global-model-unavailable')
  assert.equal(streams, 0)
  assert.equal(fallbacks, 0)
})

test('初审记录写设置里选的 provider/model；没选就记为不可用，不调用 runner', async (t) => {
  const { remote, fx } = await makeRemote(t, { modelSettings: readyModels() })
  const board = await remote.localService()
  const { reviewId } = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  let called = null
  const record = await board.startInitialReview('ws-alpha', reviewId, async ({ provider }) => { called = provider; return '{"verdict":"pass","comment":"ok"}' })
  assert.deepEqual([called, record.provider, record.status], ['acme/small', 'acme/small', 'done'])
  const second = await makeRemote(t, { modelSettings: readyModels() })
  const board2 = await second.remote.localService()
  const other = await board2.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  board2.models.write({ reviewer: null })
  let ran = false
  const none = await board2.startInitialReview('ws-alpha', other.reviewId, async () => { ran = true; return '' })
  assert.deepEqual([none.status, ran], ['unavailable', false])
  assert.ok(fx.root)
})

test('初审 runner 收到设置里选的完整路由（含等级）；标签仍是 provider/model', async (t) => {
  const { remote } = await makeRemote(t, { modelSettings: readyModels({ reviewer: { provider: 'acme', model: 'big', reasoningEffort: 'high' } }) })
  const board = await remote.localService()
  const { reviewId } = await board.submit(AI, { workspaceId: 'ws-alpha', ...COMMIT })
  let seen = null
  const record = await board.startInitialReview('ws-alpha', reviewId, async (input) => { seen = input; return '{"verdict":"pass","comment":"ok"}' })
  assert.deepEqual(seen.route, { provider: 'acme', model: 'big', reasoningEffort: 'high' })
  assert.deepEqual([seen.provider, record.provider], ['acme/big', 'acme/big'])
})

test('驳回后新开处理对话：用设置里的等级；等级之后不再被模型提供（真实会话适配器）时不开对话，记录 effort-unsupported，并可在改设置后重试', async (t) => {
  const host = makeSessionHost()
  const { remote } = await makeRemote(t, { modelSettings: readyModels({ session: { provider: 'acme', model: 'big', reasoningEffort: 'high' } }), host })
  const board = await remote.localService()
  const created = await board.scanSink().create('ws-alpha', { type: 'commit', key: 'commit:lv', title: 't', summary: 's', evidence: 'e', content: '工作区有 3 项未提交改动', reason: '扫描发现', action: { description: '提交' } })
  await board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: created.reviewId, decision: 'rejected', comment: 'x', rework: 'new' })
  assert.deepEqual(host.log.created[0].model, { provider: 'acme', model: 'big', reasoningEffort: 'high' })
  const real = sessionHostFixture()
  const second = await makeRemote(t, { modelSettings: readyModels({ session: { provider: 'acme', model: 'small', reasoningEffort: 'medium' } }), host: real.host })
  const board2 = await second.remote.localService()
  const other = await board2.scanSink().create('ws-alpha', { type: 'commit', key: 'commit:lv2', title: 't', summary: 's', evidence: 'e', content: '工作区有 3 项未提交改动', reason: '扫描发现', action: { description: '提交' } })
  const out = await board2.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: other.reviewId, decision: 'rejected', comment: 'x', rework: 'new' })
  assert.equal(out.review.rounds[0].rework.error, 'effort-unsupported')
  assert.deepEqual([real.created.length, real.selected.length], [0, 0], '没有开对话、没有换别的模型')
})

test('驳回后新开处理对话：用设置里选的模型；没选就不开、记录原因', async (t) => {
  const host = makeSessionHost()
  const { remote } = await makeRemote(t, { modelSettings: readyModels(), host })
  const board = await remote.localService()
  const scan = board.scanSink()
  const { reviewId } = await scan.create('ws-alpha', { type: 'commit', key: 'commit:abc', title: 't', summary: 's', evidence: 'e', content: '工作区有 3 项未提交改动', reason: '扫描发现', action: { description: '提交' } })
  await board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId, decision: 'rejected', comment: 'x', rework: 'new' })
  assert.deepEqual(host.log.created[0].model, { provider: 'acme', model: 'big' })
  const bare = makeSessionHost()
  const second = await makeRemote(t, { modelSettings: readyModels({ session: null }), host: bare })
  const board2 = await second.remote.localService()
  const created = await board2.scanSink().create('ws-alpha', { type: 'commit', key: 'commit:def', title: 't2', summary: 's', evidence: 'e', content: '工作区有 3 项未提交改动', reason: '扫描发现', action: { description: '提交' } })
  const out = await board2.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: created.reviewId, decision: 'rejected', comment: 'x', rework: 'new' })
  assert.equal(bare.log.created.length, 0)
  assert.equal(out.review.rounds[0].rework.error, 'model-not-set')
})

test('会话适配器 createSession：新对话标题以【审核】开头，已带前缀的不重复添加', async () => {
  const renamed = []
  const controller = { create: async () => ({ sessionId: 's1' }), rename: async (request) => { renamed.push(request.title); return {} }, resolveAgent: async () => ({ agent: { model: { select() {} } } }) }
  const host = createSessionHost({ get: (name) => ({ sessionController: controller, llm: fakeLlm() })[name] })
  await host.createSession({ workspaceId: 'w', title: '返工：提交审核' })
  await host.createSession({ workspaceId: 'w', title: '【审核】已带前缀' })
  assert.deepEqual(renamed, ['【审核】返工：提交审核', '【审核】已带前缀'])
})

test('会话适配器 createSession：先确认模型在宿主目录里；只给这个会话选模型（agent.model.select），不碰全局默认', async () => {
  const selected = []
  const agent = { model: { select: (value) => selected.push(value) } }
  const controller = { create: async () => ({ sessionId: 's1' }), rename: async () => ({}), resolveAgent: async () => ({ agent }), selectModel: async () => { throw new Error('不应调用：它会改全局默认模型') } }
  const services = { sessionController: controller, llm: fakeLlm() }
  const host = createSessionHost({ get: (name) => services[name] })
  const out = await host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'big' } })
  assert.deepEqual([out.sessionId, selected], ['s1', [{ provider: 'acme', model: 'big' }]])
  await assert.rejects(host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'gone' } }), { code: 'model-unavailable' })
  assert.equal(selected.length, 1, '模型不可用时不创建、不选择')
  const failing = createSessionHost({ get: (name) => ({ ...services, sessionController: { ...controller, resolveAgent: async () => ({ agent: { model: { select: () => { throw new Error('boom') } } } }) } })[name] })
  await assert.rejects(failing.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'big' } }), { code: 'model-unavailable' })
  assert.ok(createReviewTools)
})

function sessionHostFixture(llm = fakeLlm()) {
  const selected = []
  const created = []
  const agent = { model: { select: (value) => selected.push(value) } }
  const controller = { create: async () => { created.push(1); return { sessionId: 's1' } }, rename: async () => ({}), resolveAgent: async () => ({ agent }), selectModel: async () => { throw new Error('不应调用：它会改全局默认模型') } }
  const services = { sessionController: controller, llm }
  return { selected, created, host: createSessionHost({ get: (name) => services[name] }) }
}

test('createSession 带等级：对照目录后只对该会话选择 provider/model/等级；旧设置（没有等级）不带等级', async () => {
  const { host, selected } = sessionHostFixture()
  await host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'big', reasoningEffort: 'high' } })
  await host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'big' } })
  await host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'zeta', model: 'z1' } })
  assert.deepEqual(selected, [{ provider: 'acme', model: 'big', reasoningEffort: 'high' }, { provider: 'acme', model: 'big' }, { provider: 'zeta', model: 'z1' }])
})

test('createSession 失败：等级不被该模型提供 → effort-unsupported；模型没了 → model-unavailable；没有目录 → model-unavailable；都不创建对话、不选模型', async () => {
  const { host, selected, created } = sessionHostFixture()
  await assert.rejects(host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'small', reasoningEffort: 'medium' } }), { code: 'effort-unsupported' })
  await assert.rejects(host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'zeta', model: 'z1', reasoningEffort: 'low' } }), { code: 'effort-unsupported' })
  await assert.rejects(host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'gone', reasoningEffort: 'low' } }), { code: 'model-unavailable' })
  await assert.rejects(host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'ghost', model: 'small' } }), { code: 'model-unavailable' })
  await assert.rejects(host.createSession({ workspaceId: 'w', title: 't', model: { reasoningEffort: 'low' } }), { code: 'model-unavailable' })
  const noCatalog = sessionHostFixture(null)
  await assert.rejects(noCatalog.host.createSession({ workspaceId: 'w', title: 't', model: { provider: 'acme', model: 'big' } }), { code: 'model-unavailable' })
  assert.deepEqual([selected.length, created.length, noCatalog.created.length], [0, 0, 0])
})
