// 面板客户端（Linear A4A-2195）：状态点的判定、会话作用域 API，以及真实 React 组件 + 真实 Host（Remote 接临时目录）。
// 需要仓库开发依赖 react / react-dom / jsdom（没有时跳过 DOM 用例）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { COMMIT, OWNER, fakeLlm, makeFixture, readyModels } from './helpers.js'

const require = createRequire(import.meta.url)
const { createApi } = require('../client/src/api.js')
const { createScopedApi } = require('../client/src/scoped-api.js')
const { reviewTone, pollReviews, submittedTime } = require('../client/src/review-tone.js')
const { zh, en } = require('../client/src/i18n.js')

class FakeBase { constructor(ctx) { this.ctx = ctx } }
const body = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

async function makeRemote(t, getGlobalModel, config = {}) {
  let board, beforeCleanup
  const fx = await makeFixture({ after: cleanup => t.after(async () => {
    await beforeCleanup?.()
    board?.scanner.stop()
    await board?.scanner.drain()
    await board?.drainModelWork?.()
    board?.permissions.dispose()
    await cleanup()
  }) })
  const Cls = defineReviewRemote({ Base: FakeBase, Remote: () => () => {}, ...(getGlobalModel ? {} : { modelSettings: readyModels() }), registry: () => fx.registry, clock: fx.clock.date, sessionHost: () => ({ deliver: async () => ({}), createSession: async () => ({ sessionId: 's-new' }) }) })
  const services = { llm: fakeLlm(), workbenchModelDefaults: getGlobalModel ? { read: getGlobalModel } : undefined }
  const remote = new Cls({ typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } }, get: (name) => services[name] }, { root: fx.root, ...config })
  board = await remote.localService()
  return { fx, remote, board, beforeCleanup: (close) => { beforeCleanup = close } }
}
const AI = (sessionId) => ({ kind: 'ai', sessionId })

// 本项目没有实验面板插件时跳过。
test('the shared tab-dot code is the experiment panel copy', { skip: !existsSync(new URL('../../experiment-board/lib/tab-dot.js', import.meta.url)) && '没有实验面板插件' }, () => {
  const esm = body('../../experiment-board/lib/tab-dot.js').replace(/^export (async function|function|const|let|class) /gm, '$1 ')
  const cjs = body('../client/src/tab-dot.js').replace(/\nmodule\.exports = [^\n]*\n$/, '\n')
  const strip = (text) => text.split('\n').filter((line) => !line.startsWith('//')).join('\n').trim()
  assert.equal(strip(cjs), strip(esm))
})

test('reviewTone：只有比上次查看更新的待审才显示蓝点；看过即消失', () => {
  const seen = Date.parse('2026-11-20T06:00:00Z')
  const r = (status, at) => ({ status, submittedAt: at })
  assert.equal(reviewTone([], seen), '')
  assert.equal(reviewTone([r('pending', '2026-11-20T05:00:00Z')], seen), '')
  assert.equal(reviewTone([r('pending', '2026-11-20T07:00:00Z')], seen), 'blue')
  assert.equal(reviewTone([r('approved', '2026-11-20T07:00:00Z'), r('rejected', '2026-11-20T07:00:00Z'), r('execution_failed', '2026-11-20T07:00:00Z')], seen), '')
  assert.equal(reviewTone([null, {}, { status: 'pending', submittedAt: 'x' }], 0), '')
  assert.equal(submittedTime({ submittedAt: 'nonsense' }), 0)
  assert.equal(reviewTone(undefined, 0), '')
})

test('pollReviews 接真实 Remote：新待审 → 蓝；已看过 → 无；别的工作区不串；无工作区的会话 → null', async (t) => {
  const { fx, remote, board } = await makeRemote(t)
  const api = createApi(remote)
  const poll = (sessionId) => pollReviews(createScopedApi(api, sessionId))
  const empty = await poll('s-alpha')
  assert.equal(empty.workspaceId, 'ws-alpha')
  assert.equal(await empty.tone(0), '')
  const stamp = fx.clock.state.now
  await board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high' })
  const after = await poll('s-alpha')
  assert.equal(await after.tone(stamp), 'blue')
  assert.equal(await after.tone(fx.clock.state.now + 60000), '', 'seen')
  const beta = await poll('s-beta')
  assert.equal(beta.workspaceId, 'ws-beta')
  assert.equal(await beta.tone(0), '', 'the other workspace sees nothing of it')
  assert.equal(await poll('s-nowhere'), null)
  // 被通过后不再是待审
  const list = (await remote.listReviews({})).value.reviews
  await remote.decide({ workspaceId: 'ws-alpha', reviewId: list[0].id, decision: 'approved' })
  assert.equal(await (await poll('s-alpha')).tone(0), '')
})

test('作用域 API：关闭后在途与迟到的结果变成 STALE；无参数方法不提供', async (t) => {
  const { remote } = await makeRemote(t)
  const scoped = createScopedApi(createApi(remote), 's-alpha')
  assert.equal((await scoped.listReviews({})).ok, true)
  assert.equal((await scoped.getPendingCounts()).error.code, 'UNAVAILABLE')
  const inflight = scoped.listReviews({})
  scoped.close()
  assert.equal((await inflight).error.code, 'STALE')
  assert.equal((await scoped.listReviews({})).error.code, 'STALE')
  assert.throws(() => createScopedApi(createApi(remote), ''), TypeError)
})

test('文案：中英文键一致', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
})

// ---- DOM ------------------------------------------------------------------------------------------------------------
let JSDOM, React
try {
  ({ JSDOM } = require('jsdom'))
  React = require('react')
  require.resolve('react-dom/client')
} catch {
  JSDOM = null
}
const options = { skip: !JSDOM && 'development React / jsdom not installed' }

const mountedByTest = new WeakMap()
async function mountPage(t, { scopeSession = null, openSettings, getGlobalModel, settings = false, beforeMount, scan } = {}) {
  await mountedByTest.get(t)?.()
  const ctx = await makeRemote(t, getGlobalModel, scan ? { scan } : {})
  await beforeMount?.(ctx)
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const { createRoot } = require('react-dom/client')
  const { ReviewPage, createStore, INITIAL_ROUTE } = require('../client/src/app.js')
  const { WorkspaceTab } = require('../client/src/workspace-tab.js')
  const api = createApi(ctx.remote), pending = new Set()
  for (const name of Object.keys(api)) {
    const call = api[name]
    api[name] = (...args) => { const work = call(...args); pending.add(work); return work.finally(() => pending.delete(work)) }
  }
  const root = createRoot(dom.window.document.getElementById('root'))
  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    await React.act(async () => root.unmount())
    await Promise.allSettled([...pending])
    dom.window.close()
  }
  mountedByTest.set(t, close)
  ctx.beforeCleanup(close)
  const tBound = (key) => zh[key] ?? key
  const settle = async () => { for (let i = 0; i < 250; i += 1) { await React.act(async () => { await new Promise((r) => setTimeout(r, 10)) }); if (i >= 65 && pending.size === 0 && !dom.window.document.querySelector('.rvw-skeleton, button[aria-label="刷新"]:disabled')) break } }
  const { ModelSettingsForm } = require('../client/src/models-view.js')
  const element = settings
    ? React.createElement(ModelSettingsForm, { api, tBound })
    : scopeSession
    ? React.createElement(WorkspaceTab, { sessionId: scopeSession, api, tBound, openSettings })
    : React.createElement(ReviewPage, { api, tBound, routeStore: createStore({ route: INITIAL_ROUTE }), openSettings })
  await React.act(async () => root.render(element))
  await settle()
  const $ = (selector) => dom.window.document.querySelector(selector)
  const $$ = (selector) => [...dom.window.document.querySelectorAll(selector)]
  const click = async (node) => { await React.act(async () => { node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) }); await settle() }
  const waitFor = async (predicate, description) => {
    const deadline = Date.now() + 10000
    while (!predicate() && Date.now() < deadline) await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    assert.ok(predicate(), description + ': ' + dom.window.document.body.textContent)
  }
  const type = async (node, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
    await React.act(async () => { setter.call(node, value); node.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await settle()
  }
  const button = (label) => $$('button').find((b) => b.textContent.trim() === label)
  return { ...ctx, $, $$, click, type, button, settle, waitFor, dom }
}

test('审核模型设置可按项切换跟随，显示全局模型；失效提示可恢复', options, async (t) => {
  let route = { provider: 'acme', model: 'big', reasoningEffort: 'high' }
  const page = await mountPage(t, { getGlobalModel: () => route, settings: true })
  const switches = () => page.$$('button[role=switch]')
  const reviewer = () => page.$('[data-slot=reviewer]')
  assert.deepEqual(switches().map((node) => node.getAttribute('aria-checked')), ['false', 'false', 'false', 'false'])
  await page.click(switches()[0])
  assert.deepEqual(switches().map((node) => node.getAttribute('aria-checked')), ['true', 'false', 'false', 'false'])
  assert.match(reviewer().textContent, /Big/)
  assert.match(reviewer().textContent, /High/)
  assert.deepEqual((await page.remote.getModels({})).value.settings.reviewer, { followGlobal: true })
  route = { provider: 'acme', model: 'small', reasoningEffort: 'medium' }
  await React.act(async () => page.dom.window.dispatchEvent(new page.dom.window.Event('focus')))
  await page.settle()
  assert.match(reviewer().textContent, /全局默认模型未设置或不可用.*关闭跟随并单独选择/)
  await page.click(switches()[0])
  assert.equal(switches()[0].getAttribute('aria-checked'), 'false')
  assert.doesNotMatch(reviewer().textContent, /全局默认模型未设置或不可用/)
  assert.equal((await page.remote.getModels({})).value.settings.reviewer, null)
})

test('列表每 10 秒在后台刷新：新提交自己出现，页面不可见时不刷新，失败时保留已显示的内容', options, async (t) => {
  const realSet = globalThis.setInterval
  const timers = []
  globalThis.setInterval = (fn, ms, ...rest) => { timers.push({ fn, ms }); return realSet(fn, 1e9, ...rest) }
  t.after(() => { globalThis.setInterval = realSet })
  const page = await mountPage(t)
  const tick = async () => { for (const timer of timers.filter((x) => x.ms === 10000)) await React.act(async () => { timer.fn() }); await page.settle() }
  assert.ok(timers.some((x) => x.ms === 10000), '列表注册了 10 秒的刷新')
  assert.equal(page.$$('.rvw-item').length, 0)
  await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high', title: 'late' })
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
  await tick()
  assert.equal(page.$$('.rvw-item').length, 0, '页面不可见：不刷新')
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
  await tick()
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['late'], '页面可见：新提交自己出现，没有点刷新')
  assert.equal(page.$('button[aria-label="刷新"]').disabled, false, '后台刷新不让刷新按钮进入忙碌')
  const original = page.remote.listReviews
  page.remote.listReviews = async () => ({ ok: false, error: { code: 'UNAVAILABLE', message: 'offline' } })
  await tick()
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['late'], '后台刷新失败：保留已显示的内容，不跳到错误页')
  page.remote.listReviews = original
})

test('待审核全部处理完：空状态是图标加一行短字，不列出「最近处理」', options, async (t) => {
  const page = await mountPage(t)
  const done = await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high', title: 'done' })
  await page.board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: done.reviewId, decision: 'approved' })
  await page.click(page.$('[data-tab=all]'))
  await page.click(page.$('[data-tab=pending]'))
  assert.equal(page.$$('.rvw-item').length, 0, '待审核页签下一行都没有')
  assert.equal(page.$('.rvw-recent'), null)
  assert.equal(page.$('.rvw-empty').textContent, '没有待审核的项')
  assert.equal(page.$('.rvw-content').textContent.includes('最近处理'), false)
})

test('列表：默认「待审核」；状态页签带计数；按状态与类型筛选；从未提交过时是图标加一行短字；行里有高风险与初审标记', options, async (t) => {
  const page0 = await mountPage(t)
  assert.equal(page0.$$('.rvw-item').length, 0)
  const empty0 = page0.$('.rvw-empty')
  assert.ok(empty0 && empty0.querySelector('.rvw-empty-icon svg') && empty0.textContent === '没有待审核的项', '待审核为 0：盾牌勾图标加一行短字，没有别的说明')
  assert.equal(page0.$('[data-tab=pending]').getAttribute('aria-selected'), 'true', '默认选中待审核')
  assert.equal(page0.$('.rvw-recent'), null, '没有其他数据时不出现「最近处理」')
  assert.equal(page0.$('.rvw-content').textContent.includes('暂无'), false)
  assert.equal(page0.$('.rvw-content').textContent.includes('提交审核'), false, '不再有说明文字')
  const page = await mountPage(t)
  const a = await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, title: 'A' })
  await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, title: 'B', type: 'push', action: { description: 'force', argv: ['git', 'push', '--force'] } })
  await page.board.submit(AI('s-beta'), { workspaceId: 'ws-beta', ...COMMIT, riskLevel: 'high', title: 'C' })
  await page.board.startInitialReview('ws-alpha', a.reviewId, async () => '{"verdict":"concern","comment":"x"}')
  await page.remote.decide({ workspaceId: 'ws-beta', reviewId: (await page.remote.listReviews({ workspaceId: 'ws-beta' })).value.reviews[0].id, decision: 'rejected', comment: 'no' })
  await page.click(page.$('button[aria-label="刷新"]'))
  assert.equal(page.$$('.rvw-item').length, 2, '默认只列待审核')
  assert.equal(page.$('.rvw-empty'), null)
  assert.deepEqual(page.$$('[role=tab]').map((n) => n.textContent), ['全部3', '待审核2', 'AI 已通过0', '已通过0', '已回答0', '已驳回1', '已执行0', '执行失败0'], '数字槽常驻，0 也显示')
  await page.click(page.$('[data-tab=all]'))
  assert.equal(page.$$('.rvw-item').length, 3)
  await page.click(page.$('[data-tab=rejected]'))
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['C'])
  await page.click(page.$('[data-tab=approved]'))
  assert.equal(page.$('.rvw-empty').textContent, '', '没有匹配的页签保持空白，不写说明')
  await page.click(page.$('[data-tab=pending]'))
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent).sort(), ['A', 'B'])
  const rowB = page.$$('.rvw-item').find((n) => n.textContent.includes('B'))
  assert.ok(rowB.textContent.includes('高风险'))
  const rowA = page.$$('.rvw-item').find((n) => n.textContent.includes('A') && !n.textContent.includes('B'))
  assert.ok(rowA.textContent.includes('初审：有疑虑'))
  assert.ok(page.$$('.rvw-item')[0].textContent.includes('alpha'), '全局入口标出工作区')
})

test('会话标签：只看本工作区，不显示工作区；刷新图标为 Lucide rotate-cw 且保留 aria', options, async (t) => {
  const page = await mountPage(t, { scopeSession: 's-beta' })
  await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, title: 'A' })
  await page.board.submit(AI('s-beta'), { workspaceId: 'ws-beta', ...COMMIT, title: 'B' })
  const refresh = page.$('button[aria-label="刷新"]')
  assert.ok(refresh)
  assert.equal(refresh.disabled, false)
  assert.deepEqual([...refresh.querySelectorAll('path')].map((p) => p.getAttribute('d')), ['M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8', 'M21 3v5h-5'])
  await page.click(refresh)
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['B'])
  assert.equal(page.$('.rvw-item').textContent.includes('beta'), false)
})

test('详情与通过：显示提交内容、动作、初审、记录；通过后列表与详情都更新', options, async (t) => {
  const page = await mountPage(t)
  const sub = await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high', params: undefined })
  await page.board.startInitialReview('ws-alpha', sub.reviewId, async () => '{"verdict":"pass","comment":"测试齐全"}')
  await page.click(page.$('button[aria-label="刷新"]'))
  await page.click(page.$('.rvw-item'))
  const text = () => page.$('.rvw-content').textContent
  for (const expected of ['fix: login', 'Fixes the login redirect.', 'git commit -m fix: login', '初审：可通过', '测试齐全', '待审']) assert.ok(text().includes(expected), expected)
  assert.ok(page.button('通过') && page.button('驳回'))
  await page.click(page.button('通过'))
  await page.waitFor(() => text().includes('已通过'), '人工通过回执投影到详情')
  assert.ok(text().includes('已通过'))
  assert.ok(text().includes('用户 · 通过'))
  assert.equal(page.button('通过'), undefined, '已通过不再显示通过按钮')
  assert.equal(page.button('驳回'), undefined, '已通过不能再驳回')
  await page.board.reportExecution(AI('s-alpha'), { workspaceId: 'ws-alpha', reviewId: sub.reviewId, ok: true, result: 'abc1234' })
  await page.click(page.$('button[aria-label="刷新"]'))
  assert.ok(text().includes('已执行'))
  assert.ok(text().includes('abc1234'))
  assert.equal(page.button('驳回'), undefined, '已执行没有操作')
})

test('驳回：意见可留空也可填写；一步完成；保留轮次历史；错误显示', options, async (t) => {
  const page = await mountPage(t)
  const sub = await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high' })
  await page.click(page.$('button[aria-label="刷新"]'))
  await page.click(page.$('.rvw-item'))
  assert.ok(page.$('textarea'), '通过与驳回共用一个可留空的输入框')
  assert.equal(page.button('确认驳回'), undefined, '不再有二次确认')
  await page.type(page.$('textarea'), '补测试')
  await page.click(page.button('驳回'))
  await page.waitFor(() => page.$('.rvw-content').textContent.includes('已驳回'), '人工驳回回执投影到详情')
  const text = () => page.$('.rvw-content').textContent
  assert.ok(text().includes('已驳回'), text())
  assert.ok(text().includes('补测试'))
  assert.ok(text().includes('用户 · 驳回'))
  // AI 重新提交新一轮：详情里出现第 2 轮，第 1 轮折叠保留
  await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high', reviewId: sub.reviewId, summary: '补了测试' })
  await page.click(page.$('button[aria-label="刷新"]'))
  assert.ok(text().includes('第 2 轮'))
  assert.ok(text().includes('补了测试'))
  assert.equal(page.$$('details.rvw-round').length, 1)
  assert.ok(page.$('details.rvw-round').textContent.includes('补测试'))
  // 状态已被别处改变时显示错误而不是静默失败
  await page.remote.decide({ workspaceId: 'ws-alpha', reviewId: sub.reviewId, decision: 'approved' })
  await page.click(page.button('通过'))
  assert.ok(page.$('[role=alert]').textContent.includes('状态已变化'))
  assert.ok(text().includes('待审'), '界面仍是旧状态，刷新后才变')
  await page.click(page.$('button[aria-label="刷新"]'))
  assert.ok(text().includes('已通过'))
})

// ---- 扫描来源、撤销、通知记录、立即扫描 -------------------------------------------------------------------------------
const SCAN_DRAFT = { type: 'push', key: 'push:abc1234', content: '分支 main 上 1 个未推送的提交：abc1234 one', reason: '定时扫描发现本地分支领先上游，推送前需要你确认', title: '未推送提交：main 领先 origin/main 1 个', summary: '分支 main 领先上游 1 个提交', evidence: 'abc1234 one', action: { description: 'git push origin HEAD:refs/heads/main', argv: ['git', 'push', 'origin', 'HEAD:refs/heads/main'] } }

test('列表：每行标出来源（AI / 扫描）；扫描来源的单在详情里也标出；已撤销页签只在有撤销单时出现', options, async (t) => {
  const page = await mountPage(t)
  const sink = page.board.scanSink()
  await page.board.submit(AI('s-alpha'), { workspaceId: 'ws-alpha', ...COMMIT, title: 'by-ai' })
  const created = await sink.create('ws-alpha', SCAN_DRAFT)
  await page.click(page.$('button[aria-label="刷新"]'))
  const rowOf = (name) => page.$$('.rvw-item').find((n) => n.querySelector('.rvw-item-name').textContent === name)
  assert.ok(rowOf('by-ai').textContent.includes('AI'))
  assert.ok(rowOf(SCAN_DRAFT.title).textContent.includes('扫描'))
  assert.equal(page.$$('[role=tab]').some((n) => n.textContent.startsWith('已撤销')), false, '没有撤销单时不显示页签')
  await sink.withdraw('ws-alpha', created.reviewId, '对象已变化，自动撤销')
  await page.click(page.$('button[aria-label="刷新"]'))
  await page.waitFor(() => page.$$('[role=tab]').some(n => n.textContent === '已撤销1'), '撤销扫描单后列表计数刷新完成')
  assert.ok(page.$$('[role=tab]').some((n) => n.textContent === '已撤销1'))
  assert.equal(page.$('[role=tab]').textContent, '全部2')
  await page.click(page.$('[data-tab=withdrawn]'))
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), [SCAN_DRAFT.title])
  await page.click(page.$('.rvw-item'))
  const text = page.$('.rvw-content').textContent
  for (const expected of ['已撤销', '扫描', '系统 · 自动撤销', '对象已变化，自动撤销', 'git push origin HEAD:refs/heads/main']) assert.ok(text.includes(expected), expected)
  assert.equal(page.button('通过'), undefined, '已撤销没有通过按钮')
  assert.equal(page.button('驳回'), undefined)
})

test('详情：通过后的通知结果显示在审核记录里（成功 / 新开对话 / 未送达）', options, async (t) => {
  const page = await mountPage(t)
  const sink = page.board.scanSink()
  const { reviewId } = await sink.create('ws-alpha', { ...SCAN_DRAFT, action: { ...SCAN_DRAFT.action, argv: ['git', 'push', '--force-with-lease', 'origin', 'HEAD:refs/heads/main'] } })
  await page.click(page.$('button[aria-label="刷新"]'))
  await page.click(page.$('.rvw-item'))
  await page.click(page.button('通过'))
  const text = () => page.$('.rvw-content').textContent
  await page.waitFor(() => text().includes('已通过'), '人工通过及通知回执投影到详情')
  assert.ok(text().includes('已通过'))
  assert.ok(text().includes('已在新对话中通知') || text().includes('通知未送达'), 'the notice outcome is recorded')
  const stored = (await page.board.get({ kind: 'ai' }, { workspaceId: 'ws-alpha', reviewId })).review.rounds[0].notify
  assert.ok(stored && typeof stored.ok === 'boolean')
  assert.ok(text().includes('通知对话'))
})

test('刷新：请求扫描并显示上次扫描时间', options, async (t) => {
  const page = await mountPage(t)
  const scanButton = () => page.$('button[data-rvw-refresh]')
  assert.ok(scanButton(), '按钮一直存在，不随数据出现而挪动')
  assert.equal(scanButton().textContent, '', '立即扫描只有图标')
  assert.equal(scanButton().getAttribute('aria-label'), '刷新')
  assert.equal(page.$('[data-rvw-scanned]'), null, '没扫描过没有时间')
  assert.equal(scanButton().disabled, false)
  await page.click(scanButton())
  await page.waitFor(() => page.$('[data-rvw-scanned]') && !scanButton().disabled, '扫描请求完成且扫描时间投影可见')
  const stamp = page.$('[data-rvw-scanned]')
  assert.ok(stamp && /^上次扫描 \S+/.test(stamp.textContent), stamp && stamp.textContent)
  assert.match(stamp.getAttribute('title'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, '完整时间放 title')
  assert.ok((await page.remote.getScan({})).value.scannedAt)
})

test('页头右侧依次是设置、刷新两个图标；设置打开插件配置，打不开时说明', options, async (t) => {
  const page = await mountPage(t)
  const actions = page.$('.wb-page-actions')
  assert.deepEqual([...actions.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')), ['筛选', '插件设置', '刷新'])
  assert.deepEqual([...actions.querySelectorAll('button')].map((b) => b.textContent), ['', '', ''], '筛选、设置、刷新都只有图标')
  assert.equal(page.$('.rvw-content').textContent.includes('当前无法打开插件设置'), false)
  await page.click(page.$('button[data-rvw-settings]'))
  assert.ok(page.$('.rvw-content').textContent.includes('当前无法打开插件设置'), '没有设置导航（页面没传 openSettings）：说明去哪里')
})

test('页头设置图标调用宿主的设置导航；成功时没有提示', options, async (t) => {
  const calls = []
  const page = await mountPage(t, { openSettings: () => { calls.push('open'); return true } })
  await page.click(page.$('button[data-rvw-settings]'))
  assert.deepEqual(calls, ['open'])
  assert.equal(page.$('.rvw-content').textContent.includes('当前无法打开插件设置'), false)
})

test('立即扫描：另一个实例是领导者时转为请求，按钮置灰并说明；会话标签里同样可用', options, async (t) => {
  const { LeaderLock } = await import('../lib/scan/leader.js')
  const page = await mountPage(t, { scopeSession: 's-alpha' })
  const board = page.board
  const other = new LeaderLock({ dir: board.scanner.dir, instanceId: 'other-instance', intervalMs: 600000, pid: process.pid + 1, host: 'elsewhere' })
  assert.equal(await other.tryAcquire(), true)
  await page.click(page.$('button[data-rvw-refresh]'))
  const button = page.$('button[data-rvw-refresh]')
  assert.equal(button.disabled, true)
  assert.equal(button.getAttribute('aria-busy'), 'true')
  assert.ok(page.$('[data-rvw-scan-status]').textContent.includes('等待扫描'))
  other.release()
})

test('刷新：定时扫描关闭时仍可只读刷新，不请求扫描', options, async (t) => {
  const page = await mountPage(t, { scan: { enabled: false } })
  const { remote, dom } = page
  let scans = 0
  remote.scanNow = async () => { scans++; return { ok: true, value: { mode: 'ran' } } }
  const button = page.$('button[data-rvw-refresh]')
  assert.ok(button)
  assert.equal(button.disabled, false)
  await React.act(async () => button.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })))
  assert.equal(scans, 0)
  assert.equal(button.disabled, false)
})

test('入口状态点：未获 AI 通过的普通扫描任务转人工待审并产生蓝点', async (t) => {
  const { fx, remote, board } = await makeRemote(t)
  const api = createApi(remote)
  const poll = (sessionId) => pollReviews(createScopedApi(api, sessionId))
  const stamp = fx.clock.state.now
  await board.scanSink().create('ws-alpha', SCAN_DRAFT)
  const after = await poll('s-alpha')
  const pending = (await remote.listReviews({ workspaceId: 'ws-alpha' })).value.reviews[0]
  assert.equal(pending.status, 'pending')
  assert.equal(pending.reviewAssignment, 'human')
  assert.equal(pending.risk.level, 'low', '人工接管不提高扫描推送的风险等级')
  assert.equal(await after.tone(stamp), 'blue', '未获 AI 通过的扫描申请需要人工处理')
  assert.equal(await after.tone(fx.clock.state.now + 60000), '')
  assert.equal(await (await poll('s-beta')).tone(0), '', '别的工作区不受影响')
})

test('文案：新增键齐全', () => {
  for (const key of ['source.ai', 'source.scan', 'tab.withdrawn', 'status.withdrawn', 'decision.withdrawn', 'author.system', 'scan.now', 'scan.last', 'scan.disabled', 'scan.queued', 'notify.title', 'notify.ok', 'notify.okNew', 'notify.fail']) assert.ok(zh[key] && en[key], key)
})

test('native permission remains visible and decidable without configured models; no rework or execution UI', options, async t => {
  let permission, calls = 0
  const page = await mountPage(t, { getGlobalModel: () => null, beforeMount: async ({ board }) => {
    permission = board.permissions.open({ requestId:'native-ui',sessionId:'s-alpha',workspaceId:'ws-alpha',requestedMode:'danger-full-access',title:'权限升级测试',description:'仅授权当前挂起调用',scope:'once' }, { respond: async ({decision}) => { calls++; return {accepted:true,decision} } })
  } })
  const nativeList = await page.remote.listReviews({})
  assert.equal(nativeList.ok, true, JSON.stringify(nativeList))
  assert.ok(nativeList.value.reviews.some(row => row.id === permission.id), 'Host returns the open native permission')
  assert.ok(page.$('[data-review="' + permission.id + '"]'), 'model setup does not hide pending permission: ' + page.$('.rvw-content').textContent)
  await page.click(page.$('[data-review="' + permission.id + '"]'))
  assert.match(page.$('.rvw-content').textContent, /仅授权当前挂起调用/)
  assert.equal(page.$('input[type=checkbox]'),null, 'native denial never offers rework')
  assert.equal(page.$('textarea'),null,'native permission has no comment field')
  assert.equal(page.button('通过'),undefined,'native permission is allowed/denied, not approved/rejected')
  await page.click(page.button('授权'))
  assert.equal(calls,1)
  assert.match(page.$('.rvw-content').textContent,/原生权限已批准（非执行成功）/)
})
