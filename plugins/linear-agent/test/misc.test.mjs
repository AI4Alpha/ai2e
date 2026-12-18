import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Poller, normalizeInterval } from '../lib/poller.js'
import { FileStateStore, newId, normalizeState } from '../lib/store.js'
import { createRouteHandler } from '../lib/routes.js'
import { resolveConfig } from '../lib/config.js'
import { claimWinner, diffIssue, hashText, pickInProgressState, pickReviewState, resolveProjectCwd, stopReason, workpadBody } from '../lib/sync.js'
import { createLinearTools, TOOL_NAMES } from '../lib/tools.js'
import { createCredentialVault } from '../lib/vault.js'
import { createSessionHost } from '../lib/session-host.js'
import { createLinearAgent } from '../index.js'
import { authorized, memoryModels, ownerRecord, tempDir } from './helpers.mjs'
import { MockHost, MockLinear } from './mock-linear.mjs'
import { MemoryStateStore } from '../lib/store.js'

function fakeTimers() {
  const timers = []
  return {
    timers,
    setTimer(fn, ms) {
      const t = { fn, ms, cancelled: false }
      timers.push(t)
      return () => {
        t.cancelled = true
      }
    },
    live: () => timers.filter((t) => !t.cancelled && !t.fired),
    async fire() {
      const t = timers.find((x) => !x.cancelled && !x.fired)
      t.fired = true
      t.fn()
      await new Promise((r) => setImmediate(r))
    },
  }
}

test('后台轮询：首轮延迟后执行，一轮结束才安排下一轮；停止后不再执行', async () => {
  const clock = fakeTimers()
  let runs = 0
  const poller = new Poller({ run: async () => { runs += 1 }, intervalMs: 300_000, firstDelayMs: 5000, setTimer: clock.setTimer })
  const stop = poller.start()
  assert.equal(clock.live()[0].ms, 5000)
  await clock.fire()
  assert.equal(runs, 1)
  assert.equal(clock.live().length, 1)
  assert.equal(clock.live()[0].ms, 300_000)
  await clock.fire()
  assert.equal(runs, 2)
  stop()
  assert.equal(clock.live().length, 0)
  await poller.tick()
  assert.equal(runs, 2)
})

test('后台轮询：运行中再次触发共用同一轮，失败不影响下一轮', async () => {
  const clock = fakeTimers()
  let release
  let runs = 0
  const poller = new Poller({ run: () => { runs += 1; return new Promise((r) => { release = r }) }, intervalMs: 1000, setTimer: clock.setTimer, logger: { warn() {} } })
  poller.start()
  const a = poller.runNow()
  const b = poller.runNow()
  assert.equal(runs, 1)
  release()
  await Promise.all([a, b])
  const failing = new Poller({ run: async () => { throw new Error('boom') }, intervalMs: 1000, setTimer: clock.setTimer, logger: { warn() {} } })
  failing.start()
  await failing.runNow()
  assert.ok(failing.nextAt !== null, '失败后仍安排下一轮')
  assert.equal(normalizeInterval(5), 30)
  assert.equal(normalizeInterval('x'), 30)
})

test('状态文件：原子写、重启读回、机器 id 符合 16 位规则', async () => {
  const dir = await tempDir()
  const store = new FileStateStore(join(dir, 'la'))
  const state = await store.load()
  assert.match(state.machineId, /^[0-9a-z]{16}$/)
  await store.update((s) => {
    s.issues.i1 = { issueId: 'i1', identifier: 'A4A-1', sessionId: 'sess-1', phase: 'active' }
  })
  const again = await new FileStateStore(join(dir, 'la')).load()
  assert.equal(again.machineId, state.machineId)
  assert.equal(again.issues.i1.sessionId, 'sess-1')
  assert.deepEqual(again.issues.i1.seenCommentIds, [])
  const raw = await readFile(join(dir, 'la', 'state.json'), 'utf8')
  assert.doesNotMatch(raw, /secret|accessToken/i)
  assert.match(newId(), /^[0-9a-z]{16}$/)
  assert.deepEqual(normalizeState({ issues: { x: { issueId: 'y' } }, projects: { a: 'relative' } }).issues, {})
})

test('状态文件损坏时报错而不是清空映射', async () => {
  const dir = await tempDir()
  await mkdir(join(dir, 'la'), { recursive: true })
  await writeFile(join(dir, 'la', 'state.json'), '{broken')
  await assert.rejects(new FileStateStore(join(dir, 'la')).load(), /状态文件无法读取/)
})

test('配置解析', async () => {
  const c = resolveConfig({ intervalSeconds: 10, scopes: 'read, write', projects: { workbench: '/abs' } }, { DSH_HOME: '/h' })
  assert.equal(c.intervalSeconds, 30, '最少 30 秒')
  assert.equal(resolveConfig({}).intervalSeconds, 30, '默认 30 秒')
  assert.deepEqual(c.workflow.activeStates, ['Todo', 'In Progress', 'Rework'])
  assert.deepEqual(c.workflow.terminalStates, ['Done', 'Canceled', 'Duplicate'])
  assert.deepEqual(c.workflow.transitions, { start: 'In Progress', completedNoPr: 'Done', completedWithPr: 'Auto Review', prReady: 'Merging', prMerged: 'Done', prNeedsChanges: 'Rework', needsHuman: 'Human Review', ownerFeedback: 'Rework' })
  assert.equal(c.autoMerge, true)
  assert.equal(c.mergeMethod, 'squash')
  assert.deepEqual(c.mergeBaseBranches, ['develop'])
  // 旧键兼容：映射到对应事件；workflow.transitions 优先
  const legacy = resolveConfig({ humanReviewStateName: 'Blocked', workflow: { transitions: { completedNoPr: 'Auto Review' } } })
  assert.equal(legacy.workflow.transitions.needsHuman, 'Blocked')
  assert.equal(legacy.workflow.transitions.completedNoPr, 'Auto Review')
  assert.throws(() => resolveConfig({ mergeMethod: 'octopus' }), /mergeMethod/)
  assert.equal(c.maxContinuations, 2)
  assert.deepEqual(c.scopes, ['read', 'write'])
  assert.equal(c.root, '/h/linear-agent')
  assert.equal(c.githubCli, true)
  assert.throws(() => resolveConfig({ projects: { a: '../rel' } }), /绝对路径/)
  assert.throws(() => resolveConfig({ projects: { a: 7 } }), /绝对路径/)
  // 相对主目录的写法（含不带 ~ 的相对路径）统一保存成 ~/…，主目录之外的绝对路径保持不变
  const home = (await import('node:os')).homedir()
  assert.deepEqual(resolveConfig({ projects: { a: 'Project/rel', b: '~/Project/b/', c: home + '/Project/c', d: '/opt/d' } }).projects, { a: '~/Project/rel', b: '~/Project/b', c: '~/Project/c', d: '/opt/d' })
  assert.deepEqual(resolveConfig({}).scopes, ['read', 'write', 'app:assignable'])
})

test('纯函数：项目目录、差异、认领、状态选择、停止原因', () => {
  const issue = { id: 'i', assignee: { id: 'u1' }, project: { id: 'p1', name: 'Workbench' }, title: 'T', description: 'd', state: { name: 'Todo', type: 'unstarted' }, delegate: { id: 'app' } }
  assert.equal(resolveProjectCwd(issue, { workbench: '/w' }).cwd, '/w')
  assert.equal(resolveProjectCwd(issue, { p1: '/p' }).cwd, '/p')
  assert.equal(resolveProjectCwd({ ...issue, project: null }, { workbench: '/w' }).cwd, null)
  const diff = diffIssue({ title: 'T', descriptionHash: hashText('old'), seenCommentIds: ['c1'] }, issue, [
    { id: 'c1', author: { id: 'u1', isMe: false } }, { id: 'c2', author: { isMe: true } }, { id: 'c3', author: { id: 'u1', isMe: false }, createdAt: 'b' },
    { id: 'c4', author: { id: 'other', isMe: false }, createdAt: 'c' }, { id: 'c5', author: { id: 'u1', isMe: false }, createdAt: 'd', resolvedAt: 'e' },
    { id: 'c6', author: { id: 'u1', isMe: false }, createdAt: 'f', parentId: 'c5' },
  ])
  assert.equal(diff.descriptionChanged, true)
  assert.deepEqual(diff.newComments.map((c) => c.id), ['c3'], '只要负责人未 resolved 的新评论；他人、自己、已 resolved 串都不要')
  const claims = [
    { id: 'b', body: '`dsh-claim:bbbbbbbbbbbbbbbb`', createdAt: '2', author: { isMe: true } },
    { id: 'a', body: '`dsh-claim:aaaaaaaaaaaaaaaa`', createdAt: '1', author: { isMe: true } },
    { id: 'h', body: '`dsh-claim:hhhhhhhhhhhhhhhh`', createdAt: '0', author: { isMe: false } },
  ]
  assert.equal(claimWinner(claims).machineId, 'aaaaaaaaaaaaaaaa', '只认本应用写的，最早的胜出')
  const states = [{ id: '1', name: 'Doing', type: 'started', position: 2 }, { id: '2', name: 'Done', type: 'completed', position: 3 }]
  assert.equal(pickInProgressState(states).id, '1')
  assert.equal(pickReviewState(states, 'Done'), null, '评审状态不能是 completed')
  assert.equal(stopReason(null, 'app'), 'gone')
  assert.equal(stopReason(issue, 'app'), null)
  assert.equal(stopReason({ ...issue, delegate: null }, 'app'), 'undelegated')
  assert.equal(workpadBody('## W', 'x'), '## W\n\nx')
})

test('页面接口：状态不含 Secret / 令牌；设置项目目录校验；未知操作', async () => {
  const m = await authorized()
  const handle = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}), isDirectory: async (p) => p === '/exists' })
  const state = await handle({ op: 'state' })
  const text = JSON.stringify(state)
  assert.equal(state.auth.status, 'authorized')
  assert.doesNotMatch(text, /secret-5678|tok-/)
  assert.equal((await handle({ op: 'setProject', key: 'other', cwd: 'rel' })).ok, false)
  assert.equal((await handle({ op: 'setProject', key: 'other', cwd: '/missing' })).ok, false)
  const set = await handle({ op: 'setProject', key: 'other', cwd: '/exists' })
  assert.ok(set.projects.some((p) => p.key === 'other' && p.cwd === '/exists' && !p.fromConfig))
  assert.equal((await handle({ op: 'refresh' })).error.code, 'disabled')
  assert.equal((await handle({ op: 'nope' })).ok, false)
  const bad = await handle({ op: 'configure', clientId: 'x', clientSecret: 'y' })
  assert.equal(bad.ok, false)
})

test('页面接口：来自插件配置的项目目录也能移除，移除后不再出现且重载后仍保持', async () => {
  const m = await authorized({ config: { projects: { cfg: '/cfg-dir' } } })
  const handle = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}), isDirectory: async () => true })
  const before = await handle({ op: 'state' })
  assert.ok(before.projects.some((p) => p.key === 'cfg' && p.cwd === '/cfg-dir' && p.fromConfig))
  const after = await handle({ op: 'setProject', key: 'cfg', cwd: '' })
  assert.equal(after.projects.some((p) => p.key === 'cfg'), false)
  assert.equal((await m.coordinator.store.load()).projects.cfg, '')
})

test('页面接口：项目目录接受绝对路径 / ~/… / 相对主目录的路径，保存成 ~/…，页面拿到绝对路径和相对写法', async () => {
  const m = await authorized()
  const home = (await import('node:os')).homedir()
  const handle = createRouteHandler({ auth: m.auth, coordinator: m.coordinator, poller: null, config: resolveConfig({}), isDirectory: async (p) => p.startsWith(home + '/Project/') || p === '/opt/outside' })
  for (const input of ['~/Project/repo', 'Project/repo', home + '/Project/repo/', '~/Project//repo']) {
    const set = await handle({ op: 'setProject', key: 'repo', cwd: input })
    const row = set.projects.find((p) => p.key === 'repo')
    assert.equal(row.cwd, home + '/Project/repo', input + '：页面按绝对路径匹配已打开的工作区')
    assert.equal(row.cwdLabel, '~/Project/repo', input + '：显示的是相对写法')
    assert.equal((await m.store.load()).projects.repo, '~/Project/repo', input + '：保存的是相对写法')
  }
  const outside = await handle({ op: 'setProject', key: 'out', cwd: '/opt/outside' })
  assert.equal(outside.projects.find((p) => p.key === 'out').cwdLabel, '/opt/outside', '主目录之外的路径保持绝对')
  assert.equal((await handle({ op: 'setProject', key: 'x', cwd: '~/../etc' })).ok, false, '上级目录写法被拒绝')
  assert.equal((await handle({ op: 'setProject', key: 'x', cwd: '~/Elsewhere/none' })).ok, false, '目录不存在被拒绝')
})

test('工具：注册名、按对话找 issue、参数校验', async () => {
  const m = await authorized()
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  const defs = createLinearTools(() => m.coordinator)
  assert.deepEqual(defs.map((d) => d.name), TOOL_NAMES)
  const byName = Object.fromEntries(defs.map((d) => [d.name, d]))
  const ctx = await byName.linear_issue_context.execute({}, { agent: { id: 'sess-1' } })
  assert.equal(ctx.identifier, 'A4A-1')
  await assert.rejects(byName.linear_issue_workpad.execute({ content: ' ' }, { agent: { id: 'sess-1' } }), /不能为空/)
  await assert.rejects(byName.linear_issue_workpad.execute({ content: 'x' }, {}), /只能在对话里调用/)
  const wp = await byName.linear_issue_workpad.execute({ content: '进度' }, { agent: { id: 'sess-1' } })
  assert.ok(wp.commentId)
})

test('凭据适配：grant 记录读写删除，不碰其他记录', async () => {
  const records = new Map()
  const credentials = {
    async readRecord(key) { return records.get(key) },
    async modifyRecord(key, mutate) { const next = await mutate(records.get(key)); if (next !== undefined) records.set(key, next); return records.get(key) },
    async deleteRecord(key) { records.delete(key) },
  }
  const vault = createCredentialVault(() => credentials)
  assert.equal(await vault.read(), undefined)
  await vault.modify(async () => ({ clientId: 'a', clientSecret: 'b' }))
  assert.deepEqual(records.get('linear-agent/app'), { kind: 'grant', payload: { clientId: 'a', clientSecret: 'b' } })
  assert.equal((await vault.read()).clientId, 'a')
  await vault.remove()
  assert.equal(records.size, 0)
  await assert.rejects(createCredentialVault(() => undefined).read(), /凭据服务/)
})

const LLM = {
  listProviders: () => [{ id: 'p1', name: 'P1' }],
  async listModels() {
    return [{ id: 'm-think', name: 'Thinker', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }, { id: 'm-plain' }]
  },
}

function hostFixture({ llm = LLM, selectFails = false } = {}) {
  const log = []
  const agent = {
    status: 'running', session: { id: 'S' },
    model: { select: (selection) => { if (selectFails) throw new Error('select failed'); log.push(['select', selection]) } },
    followup: (m) => log.push(['followup', m.content[0].text, m.source.kind]),
    inject: (m) => log.push(['inject', m.content[0].text]),
  }
  const ctx = {
    get(name) {
      return {
        sessionController: {
          async create(req) { log.push(['create', req]); return { sessionId: 'S' } },
          async rename(req) { log.push(['rename', req.title]) },
          async resolveAgent(id) { return id === 'S' ? { agent } : { error: { code: 'session/not-found' } } },
          cancel(req) { log.push(['cancel', req.sessionId]) },
          selectModel() { log.push(['GLOBAL selectModel']) },
        },
        llm,
        sessions: { async flush() { return true } },
        agents: { withoutInitiator: (fn) => fn() },
        workspaceRegistry: { async resolveByPath(p) { return p === '/w' ? { id: 'ws-1' } : undefined } },
      }[name]
    },
  }
  return { log, host: createSessionHost(ctx, { logger: { warn() {} } }) }
}

const ROUTE = { provider: 'p1', model: 'm-think', reasoningEffort: 'high' }

test('会话适配：建对话、只对该会话选模型（含等级）再改名；投递 followup 并 flush；停止时取消并注入说明', async () => {
  const { host, log } = hostFixture()
  assert.deepEqual(await host.createSession({ cwd: '/w', title: 'A4A-1 · T', route: ROUTE }), { sessionId: 'S' })
  await host.createSession({ cwd: '/x', title: 't', route: { provider: 'p1', model: 'm-plain' } })
  await host.deliver('S', 'hello')
  await host.stop('S', 'bye')
  await assert.rejects(host.deliver('gone', 'x'), (e) => e.code === 'session-gone')
  assert.deepEqual(log, [
    ['create', { workspaceId: 'ws-1' }], ['select', ROUTE], ['rename', '【Linear委托】A4A-1 · T'],
    ['create', { cwd: '/x' }], ['select', { provider: 'p1', model: 'm-plain' }], ['rename', '【Linear委托】t'],
    ['followup', 'hello', 'user'],
    ['cancel', 'S'], ['inject', 'bye'],
  ])
  assert.ok(!log.some((entry) => entry[0] === 'GLOBAL selectModel'), '不改全局默认模型')
})

test('会话适配：没选、模型已移除、等级不支持、没有模型目录时都不建对话，说明指向插件设置', async () => {
  const cases = [
    [{ route: undefined }, 'model-unset', /插件设置/],
    [{ route: { provider: 'p1', model: 'gone' } }, 'model-unavailable', /p1\/gone.*插件设置/],
    [{ route: { provider: 'p1', model: 'm-think', reasoningEffort: 'max' } }, 'model-unavailable', /没有思考等级 max.*插件设置/],
    [{ route: { provider: 'p1', model: 'm-plain', reasoningEffort: 'low' } }, 'model-unavailable', /没有思考等级 low/],
    [{ route: ROUTE, llm: null }, 'model-unavailable', /没有可用的模型目录/],
  ]
  for (const [{ route, llm }, code, message] of cases) {
    const { host, log } = hostFixture({ llm })
    await assert.rejects(host.createSession({ cwd: '/w', title: 't', route }), (e) => e.code === code && message.test(e.message), JSON.stringify(route))
    assert.deepEqual(log, [], '没有创建对话、也没有选模型')
  }
  // 建好后选模型失败：同样报错（不退回默认模型），说明指向插件设置
  const { host } = hostFixture({ selectFails: true })
  await assert.rejects(host.createSession({ cwd: '/w', title: 't', route: ROUTE }), (e) => e.code === 'model-unavailable' && /插件设置/.test(e.message))
  // 缺少会话服务仍按原样报 unavailable（周报据此退回模板）
  const noController = createSessionHost({ get: () => undefined }, { logger: { warn() {} } })
  await assert.rejects(noController.createSession({ cwd: '/w', title: 't', route: ROUTE }), (e) => e.code === 'unavailable')
})

test('组装：Host 入口用注入的端口跑通一轮', async () => {
  const linear = new MockLinear()
  const host = new MockHost()
  const { createMemoryVault } = await import('../lib/vault.js')
  const agent = createLinearAgent({ logger: { warn() {} } }, resolveConfig({ projects: { workbench: '/tmp/w' } }), { api: linear, vault: createMemoryVault(), ownerVault: createMemoryVault(ownerRecord()), store: new MemoryStateStore(), host, models: memoryModels() })
  const configured = await agent.handle({ op: 'configure', clientId: linear.app.clientId, clientSecret: linear.app.clientSecret })
  assert.equal(configured.auth.status, 'authorized')
  agent.poller.stop()
  linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  agent.poller.stopped = false
  const state = await agent.handle({ op: 'refresh' })
  agent.poller.stop()
  assert.equal(host.sessions.size, 1)
  assert.equal(state.issues[0].identifier, 'A4A-1')
  assert.ok(state.poll.lastSuccessAt)
})

test('会话标题：以【Linear委托】开头，已带前缀的不重复添加', async () => {
  const { host, log } = hostFixture()
  await host.createSession({ cwd: '/w', title: '【Linear委托】已带前缀', route: ROUTE })
  await host.createSession({ cwd: '/w', title: '  周报 ', route: ROUTE })
  assert.deepEqual(log.filter((entry) => entry[0] === 'rename'), [['rename', '【Linear委托】已带前缀'], ['rename', '【Linear委托】周报']])
})
