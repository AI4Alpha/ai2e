// 模型设置：存储、校验、应用到对话（issue 对话与周报对话），没有默认模型。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLinearAgent } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { createRouteHandler } from '../lib/routes.js'
import { createSessionHost } from '../lib/session-host.js'
import { conversationModel, createModelStore, MODELS_FILE, MODELS_FORMAT, modelsSummary, saveModels } from '../lib/models.js'
import { MemoryStateStore } from '../lib/store.js'
import { RETRY_MS } from '../lib/weekly.js'
import { createMemoryVault } from '../lib/vault.js'
import { HUMAN_KEY, MockHost, MockLinear } from './mock-linear.mjs'
import { authorized, ISSUE_ROUTE, memoryModels, quiet } from './helpers.mjs'

const LLM = {
  listProviders: () => [{ id: 'p1', name: 'P1' }, { id: 'p2' }],
  async listModels(id) {
    if (id === 'p2') return [{ id: 'm2', name: 'Two' }]
    return [
      { id: 'm-think', name: 'Thinker', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } },
      { id: 'm-plain', name: 'Plain' },
    ]
  },
}
const getLlm = () => LLM

test('存储：写入 _models.json（文件 600、目录 700、原子替换），每次读取都读文件，只存提供商、模型、等级', async () => {
  const root = join(await mkdtemp(join(tmpdir(), 'linear-agent-models-')), 'data')
  const store = createModelStore({ root })
  assert.deepEqual(store.read(), { issue: null, weekly: null })
  assert.deepEqual(store.missing(), ['issue'], 'weekly 可选')
  assert.equal(store.ready(), false)
  store.write({ issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high', apiKey: 'must-not-be-stored' } })
  const file = join(root, MODELS_FILE)
  assert.equal((await stat(file)).mode & 0o777, 0o600)
  assert.equal((await stat(root)).mode & 0o777, 0o700)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { format: MODELS_FORMAT, issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }, weekly: null })
  assert.deepEqual((await readdir(root)).filter((name) => name.includes('.tmp')), [], '没有残留临时文件')
  // 另一个实例（另一个进程）立即看到，不缓存
  const other = createModelStore({ root })
  assert.deepEqual(other.pick('issue'), { provider: 'p1', model: 'm-think', reasoningEffort: 'high' })
  other.write({ weekly: { provider: 'p2', model: 'm2' } })
  assert.deepEqual(store.pick('weekly'), { provider: 'p2', model: 'm2' })
  assert.equal(store.ready(), true)
  // 部分更新：没出现的项不动；null 清除
  store.write({ weekly: null })
  assert.deepEqual(store.read(), { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }, weekly: null })
  // 文件损坏或格式不对：按未设置，不退回默认
  await writeFile(file, '{not json')
  assert.deepEqual(store.read(), { issue: null, weekly: null })
  await writeFile(file, JSON.stringify({ format: 'other@1', issue: { provider: 'p1', model: 'm-plain' } }))
  assert.equal(store.pick('issue'), null)
})

test('存储：不合法的设置被拒；旧的没有等级的路线仍有效（模型默认）', () => {
  const store = createModelStore({ memory: {} })
  assert.throws(() => store.write({ issue: { provider: 'p1' } }), (e) => e.code === 'invalid-input')
  assert.throws(() => store.write({ nope: null }), /未知|unknown/)
  assert.throws(() => store.write(null), (e) => e.code === 'invalid-input')
  store.write({ issue: { provider: 'p1', model: 'm-think' } })
  assert.deepEqual(store.pick('issue'), { provider: 'p1', model: 'm-think' }, '没有等级：模型默认')
  assert.deepEqual(store.missing(), [])
})

test('周报用 weekly，没选时用 issue，都没选为 null', () => {
  const store = createModelStore({ memory: {} })
  assert.equal(conversationModel(store, 'weekly').route, null)
  assert.equal(conversationModel(store, 'issue').route, null)
  store.write({ issue: { provider: 'p1', model: 'm-plain' } })
  assert.deepEqual(conversationModel(store, 'weekly').route, { provider: 'p1', model: 'm-plain' })
  store.write({ weekly: { provider: 'p2', model: 'm2' } })
  assert.deepEqual(conversationModel(store, 'weekly').route, { provider: 'p2', model: 'm2' })
  assert.deepEqual(conversationModel(store, 'issue').route, { provider: 'p1', model: 'm-plain' })
  assert.equal(conversationModel(null, 'issue').route, null)
  assert.equal(conversationModel(null, 'weekly').route, null)
})

test('保存校验：路线必须在当前模型目录里，等级必须是该模型自己的；不合法时什么都不写', async () => {
  const store = createModelStore({ memory: { issue: { provider: 'p2', model: 'm2' } } })
  const before = store.read()
  const rejected = [
    [{ issue: { provider: 'p1', model: 'gone' } }, /p1\/gone/],
    [{ issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'max' } }, /没有思考等级 max/],
    [{ issue: { provider: 'p1', model: 'm-plain', reasoningEffort: 'low' } }, /没有思考等级 low/],
    [{ issue: { provider: 'nope', model: 'x' } }, /nope\/x/],
    [{ issue: { provider: 'p1' } }, /无效/],
    [{ issue: { followGlobal: false } }, /无效/],
    [{ issue: { followGlobal: true, extra: true } }, /无效/],
    [{ issue: { followGlobal: true }, weekly: { provider: 'p1', model: 'gone' } }, /gone/],
    [{ other: null }, /未知/],
    [{ issue: { provider: 'p1', model: 'm-plain' }, weekly: { provider: 'p1', model: 'gone' } }, /gone/],
  ]
  for (const [patch, message] of rejected) await assert.rejects(saveModels(store, patch, getLlm), (e) => e.code === 'invalid-input' && message.test(e.message), JSON.stringify(patch))
  await assert.rejects(saveModels(store, [], getLlm), (e) => e.code === 'invalid-input')
  assert.deepEqual(store.read(), before, '被拒绝的保存不改变设置')
  await assert.rejects(saveModels(store, { issue: { provider: 'p1', model: 'm-plain' } }, () => undefined), /没有可用的模型目录/)
  // 合法：带等级、没有等级（旧形式）、清除
  assert.deepEqual((await saveModels(store, { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' } }, getLlm)).issue, { provider: 'p1', model: 'm-think', reasoningEffort: 'high' })
  assert.deepEqual((await saveModels(store, { issue: { provider: 'p1', model: 'm-think' } }, getLlm)).issue, { provider: 'p1', model: 'm-think' })
  assert.equal((await saveModels(store, { weekly: null }, getLlm)).weekly, null)
})

test('页面接口：state 带模型摘要；getModels 给完整目录与各模型的等级；setModels 校验后保存', async () => {
  const m = await authorized({ models: createModelStore({ memory: {} }) })
  const handle = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}), models: m.models, getLlm })
  const state = await handle({ op: 'state' })
  assert.deepEqual(state.models, { issue: null, weekly: null, globalRoute: null, missing: ['issue'], catalog: { ok: true } })
  const view = await handle({ op: 'getModels' })
  assert.equal(view.ok, true)
  const think = view.models.catalog.providers[0].models[0]
  assert.deepEqual(think.reasoning, { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' })
  assert.equal(view.models.catalog.providers[0].models[1].reasoning, null)
  const bad = await handle({ op: 'setModels', models: { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'max' } } })
  assert.equal(bad.ok, false)
  assert.equal(bad.error.code, 'invalid-input')
  assert.deepEqual(m.models.missing(), ['issue'])
  const saved = await handle({ op: 'setModels', models: { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' } } })
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.models, { issue: { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }, weekly: null, globalRoute: null, missing: [], catalog: { ok: true } })
  assert.doesNotMatch(JSON.stringify(saved), /tok-|secret-/)
  const noLlm = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}), models: m.models })
  assert.deepEqual((await noLlm({ op: 'state' })).models.catalog, { ok: false })
  assert.equal((await noLlm({ op: 'getModels' })).models.catalog.ok, false)
  const without = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}) })
  assert.equal((await without({ op: 'state' })).models, null)
  assert.equal((await without({ op: 'setModels', models: {} })).error.code, 'unavailable')
  assert.equal(modelsSummary(m.models, getLlm).missing.length, 0)
})

test('Workbench Host: raw marker persists, globalRoute is nullable and refreshes without rewriting slots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'linear-agent-global-'))
  let global
  const service = { read() {
    if (global instanceof Error) throw global
    return global
  } }
  const agent = createLinearAgent({ logger: quiet, get: (key) => key === 'workbenchModelDefaults' ? service : undefined }, resolveConfig({ root }), {
    api: new MockLinear(), vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), prReader: null, delivery: null,
  })
  const marker = { followGlobal: true }
  const saved = await agent.handle({ op: 'setModels', models: { issue: marker, weekly: marker } })
  assert.deepEqual(saved.models, { issue: marker, weekly: marker, missing: ['issue'], globalRoute: null, catalog: { ok: false } })
  const stored = await readFile(join(root, MODELS_FILE), 'utf8')
  assert.deepEqual(JSON.parse(stored), { format: MODELS_FORMAT, issue: marker, weekly: marker })
  global = { provider: 'p1', model: 'm-think', reasoningEffort: 'high', apiKey: 'not-a-route-field' }
  const route = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }
  assert.deepEqual((await agent.handle({ op: 'state' })).models.globalRoute, route)
  assert.deepEqual((await agent.handle({ op: 'getModels' })).models.globalRoute, route)
  assert.deepEqual(agent.models.pick('issue'), route)
  assert.deepEqual(agent.models.missing(), [])
  global = new Error('private diagnostic')
  const { models } = await agent.handle({ op: 'state' })
  assert.equal(models.globalRoute, null)
  assert.deepEqual(models.missing, ['issue'])
  assert.deepEqual(conversationModel(agent.models, 'weekly'), { followGlobal: true, route: null })
  assert.equal(await readFile(join(root, MODELS_FILE), 'utf8'), stored)
})

test('issue 对话：用设置里的路线建对话；没选时不开始（不认领、不留言、不建记录），已有对话继续运行', async () => {
  const m = await authorized({ models: createModelStore({ memory: {} }) })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  const none = await m.coordinator.runRound()
  assert.equal(none.started, 0)
  assert.equal(m.host.sessions.size, 0)
  assert.equal(m.linear.appComments('i1').length, 0, '没有认领留言')
  assert.equal(m.linear.issueView('i1').stateId, m.linear.issueView('i1').stateId)
  assert.equal(Object.keys((await m.store.load()).issues).length, 0, '没有记录')
  m.models.write({ issue: ISSUE_ROUTE })
  const started = await m.coordinator.runRound()
  assert.equal(started.started, 1)
  assert.deepEqual(m.host.sessions.get('sess-1').route, ISSUE_ROUTE, '建对话时带上选的提供商、模型、等级')
  // 之后清除设置：已有对话照常收到更新，新 issue 不开始
  m.models.write({ issue: null })
  m.linear.addComment('i1', { body: '补充一点' })
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2' })
  const next = await m.coordinator.runRound()
  assert.equal(next.started, 0)
  assert.equal(m.host.sessions.size, 1)
  assert.equal(m.host.sessions.get('sess-1').messages.length, 2, '已有对话继续送达更新')
})

test('issue 对话：路线已不可用时不开对话、不认领，错误记在 issue 上并指向设置；改好后下一轮开始', async () => {
  const m = await authorized()
  m.host.routeError = Object.assign(new Error('所选模型当前不可用：p1/m-think，请在插件设置的「模型」里重新选择'), { name: 'HostDeliveryError', code: 'model-unavailable' })
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  const failed = await m.coordinator.runRound()
  assert.equal(failed.started, 0)
  assert.equal(failed.errors, 1)
  assert.equal(m.host.sessions.size, 0)
  assert.equal(m.linear.appComments('i1').length, 0, '检查在认领之前，没有留言')
  const row = (await m.coordinator.snapshot()).issues.find((i) => i.issueId === 'i1')
  assert.equal(row.error.code, 'model-unavailable')
  assert.match(row.error.message, /插件设置/)
  m.host.routeError = null
  const recovered = await m.coordinator.runRound()
  assert.equal(recovered.started, 1)
  assert.equal((await m.coordinator.snapshot()).issues[0].error, null)
})

test('explicit global issue: do not claim with an unavailable model; resolve again for each new conversation', async () => {
  let route = null
  const models = createModelStore({ memory: { issue: { followGlobal: true } }, getGlobalModel: () => route })
  const m = await authorized({ models })
  const host = createSessionHost({ get: (name) => name === 'llm' ? LLM : undefined })
  m.host.requireRoute = host.requireRoute
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  assert.equal((await m.coordinator.runRound()).started, 0)
  route = { provider: 'p1', model: 'm-think', reasoningEffort: 'unsupported' }
  assert.equal((await m.coordinator.runRound()).started, 0)
  assert.equal(m.linear.appComments('i1').length, 0)
  assert.equal(m.host.sessions.size, 0)
  assert.match((await m.coordinator.snapshot()).issues[0].error.message, /全局默认模型当前不可用.*Workbench/)
  route = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }
  assert.equal((await m.coordinator.runRound()).started, 1)
  assert.deepEqual(m.host.sessions.get('sess-1').route, route)
  route = { provider: 'p2', model: 'm2' }
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2' })
  assert.equal((await m.coordinator.runRound()).started, 1)
  assert.deepEqual(m.host.sessions.get('sess-2').route, route)
  assert.equal(m.host.sessions.get('sess-1').route.model, 'm-think')
})

test('项目周报：用 weekly 路线，没选时用 issue 路线；都没选不生成也不占用周期；立即生成返回指向设置的错误', async () => {
  const at = (d, h = 0) => Date.UTC(2026, 10, d, h)
  const iso = (ms) => new Date(ms).toISOString()
  const git = { async read() { return { ok: true, truncated: false, commits: [{ sha: 'a'.repeat(40), author: 'q', date: iso(at(19, 9)), subject: 'feat: 周报' }] } } }
  const clock = { now: at(16, 9) }
  const linear = new MockLinear()
  const models = createModelStore({ memory: {} })
  const host = new MockHost()
  const agent = createLinearAgent({ logger: quiet }, resolveConfig({ projects: { workbench: '/tmp/workbench' } }), {
    api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host, models, prReader: null, delivery: null, prList: null, gitLog: git, clock: () => clock.now,
  })
  await agent.auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  await agent.owner.configure(HUMAN_KEY)
  assert.equal((await agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 5, time: '18:00' } })).ok, true)
  clock.now = at(20, 18) + 60_000
  const skipped = await agent.weekly.runDue()
  assert.equal(skipped.ran, 0)
  assert.equal(skipped.skipped, 'models')
  assert.equal(host.sessions.size, 0)
  assert.equal((linear.projectUpdateStore ?? []).length, 0, '没有退回模板发布')
  assert.deepEqual((await agent.store.load()).weekly?.projects ?? {}, {}, '没有占用本周期')
  const manual = await agent.handle({ op: 'weeklyRun', project: 'p-workbench' })
  assert.equal(manual.ok, false)
  assert.equal(manual.error.code, 'models-missing')
  assert.match(manual.error.message, /插件设置/)
  // 只选了 issue：周报用它
  models.write({ issue: ISSUE_ROUTE })
  assert.equal((await agent.weekly.runDue()).ran, 1)
  assert.deepEqual(host.sessions.get('sess-1').route, ISSUE_ROUTE)
})

test('explicit global weekly never falls back to the issue route or template if the default is unset or unavailable', async () => {
  const at = (d, h = 0) => Date.UTC(2026, 10, d, h)
  let now = at(16, 9)
  let global = null
  const models = createModelStore({ memory: { issue: ISSUE_ROUTE, weekly: { followGlobal: true } }, getGlobalModel: () => global })
  const linear = new MockLinear()
  const created = []
  const selected = []
  const host = createSessionHost({ get: (key) => ({
    llm: LLM,
    sessionController: {
      create(args) { created.push(args); return { sessionId: 'weekly' } },
      resolveAgent: () => ({ agent: { model: { select: (value) => selected.push(value) }, followup() {} } }),
      rename() {},
    },
  })[key] })
  const git = { async read() { return { ok: true, commits: [{ sha: 'c'.repeat(40), author: 'q', date: new Date(at(19)).toISOString(), subject: 'Weekly change' }] } } }
  const agent = createLinearAgent({ logger: quiet }, resolveConfig({ projects: { workbench: '/tmp/workbench' } }), {
    api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host, models, prReader: null, delivery: null, prList: null, gitLog: git, clock: () => now,
  })
  await agent.auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  await agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 5, time: '18:00' } })
  now = at(20, 18) + 60_000
  assert.equal((await agent.weekly.runDue()).ran, 0)
  const manual = await agent.handle({ op: 'weeklyRun', project: 'p-workbench' })
  assert.equal(manual.error.code, 'global-model-unavailable')
  assert.match(manual.error.message, /Workbench.*单独选择/)
  assert.deepEqual((await agent.store.load()).weekly?.projects ?? {}, {})
  global = { provider: 'p2', model: 'removed' }
  assert.equal((await agent.weekly.runDue()).results.workbench, 'failed')
  assert.match((await agent.store.load()).weekly.projects['p-workbench'].reason, /全局默认模型当前不可用/)
  assert.deepEqual(created, [])
  assert.equal((linear.projectUpdateStore ?? []).length, 0)
  global = { provider: 'p2', model: 'm2' }
  now += RETRY_MS + 1000
  assert.equal((await agent.weekly.runDue()).results.workbench, 'drafting')
  assert.deepEqual(selected, [global])
  models.write({ weekly: null })
  assert.deepEqual(conversationModel(models, 'weekly'), { followGlobal: false, route: ISSUE_ROUTE })
  models.write({ issue: { followGlobal: true } })
  assert.deepEqual(conversationModel(models, 'weekly'), { followGlobal: true, route: global })
})

test('项目周报：weekly 路线优先于 issue 路线；路线已不可用时周报失败并指向设置', async () => {
  const at = (d, h = 0) => Date.UTC(2026, 10, d, h)
  const iso = (ms) => new Date(ms).toISOString()
  const git = { async read() { return { ok: true, truncated: false, commits: [{ sha: 'b'.repeat(40), author: 'q', date: iso(at(19, 9)), subject: 'feat: 周报' }] } } }
  const clock = { now: at(16, 9) }
  const weeklyRoute = { provider: 'p2', model: 'm2' }
  const linear = new MockLinear()
  const host = new MockHost()
  const agent = createLinearAgent({ logger: quiet }, resolveConfig({ projects: { workbench: '/tmp/workbench' } }), {
    api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(), store: new MemoryStateStore(), host, models: memoryModels({ issue: ISSUE_ROUTE, weekly: weeklyRoute }), prReader: null, delivery: null, prList: null, gitLog: git, clock: () => clock.now,
  })
  await agent.auth.configure({ clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  await agent.owner.configure(HUMAN_KEY)
  await agent.handle({ op: 'setWeekly', settings: { enabled: true, weekday: 5, time: '18:00' } })
  clock.now = at(20, 18) + 60_000
  host.routeError = Object.assign(new Error('所选模型当前不可用：p2/m2，请在插件设置的「模型」里重新选择'), { name: 'HostDeliveryError', code: 'model-unavailable' })
  assert.deepEqual((await agent.weekly.runDue()).results, { workbench: 'failed' })
  const record = (await agent.store.load()).weekly.projects['p-workbench']
  assert.equal(record.status, 'failed')
  assert.match(record.reason, /插件设置/)
  assert.equal(host.sessions.size, 0, '没有改用别的模型开对话')
  assert.equal((linear.projectUpdateStore ?? []).length, 0)
  host.routeError = null
  clock.now += RETRY_MS + 1000
  assert.equal((await agent.weekly.runDue()).ran, 1)
  assert.deepEqual(host.sessions.get('sess-1').route, weeklyRoute)
})
