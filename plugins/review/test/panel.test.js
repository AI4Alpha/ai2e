// 面板（jsdom）：详情的两栏结构、决定区在各状态下的内容、参数键值化与复制块、时间线、处理对话链接与重试、驳回选项、
// 「下一个」倒计时（假定时器）、页签徽标统一灰色。需要开发依赖 react / react-dom / jsdom（没有时跳过）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { COMMIT, fakeLlm, makeFixture, makeSessionHost, readyModels } from './helpers.js'

const require = createRequire(import.meta.url)
const { createApi } = require('../client/src/api.js')
const { zh, en } = require('../client/src/i18n.js')
const STYLES = require('../client/src/styles.js')

class FakeBase { constructor(ctx) { this.ctx = ctx } }
const AI = (sessionId = 's-alpha') => ({ kind: 'ai', sessionId })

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
async function mountPage(t, { scopeSession = null, host = makeSessionHost(), openSession = () => true, route = {}, models = readyModels(), openSettings, locale = zh, sessionTitles } = {}) {
  await mountedByTest.get(t)?.()
  let board, beforeCleanup
  const fx = await makeFixture({ after: cleanup => t.after(async () => {
    await beforeCleanup?.()
    board?.scanner.stop()
    await board?.drainModelWork()
    board?.permissions.dispose()
    await cleanup()
  }) })
  const Cls = defineReviewRemote({ Base: FakeBase, Remote: () => () => {}, modelSettings: models, registry: () => fx.registry, clock: fx.clock.date, sessionHost: () => host })
  const remote = new Cls({ typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } }, get: (name) => (name === 'llm' ? fakeLlm() : undefined) }, { root: fx.root })
  board = await remote.localService()
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
  const copied = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node-test', platform: 'test', clipboard: { writeText: async (text) => { copied.push(text) } } }, configurable: true })
  t.after(() => { if (original) Object.defineProperty(globalThis, 'navigator', original) })
  const { createRoot } = require('react-dom/client')
  const { ReviewPage, createStore, INITIAL_ROUTE } = require('../client/src/app.js')
  const { WorkspaceTab } = require('../client/src/workspace-tab.js')
  const api = createApi(remote), pending = new Set()
  for (const name of Object.keys(api)) {
    const call = api[name]
    api[name] = (...args) => { const work = call(...args); pending.add(work); return work.finally(() => pending.delete(work)) }
  }
  if (sessionTitles) {
    const getReview = api.getReview
    api.getReview = async args => {
      const result = await getReview(args)
      return result.ok ? { ...result, value: { ...result.value, sessionTitles } } : result
    }
  }
  const routeStore = createStore({ route: { ...INITIAL_ROUTE, ...route } })
  const opened = []
  const open = openSession ? (id) => { opened.push(id); return openSession(id) } : undefined
  const root = createRoot(document.getElementById('root'))
  let closed = false
  const close = async () => { if (closed) return; closed = true; await React.act(async () => root.unmount()); await Promise.allSettled([...pending]); dom.window.close() }
  mountedByTest.set(t, close)
  beforeCleanup = close
  const tBound = (key) => locale[key] ?? key
  const settle = async () => {
    const deadline = Date.now() + 10000
    // Settled = no fixture API call in flight for a run of consecutive turns (a finished call may start the next one
    // a moment later), instead of a fixed wait after every interaction.
    let idle = 0
    do { await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 8)) }); idle = pending.size === 0 ? idle + 1 : 0 }
    while (Date.now() < deadline && idle < 12)
    assert.equal(pending.size, 0, 'fixture API calls must settle before checking UI state')
  }
  const waitFor = async (predicate, description) => {
    const deadline = Date.now() + 10000
    while (!predicate() && Date.now() < deadline) await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    assert.ok(predicate(), description + ': ' + dom.window.document.body.textContent)
  }
  const element = scopeSession
    ? React.createElement(WorkspaceTab, { sessionId: scopeSession, api, tBound, openSession: open })
    : React.createElement(ReviewPage, { api, tBound, routeStore, openSession: open, ...(openSettings ? { openSettings } : {}) })
  await React.act(async () => root.render(element))
  await settle()
  const $ = (selector) => document.querySelector(selector)
  const $$ = (selector) => [...document.querySelectorAll(selector)]
  const click = async (node) => { await React.act(async () => { node.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })) }); await settle() }
  const fire = async (type, target = document) => { await React.act(async () => { target.dispatchEvent(new dom.window.Event(type, { bubbles: true })) }) }
  const type = async (node, value) => {
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set
    await React.act(async () => { setter.call(node, value); node.dispatchEvent(new dom.window.Event('input', { bubbles: true })) })
    await settle()
  }
  const button = (label) => $$('button').find((b) => b.textContent.trim() === label)
  // These fixtures exercise the human-assigned decision surface; AI assignment has its own no-popup tests.
  const submit = (extra = {}, actor = AI()) => board.submit(actor, { workspaceId: 'ws-alpha', ...COMMIT, riskLevel: 'high', ...extra })
  const openDetail = async (reviewId, workspaceId = 'ws-alpha') => { await React.act(async () => routeStore.set({ route: { ...routeStore.get().route, name: 'detail', detailWorkspaceId: workspaceId, reviewId } })); await settle() }
  return { api, tBound, models, fx, host, remote, board, copied, opened, routeStore, $, $$, click, fire, type, button, settle, waitFor, submit, openDetail, dom }
}

const text = (page) => page.$('.rvw-content').textContent
const decideOf = async (page, reviewId, decision, comment) => (await page.remote.decide({ workspaceId: 'ws-alpha', reviewId, decision, comment, rework: 'none' })).value

test('布局：容器查询（不是视口断点）切换两栏/单列；主栏、侧栏、决定区是 .rvw-detail 的直接子元素', options, async (t) => {
  assert.match(STYLES, /\.rvw-content\{[^}]*container-type:inline-size/)
  assert.match(STYLES, /\.rvw-content\{[^}]*container-name:rvwcontent/)
  assert.equal(/@container\s*\(/.test(STYLES.split(require('../client/src/wb.js').WB_CSS).join('').split(require('../client/src/wb.js').WB_SETTINGS_CSS).join('')), false, '本插件的每个 @container 都有名字（ui-kit 的 wb- 样式除外）')
  assert.match(STYLES, /@container rvwcontent \(min-width:900px\)\{[^]*\.rvw-detail\{grid-template-columns:minmax\(0,1fr\) 280px/)
  assert.match(STYLES, /\.rvw-detail\{display:grid;grid-template-columns:minmax\(0,1fr\);grid-template-areas:"main" "side" "decide"/, '窄屏单列')
  assert.match(STYLES, /\.rvw-decide\{grid-area:decide;position:sticky;bottom:0/, '窄屏决定区固定在底部')
  assert.equal(/@media[^{]*(min|max)-width/.test(STYLES), false, '没有视口断点')
  assert.match(STYLES, /\.rvw-models\{[^}]*container-type:inline-size;container-name:rvwsettings/, '设置表单自有容器，不依赖插件详情或全局设置宿主')
  assert.match(STYLES, /@container rvwsettings \(max-width:540px\)\{\.rvw-models \.wb-model-pick/, '模型选择器按设置容器宽度换行')
  const page = await mountPage(t)
  const { reviewId } = await page.submit({ related: [{ kind: 'pr', label: 'o/r#1', url: 'https://example.invalid/pr/1' }] })
  await page.openDetail(reviewId)
  assert.deepEqual([...page.$('.rvw-detail').children].map((n) => n.className.split(' ')[0]), ['rvw-main', 'rvw-side', 'rvw-decide'])
  const h1 = page.$('.rvw-head h1')
  assert.ok(h1.querySelector('.rvw-crumb') && h1.querySelector('.wb-page-title').textContent === 'fix: login')
  assert.equal(h1.querySelector('.wb-tag').textContent, '待审核', '状态徽标与标题同一行')
  assert.ok(h1.querySelector('.wb-tag-business'), '待审核用业务蓝')
  // 侧栏：键值而不是一排描边标签
  const side = page.$('.rvw-side').textContent
  for (const label of ['类型', '风险', '工作区', '提交于']) assert.ok(side.includes(label), label)
  assert.equal(page.$$('.rvw-side dt').some(node => node.textContent.trim() === '状态'), false, '状态字段只在标题行，侧栏不再重复；处理对话的状态提示不属于重复字段')
  assert.equal(page.$('.rvw-side [data-delivery-target]').textContent, '处理对话状态无法确认', '保留无法确认处理目标的必要提示')
  assert.equal(page.$$('.rvw-main > .rvw-row .wb-tag').length, 0)
})

test('主栏：审核内容与来源两块（来源、对话可点回、工作区、时间、原因、相关对象链接）', options, async (t) => {
  const host = makeSessionHost({ titles: { 's-alpha': '登录修复' } })
  const page = await mountPage(t, { host })
  const { reviewId } = await page.submit({ related: [{ kind: 'pr', label: 'o/r#1', url: 'https://example.invalid/pr/1' }, { kind: 'commit', label: 'abc1234 fix' }] })
  await page.openDetail(reviewId)
  const headings = page.$$('.rvw-main h2').map((n) => n.textContent)
  assert.deepEqual(headings.slice(0, 4), ['审核内容', '待执行动作', '提交说明', '来源'], '先决策依据（内容、动作），后参考信息（说明、来源）')
  assert.ok(page.$('.rvw-content-text').textContent.includes(COMMIT.content))
  const origin = page.$('.rvw-origin').textContent
  for (const part of ['AI 提交', '登录修复', 'alpha', COMMIT.reason, 'o/r#1', 'abc1234 fix']) assert.ok(origin.includes(part), part)
  const link = page.$('.rvw-related a')
  assert.deepEqual([link.getAttribute('href'), link.getAttribute('rel'), link.getAttribute('target')], ['https://example.invalid/pr/1', 'noopener noreferrer', '_blank'])
  const sessionLink = page.$('.rvw-origin [data-session=s-alpha]')
  assert.equal(sessionLink.textContent, '登录修复', '链接文字是对话标题，不是 id')
  assert.ok(sessionLink.getAttribute('title').includes('s-alpha'), 'id 只在悬浮提示里')
  await page.click(sessionLink)
  assert.deepEqual(page.opened, ['s-alpha'])
})

test('决定区：待审显示驳回+通过；已通过、已驳回、已撤销、已执行整个区域都不渲染（侧栏只剩信息）', options, async (t) => {
  const page = await mountPage(t)
  const decideButtons = () => page.$$('.rvw-decide-row button').map((b) => b.textContent.trim())
  const pending = await page.submit({ title: 'p' })
  await page.openDetail(pending.reviewId)
  assert.deepEqual(decideButtons(), ['驳回', '通过'])
  assert.ok([...page.$$('.rvw-decide .wb-btn')].every((b) => b.classList.contains('wb-btn')))
  await page.click(page.button('通过'))
  assert.equal(page.button('通过'), undefined)
  assert.equal(page.button('驳回'), undefined)
  assert.deepEqual(decideButtons(), [])
  const rejected = await page.submit({ title: 'r' })
  await decideOf(page, rejected.reviewId, 'rejected', '不行')
  await page.openDetail(rejected.reviewId)
  assert.equal(page.$('.rvw-decide'), null)
  assert.equal(page.button('通过'), undefined)
  assert.equal(page.button('驳回'), undefined)
  assert.ok(page.$('.rvw-side'), '侧栏仍在')
  const executed = await page.submit({ title: 'e' })
  await decideOf(page, executed.reviewId, 'approved')
  await page.board.reportExecution(AI(), { workspaceId: 'ws-alpha', reviewId: executed.reviewId, ok: true, result: 'abc' })
  await page.openDetail(executed.reviewId)
  assert.equal(page.$('.rvw-decide'), null)
  const sink = page.board.scanSink()
  const created = await sink.create('ws-alpha', { type: 'push', key: 'push:zz', title: 'w', summary: 's', content: '分支上 1 个未推送提交：zz', reason: '定时扫描发现未推送', action: { description: 'git push' } })
  await sink.withdraw('ws-alpha', created.reviewId, '对象已变化，自动撤销')
  await page.openDetail(created.reviewId)
  assert.equal(page.$('.rvw-decide'), null)
  assert.ok(page.$('.rvw-timeline [data-tone=neutral]'), '系统撤销用灰色节点')
})

test('待执行动作：argv 是点击复制的单行块（提示位置固定）；params 键值化、长值 title 给全值、超过 6 项折叠', options, async (t) => {
  const page = await mountPage(t)
  const params = { branch: 'develop', upstream: 'origin/develop', ahead: 3, long: 'x'.repeat(300), a: 1, b: 2, c: 3, d: 4 }
  const { reviewId } = await page.submit({ action: { description: '推送', argv: ['git', 'push', 'origin', 'HEAD:refs/heads/develop'], params } })
  await page.openDetail(reviewId)
  const block = page.$('.rvw-argv')
  assert.equal(page.$('.rvw-argv-text').textContent, 'git push origin HEAD:refs/heads/develop')
  assert.equal(block.getAttribute('data-copied'), 'false')
  assert.equal(page.$('.rvw-argv-flag').textContent, '')
  await page.click(block)
  assert.deepEqual(page.copied, ['git push origin HEAD:refs/heads/develop'])
  assert.equal(block.getAttribute('data-copied'), 'true')
  assert.equal(page.$('.rvw-argv-flag').textContent, '已复制')
  assert.match(STYLES, /\.rvw-argv-flag\{[^}]*width:44px/, '已复制的提示占位固定，不改变宽度')
  assert.equal(page.$$('.rvw-action-raw').length, 0)
  assert.equal(text(page).includes('{"branch"'), false, '不再显示原始 JSON')
  const shown = page.$$('.rvw-params > dl.rvw-kv-params > dt').map((n) => n.textContent)
  assert.equal(shown.length, 6)
  const folded = page.$$('.rvw-params details dt').map((n) => n.textContent)
  assert.equal(folded.length, 2)
  assert.ok(page.$('.rvw-params details summary').textContent.includes('2'))
  assert.equal(page.$$('.rvw-param').find((n) => n.textContent.startsWith('xxx')).getAttribute('title'), 'x'.repeat(300))
})

test('审核记录是时间线：节点颜色对应决定类型，每条有主体、动作、相对时间（title 是完整时间）', options, async (t) => {
  const page = await mountPage(t)
  const { reviewId } = await page.submit()
  await decideOf(page, reviewId, 'approved')
  await page.board.reportExecution(AI(), { workspaceId: 'ws-alpha', reviewId, ok: false, result: '网络错误' })
  await page.openDetail(reviewId)
  const nodes = page.$$('ol.rvw-timeline > li')
  assert.deepEqual(nodes.map((n) => n.getAttribute('data-tone')), ['good', 'info', 'bad'])
  assert.ok(nodes[0].textContent.includes('用户 · 通过') && nodes[1].textContent.includes('通知对话') && nodes[2].textContent.includes('AI · 执行失败') && nodes[2].textContent.includes('网络错误'))
  const when = nodes[0].querySelector('.rvw-record-head span:last-child')
  assert.match(when.textContent, /刚刚|分钟前|小时前|天前|^\d{4}-/)
  assert.match(when.getAttribute('title'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.match(STYLES, /\.rvw-record::before\{/)
  assert.match(STYLES, /\.rvw-timeline::before\{/)
})

test('初审：不可用只在侧栏用一行小字（原因代号放 title，不直接显示）；有意见才在主栏显示意见块', options, async (t) => {
  const page = await mountPage(t)
  const a = await page.submit({ title: 'a' })
  await page.board.startInitialReview('ws-alpha', a.reviewId, async () => { throw Object.assign(new Error('x'), { code: 'NO_PARENT' }) })
  await page.openDetail(a.reviewId)
  const line = page.$('.rvw-side [data-rvw-initial]')
  assert.equal(page.$$('.rvw-side dt').some((n) => n.textContent === '初审'), true, '初审是侧栏的一行键值')
  assert.ok(line.textContent.includes('不可用'))
  assert.equal(line.getAttribute('title'), 'NO_PARENT')
  assert.equal(text(page).includes('NO_PARENT'), false)
  assert.equal(page.$('.rvw-main').textContent.includes('初审不可用'), false)
  assert.equal(page.$$('.rvw-main h2').some((n) => n.textContent === '初审意见'), false)
  const b = await page.submit({ title: 'b' })
  await page.board.startInitialReview('ws-alpha', b.reviewId, async () => '{"verdict":"pass","comment":"测试齐全"}')
  await page.openDetail(b.reviewId)
  assert.ok(page.$$('.rvw-main h2').some((n) => n.textContent === '初审意见'))
  assert.ok(page.$('.rvw-main').textContent.includes('测试齐全'))
})

test('处理对话链接：通过后在时间线节点与侧栏显示，点击经 openSession 打开；对话已不存在显示灰色提示；打不开时变灰', options, async (t) => {
  const host = makeSessionHost()
  const page = await mountPage(t, { host })
  const sink = page.board.scanSink()
  const { reviewId } = await sink.create('ws-alpha', { type: 'push', key: 'push:abc', title: 'scan', summary: 's', content: '分支上 1 个未推送提交：abc', reason: '定时扫描发现未推送', action: { description: 'git push' } })
  await decideOf(page, reviewId, 'approved').catch(() => {})
  const title = '审核通过：Human Review：A4A-2228 侧栏处理对话入口与原始会话身份保持一致'
  await page.board.store.update('ws-alpha', reviewId, review => ({ ...review, rounds: review.rounds.map(round => ({ ...round, notify: { ...round.notify, title: title + '（s-new-1）' } })) }))
  await page.openDetail(reviewId)
  const links = page.$$('[data-session=s-new-1]')
  assert.ok(links.length >= 2, '时间线节点与侧栏都有')
  const sideLink = page.$('.rvw-side button[data-session=s-new-1]')
  const timelineLink = page.$$('.rvw-timeline button[data-session=s-new-1]').find(link => link.textContent === title)
  assert.equal(sideLink.textContent, title, '侧栏直接显示完整标题，不显示打开动作或 id')
  assert.equal(sideLink.title, title + '（s-new-1）', '悬浮提示保留完整标题和原始 id')
  assert.equal(sideLink.getAttribute('aria-label'), title)
  assert.ok(page.$$('.rvw-side dt').some(node => node.textContent === '处理对话'), '字段标签不变')
  assert.equal(timelineLink.textContent, title, '时间线仍显示去重后的完整标题')
  assert.equal(timelineLink.title, title + '（s-new-1）')
  assert.equal(timelineLink.getAttribute('aria-label'), title, '所有入口的可访问名称与实际标题一致')
  await page.click(sideLink)
  assert.deepEqual(page.opened, ['s-new-1'])
  // 对话不存在
  const gone = await mountPage(t, { host: makeSessionHost({ exists: () => false }) })
  const created = await gone.board.scanSink().create('ws-alpha', { type: 'push', key: 'push:abd', title: 'scan', summary: 's', content: '分支上 1 个未推送提交：abd', reason: '定时扫描发现未推送', action: { description: 'git push' } })
  await decideOf(gone, created.reviewId, 'approved')
  await gone.openDetail(created.reviewId)
  const missing = gone.$('.rvw-side .rvw-session-gone')
  assert.equal(missing.textContent, '对话已不存在')
  assert.equal(gone.$('.rvw-side button[data-session]'), null)
  // 打不开（openSession 返回 false）：点击后变成灰色提示
  const stuck = await mountPage(t, { openSession: () => false })
  const third = await stuck.board.scanSink().create('ws-alpha', { type: 'push', key: 'push:abe', title: 'scan', summary: 's', content: '分支上 1 个未推送提交：abe', reason: '定时扫描发现未推送', action: { description: 'git push' } })
  await decideOf(stuck, third.reviewId, 'approved')
  await stuck.openDetail(third.reviewId)
  await stuck.click(stuck.$('.rvw-side button[data-session]'))
  assert.equal(stuck.$('.rvw-side .rvw-session-gone').textContent, '对话已不存在')
})

test('模型相关的失败给出可操作的说明（去审核设置重新选择）：等级不再提供、模型不可用', options, async (t) => {
  const host = makeSessionHost({ fail: 'effort-unsupported' })
  const page = await mountPage(t, { host })
  const { reviewId } = await page.submit()
  await decideOf(page, reviewId, 'approved')
  await page.openDetail(reviewId)
  assert.ok(text(page).includes('通知未送达（所选思考等级该模型已不提供，请在审核设置里重新选择）'))
  host.setFail('model-unavailable')
  await page.click(page.button('重试通知'))
  assert.ok(text(page).includes('所选模型已不可用，请在审核设置里重新选择'))
})

test('通知失败：时间线节点显示失败原因与「重试通知」；重试成功后按钮消失', options, async (t) => {
  const host = makeSessionHost({ fail: 'not-persisted' })
  const page = await mountPage(t, { host })
  const { reviewId } = await page.submit()
  await decideOf(page, reviewId, 'approved')
  await page.openDetail(reviewId)
  assert.ok(text(page).includes('通知未送达（not-persisted）'))
  assert.ok(page.button('重试通知'))
  host.setFail(null)
  await page.click(page.button('重试通知'))
  assert.equal(page.button('重试通知'), undefined)
  assert.equal(host.log.delivered.length, 1)
  assert.ok(text(page).includes('已通知来源对话'))
})

test('驳回：默认启动 AI 处理并带意见；勾选「不要启动 AI 处理」则只记录意见', options, async (t) => {
  const host = makeSessionHost()
  const page = await mountPage(t, { host })
  const a = await page.submit({ title: 'a' })
  await page.openDetail(a.reviewId)
  assert.ok(page.$('textarea') && page.$('.wb-check.rvw-skip input[type=checkbox]'), '输入框与勾选一直在')
  assert.equal(page.$('.wb-check.rvw-skip input').checked, false, '默认不勾')
  assert.ok(page.$('.wb-check.rvw-skip').textContent.includes('不启动 AI 处理'))
  await page.type(page.$('textarea'), '补测试')
  await page.click(page.button('驳回'))
  assert.equal(host.log.delivered.length, 1)
  assert.ok(host.log.delivered[0].text.includes('补测试'))
  await page.settle()
  assert.ok(text(page).includes('回原对话返工') || text(page).includes('原对话'), 'rework 记录出现在时间线')
  const b = await page.submit({ title: 'b' })
  await page.openDetail(b.reviewId)
  await page.click(page.$('.wb-check.rvw-skip input'))
  await page.type(page.$('textarea'), '只记录')
  await page.click(page.button('驳回'))
  assert.equal(host.log.delivered.length, 1, '勾选后没有启动对话')
  assert.equal(page.$('.rvw-decide-row'), null, '驳回后没有决定按钮，只剩「下一个」')
})

// ---- 下一个 + 倒计时 ------------------------------------------------------------------------------------------------------

const nextButton = (page) => page.$('[data-rvw-next]')
const titleOf = (page) => page.$('.wb-page-title') && page.$('.wb-page-title').textContent
const tick = async (t, page, n) => { for (let i = 0; i < n; i += 1) await React.act(async () => { t.mock.timers.tick(1000) }); await page.settle() }

async function three(t, extra = {}) {
  const page = await mountPage(t, extra)
  const a = await page.submit({ title: 'A' })
  const b = await page.submit({ title: 'B' })
  const c = await page.submit({ title: 'C' })
  return { page, a, b, c }
}

test('下一个：同一筛选下按列表顺序排在当前单之后的下一张待审；没有则置灰并说明原因', options, async (t) => {
  const { page, a, b, c } = await three(t) // 列表按更新时间倒序：C、B、A
  await page.openDetail(c.reviewId)
  assert.equal(nextButton(page).getAttribute('data-rvw-next'), 'ready')
  assert.equal(nextButton(page).textContent, '下一个待审')
  await page.click(nextButton(page))
  assert.equal(titleOf(page), 'B')
  await page.click(nextButton(page))
  assert.equal(titleOf(page), 'A')
  const last = nextButton(page)
  assert.equal(last.disabled, true)
  assert.equal(last.getAttribute('title'), '没有更多待审')
  assert.equal(last.getAttribute('data-rvw-next'), 'none')
  // 已被处理的跳过：把 B 驳回后，从 C 出发的下一个是 A
  await decideOf(page, b.reviewId, 'rejected', 'x')
  await page.openDetail(c.reviewId)
  await page.click(nextButton(page))
  assert.equal(titleOf(page), 'A')
})

test('停留原最后一项时新增申请，处理后重新读取并可跳到新申请', options, async t => {
  const page = await mountPage(t)
  const a = await page.submit({ title: 'A-last' })
  await page.openDetail(a.reviewId)
  assert.equal(nextButton(page).disabled, true)
  await page.submit({ title: 'B-new' })
  await page.click(page.button('通过'))
  await page.waitFor(() => nextButton(page)?.getAttribute('data-rvw-next') === 'ready', '决定完成后新到待审申请可继续处理')
  assert.equal(nextButton(page).getAttribute('data-rvw-next'), 'ready')
  assert.match(page.$('.rvw-next-title').textContent, /B-new/)
  await page.click(nextButton(page))
  assert.equal(titleOf(page), 'B-new')
})

test('最后一项处理后才新增申请，可见轮询刷新后自动接续且跳过已处理项', options, async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const page = await mountPage(t)
  const a = await page.submit({ title: 'A-last' })
  await page.openDetail(a.reviewId)
  await page.click(page.button('通过'))
  assert.equal(nextButton(page).disabled, true)
  const gone = await page.submit({ title: 'already-handled' })
  await decideOf(page, gone.reviewId, 'rejected', 'x')
  await page.submit({ title: 'B-after' })
  await tick(t, page, 10)
  await page.waitFor(() => nextButton(page)?.getAttribute('data-rvw-next') === 'ready', '轮询投影新待审申请且跳过已处理申请')
  assert.equal(nextButton(page).getAttribute('data-rvw-next'), 'ready')
  await page.click(nextButton(page))
  assert.equal(titleOf(page), 'B-after')
})

test('下一个：只在当前类型 / 工作区筛选内找', options, async (t) => {
  const page = await mountPage(t, { route: { type: 'commit', workspaceId: 'ws-alpha' } })
  const first = await page.submit({ title: 'Commit-first' })
  await page.submit({ title: 'Push-mid', type: 'push', action: { description: 'push', argv: ['git', 'push'] } })
  await page.board.submit(AI('s-beta'), { ...COMMIT, workspaceId: 'ws-beta', title: 'Commit-other-workspace' })
  const last = await page.submit({ title: 'Commit-last' })
  await page.openDetail(last.reviewId)
  await page.click(nextButton(page))
  assert.equal(titleOf(page), 'Commit-first', '跳过类型不同的 Push-mid 和工作区不同的 Commit-other-workspace')
  assert.equal(first.round, 1)
})

test('决定后出现倒计时「下一个（5s）」，5 秒内没有任何操作自动跳转到下一张待审；按钮宽度固定、文字替换', options, async (t) => {
  const { page, c } = await three(t)
  await page.openDetail(c.reviewId)
  t.mock.timers.enable({ apis: ['setInterval'] })
  await page.click(page.button('通过'))
  assert.equal(nextButton(page).textContent, '下一个（5s）')
  assert.match(STYLES, /\.rvw-decide-next \.rvw-next\{flex:1/)
  assert.equal(page.$('.rvw-next-title').textContent, '下一个：B', '同时显示下一张是什么')
  assert.equal(page.$('.rvw-next-cancel').getAttribute('data-visible'), 'true')
  assert.match(STYLES, /\.rvw-next-cancel\[data-visible=false\]\{visibility:hidden\}/, '取消按钮位置常驻，不引起布局变化')
  await tick(t, page, 2)
  assert.equal(nextButton(page).textContent, '下一个（3s）')
  await tick(t, page, 3)
  assert.equal(titleOf(page), 'B', '自动跳到下一张待审')
  assert.equal(nextButton(page).textContent, '下一个待审')
})

test('倒计时期间明确的操作（按下鼠标、键盘、触摸、输入）取消自动跳转，只保留手动按钮；鼠标移动与滚动不取消', options, async (t) => {
  {
    const { page, c } = await three(t)
    await page.openDetail(c.reviewId)
    t.mock.timers.enable({ apis: ['setInterval'] })
    await page.click(page.button('通过'))
    await page.fire('mousemove')
    await page.fire('wheel')
    await page.fire('scroll')
    await tick(t, page, 5)
    assert.equal(titleOf(page), 'B', '读内容时的鼠标移动、滚动不取消')
    t.mock.timers.reset()
  }
  {
    const { page, c } = await three(t)
    await page.openDetail(c.reviewId)
    t.mock.timers.enable({ apis: ['setInterval'] })
    await page.click(page.button('通过'))
    await tick(t, page, 2)
    await page.click(page.button('取消'))
    assert.equal(nextButton(page).textContent, '下一个待审')
    assert.equal(page.$('.rvw-next-cancel').getAttribute('data-visible'), 'false')
    await tick(t, page, 8)
    assert.equal(titleOf(page), 'C', '点「取消」后不再自动跳转')
    t.mock.timers.reset()
  }
  for (const event of ['mousedown', 'keydown', 'touchstart', 'input']) {
    const { page, c } = await three(t)
    await page.openDetail(c.reviewId)
    t.mock.timers.enable({ apis: ['setInterval'] })
    await page.click(page.button('通过'))
    await tick(t, page, 2)
    await page.fire(event)
    assert.equal(nextButton(page).textContent, '下一个待审', event)
    await tick(t, page, 8)
    assert.equal(titleOf(page), 'C', event + '：没有自动跳转')
    t.mock.timers.reset()
  }
})

test('没有下一张：不再显示返回列表或自动离开；离开本单时清理倒计时', options, async (t) => {
  const page = await mountPage(t)
  const only = await page.submit({ title: 'only' })
  await page.openDetail(only.reviewId)
  assert.equal(nextButton(page).disabled, true)
  t.mock.timers.enable({ apis: ['setInterval'] })
  await page.click(page.button('通过'))
  assert.equal(nextButton(page).textContent, '下一个待审')
  assert.equal(nextButton(page).disabled, true)
  assert.ok(!page.$$('.rvw-decide button').some(b => b.textContent.includes('返回列表')))
  await tick(t, page, 5)
  assert.equal(page.routeStore.get().route.name, 'detail')
  await page.click(page.$('.rvw-crumb'))
  assert.equal(page.routeStore.get().route.name, 'list', '顶部返回是唯一列表入口')
  // 驳回同样触发；中途切走（卸载）后不再跳转
  t.mock.timers.reset()
  const { page: p2, c } = await three(t)
  await p2.openDetail(c.reviewId)
  t.mock.timers.enable({ apis: ['setInterval'] })
  await p2.type(p2.$('textarea'), '不行')
  await p2.click(p2.button('驳回'))
  assert.equal(nextButton(p2).textContent, '下一个（5s）')
  await React.act(async () => p2.routeStore.set({ route: { ...p2.routeStore.get().route, name: 'list' } }))
  await p2.settle()
  await tick(t, p2, 8)
  assert.equal(p2.routeStore.get().route.name, 'list', '卸载后倒计时已清理')
})

test('会话标签：行为相同，只在本工作区内找下一张', options, async (t) => {
  const page = await mountPage(t, { scopeSession: 's-alpha' })
  const a = await page.submit({ title: 'A' })
  await page.board.submit(AI('s-beta'), { workspaceId: 'ws-beta', ...COMMIT, title: 'Beta' })
  const c = await page.submit({ title: 'C' })
  await page.click(page.$('button[aria-label="刷新"]'))
  assert.deepEqual(page.$$('.rvw-item-name').map((n) => n.textContent), ['C', 'A'])
  await page.click(page.$$('.rvw-item')[0])
  assert.equal(titleOf(page), 'C')
  t.mock.timers.enable({ apis: ['setInterval'] })
  await page.click(page.button('通过'))
  await tick(t, page, 5)
  assert.equal(titleOf(page), 'A', '不会跳到别的工作区的 Beta')
  assert.equal(a.round + c.round, 2)
})

test('列表：页签数量徽标统一灰色（不按状态上色）；摘要行优先显示审核内容的首句', options, async (t) => {
  const page = await mountPage(t)
  const a = await page.submit({ content: '第一句说明具体对象。第二句不该出现', title: 'A' })
  await page.submit({ title: 'B' })
  await decideOf(page, a.reviewId, 'rejected', 'x')
  await page.click(page.$('button[aria-label="刷新"]'))
  const counts = page.$$('.rvw-tab-count')
  assert.equal(counts.length, page.$$('[role=tab]').length, '每个页签都有数字槽')
  assert.ok(counts.every((n) => n.className === 'rvw-tab-count' && /^\d+$/.test(n.textContent)), '纯数字，没有 business / error 之类的状态色类')
  assert.equal(/rvw-tab-count-(business|error)/.test(STYLES), false)
  assert.match(STYLES, /\.rvw-tab-count\{[^}]*color:var\(--dsw-alias-label-tertiary\)/, '所有页签同一种灰')
  assert.match(STYLES, /\.rvw-pill\[aria-selected=true\]\{[^}]*\}/)
  assert.equal(/\.rvw-pill\[aria-selected=true\]\{[^}]*font-weight/.test(STYLES), false, '选中不改字重')
  await page.click(page.$('[data-tab=all]'))
  const rowA = page.$$('.rvw-item').find((n) => n.querySelector('.rvw-item-name').textContent === 'A')
  assert.equal(rowA.querySelector('.rvw-item-desc').textContent, '第一句说明具体对象。')
  const rowB = page.$$('.rvw-item').find((n) => n.querySelector('.rvw-item-name').textContent === 'B')
  assert.equal(rowB.querySelector('.rvw-item-desc').textContent, COMMIT.content)
})

test('AI 生成的描述：显示「AI 生成 · 模型名」小字；失败只显示模板标记且原因放 title；没有记录时不显示', options, async (t) => {
  const page = await mountPage(t)
  const sink = page.board.scanSink()
  const make = (key) => sink.create('ws-alpha', { type: 'commit', key, title: key, summary: 's', content: '工作区未提交改动：' + key, reason: '定时扫描发现未提交改动', action: { description: 'git commit' } })
  const plain = await make('commit:p1')
  const done = await make('commit:p2')
  const failed = await make('commit:p3')
  const set = (id, describer) => page.board.store.update('ws-alpha', id, (review) => ({ ...review, rounds: review.rounds.map((round) => ({ ...round, describer })) }))
  await set(done.reviewId, { status: 'done', model: 'claude-code/haiku', at: new Date().toISOString() })
  await set(failed.reviewId, { status: 'failed', error: 'timeout', at: new Date().toISOString() })
  await page.openDetail(plain.reviewId)
  assert.equal(page.$('.rvw-describer'), null)
  await page.openDetail(done.reviewId)
  assert.equal(page.$('.rvw-describer').textContent, 'AI 生成 · claude-code/haiku')
  await page.openDetail(failed.reviewId)
  const note = page.$('.rvw-describer')
  assert.deepEqual([note.textContent, note.getAttribute('title')], ['模板描述', 'timeout'])
})

test('处理对话标题：去掉重复的 id 后缀，缺少标题返回空值供链接回退', async () => {
  const { sessionTitle } = await import('node:module').then((m) => m.createRequire(import.meta.url)('../client/src/page-detail.js'))
  assert.equal(sessionTitle('审核通过：Human Review：A4A-2187 面板入口状态点（qban6a6matpt13xc）', 'qban6a6matpt13xc'), '审核通过：Human Review：A4A-2187 面板入口状态点')
  assert.equal(sessionTitle('无后缀的标题', 'abc'), '无后缀的标题')
  assert.equal(sessionTitle(undefined, 'abc'), '')
  assert.equal(sessionTitle('   ', 'abc'), '')
  assert.equal(sessionTitle('原标题(abc)', 'abc'), '原标题')
  assert.equal(sessionTitle('（abc）', 'abc'), '')
})

for (const scenario of [
  { label: '当前标题优先于旧记录且三处一致', title: '旧记录标题', current: '当前真实对话标题（s-alpha）', name: '当前真实对话标题' },
  { label: '元数据缺失时保留记录标题', title: '记录标题（s-alpha）', name: '记录标题' },
  { label: '元数据空白时回退记录标题', title: '记录标题（s-alpha）', current: '   ', name: '记录标题' },
  { label: '无标题不显示 id', title: undefined },
  { label: '只有 id 后缀不显示 id', title: '（s-alpha）' },
  { label: '没有打开能力仍显示当前标题', title: '旧标题', current: '当前完整标题（s-alpha）', name: '当前完整标题', noOpener: true },
  { label: '没有标题且没有打开能力', noOpener: true },
  { label: '英文无标题提示', locale: en }
]) test('处理对话标题投影：' + scenario.label, options, async (t) => {
  const locale = scenario.locale || zh
  const page = await mountPage(t, { host: makeSessionHost({ titles: { 's-alpha': scenario.title } }), ...(scenario.noOpener ? { openSession: null } : {}), locale, sessionTitles: { 's-alpha': scenario.current } })
  const { reviewId } = await page.submit()
  await page.board.store.update('ws-alpha', reviewId, review => ({ ...review, rounds: review.rounds.map(round => ({ ...round, notify: { ok: true, created: false, sessionId: 's-alpha', title: scenario.title, at: round.submittedAt } })) }))
  await page.openDetail(reviewId)
  const side = page.$('.rvw-side [data-session=s-alpha]')
  const origin = page.$('.rvw-origin [data-session=s-alpha]')
  const history = page.$('.rvw-timeline [data-session=s-alpha]')
  const name = scenario.name || locale['session.untitled']
  for (const link of [side, origin, history]) {
    assert.equal(link.textContent, name, '三处入口使用同一标题规则，无标题不回退 id 或打开动作')
    assert.equal(link.title, scenario.name ? name + '（s-alpha）' : name, '有标题保留 id 提示，无标题不暴露 id')
    if (scenario.noOpener) {
      assert.equal(link.tagName, 'SPAN')
      assert.equal(link.classList.contains('rvw-link'), false, '不可打开时不伪装成可点击动作')
      assert.equal(link.hasAttribute('aria-label'), false)
    } else {
      assert.equal(link.getAttribute('aria-label'), name)
      await page.click(link)
    }
  }
  assert.deepEqual(page.opened, scenario.noOpener ? [] : ['s-alpha', 's-alpha', 's-alpha'], '每个动作都使用原始 id 而不是显示文字')
})

const BT = '`'
test('审核内容：总结常开、详细默认折叠；展开后按目录分组、超过 8 个文件折叠其余；风险最多展开 3 条；提交说明与总结重复不再显示；列表摘要取总结首句', options, async (t) => {
  const page = await mountPage(t)
  const files = Array.from({ length: 10 }, (_v, i) => '- ' + BT + (i < 6 ? 'src/auth/' : 'test/') + 'f' + i + '.js' + BT + '（+' + i + '/-1）：改了 ' + i)
  const content = ['## 总结', '登录跳转改为先校验会话。', '- 新增 **会话校验**', '', '## 详细', ...files, '', '## 风险', '- 甲', '- 乙', '- 丙', '- 丁', '- 戊'].join('\n')
  const { reviewId } = await page.submit({ title: 'rich', content, summary: '与总结无关的提交说明文字' })
  await page.openDetail(reviewId)
  const section = page.$('.rvw-content-section')
  assert.ok(section.textContent.includes('登录跳转改为先校验会话。') && section.querySelector('strong').textContent === '会话校验', '总结始终展开并按 Markdown 渲染')
  const bar = page.$('.rvw-cv-bar')
  assert.equal(bar.getAttribute('aria-expanded'), 'false')
  assert.equal(bar.textContent, '详细（10 项）')
  assert.equal(page.$$('.rvw-frow').length, 0, '详细默认折叠')
  assert.match(STYLES, /\.rvw-cv-bar\{[^}]*height:28px/)
  await page.click(bar)
  assert.equal(bar.getAttribute('aria-expanded'), 'true')
  assert.equal(page.$$('.rvw-frow').length, 8, '超过 8 个文件折叠其余')
  assert.deepEqual(page.$$('.rvw-fdir').map((n) => n.textContent), ['src/auth/', 'test/'])
  assert.equal(page.$('.rvw-fname').getAttribute('title'), 'src/auth/f0.js', '路径全文放 title')
  assert.equal(page.$('.rvw-fnote').textContent, '改了 0')
  const more = page.button('展开其余 2 项')
  assert.ok(more)
  await page.click(more)
  assert.equal(page.$$('.rvw-frow').length, 10)
  await page.click(page.button('收起'))
  assert.equal(page.$$('.rvw-frow').length, 8)
  const risks = page.$('.rvw-cv-risks')
  assert.equal(risks.querySelectorAll('li').length, 3, '风险最多展开 3 条')
  assert.ok(risks.classList.contains('wb-notice'))
  const riskMore = [...risks.querySelectorAll('button')].find((b) => b.textContent === '展开其余 2 项')
  await page.click(riskMore)
  assert.equal(page.$('.rvw-cv-risks').querySelectorAll('li').length, 5)
  assert.ok(page.$$('.rvw-main h2').some((n) => n.textContent === '提交说明'), '不重复时仍显示提交说明')
  // 提交说明与总结首句重复：不再显示
  const dup = await page.submit({ title: 'dup', content: '## 总结\n修复登录跳转并补充测试。\n## 详细\n- ' + BT + 'a/b.js' + BT + '：改了', summary: '修复登录跳转并补充测试', evidence: '' })
  await page.openDetail(dup.reviewId)
  assert.equal(page.$$('.rvw-main h2').some((n) => n.textContent === '提交说明'), false)
  const keep = await page.submit({ title: 'keep', content: '## 总结\n修复登录跳转并补充测试。', summary: '修复登录跳转并补充测试', evidence: '证据文字' })
  await page.openDetail(keep.reviewId)
  const sub = page.$$('.rvw-main section').find((n) => n.querySelector('h2').textContent === '提交说明')
  assert.ok(sub && sub.querySelector('details') && !sub.querySelector('p.rvw-text'), '重复时只保留证据，不再重复一遍说明')
  // 旧单：整段当总结，「路径：说明」行进详细
  const old = await page.submit({ title: 'old', content: '改了登录流程，具体见下。\nsrc/a.js：新增校验\n风险：没有测试', summary: '另一段说明' })
  await page.openDetail(old.reviewId)
  assert.equal(page.$('.rvw-cv-bar').textContent, '详细（1 项）')
  assert.ok(page.$('.rvw-cv-risks').textContent.includes('没有测试'))
  // 列表摘要取总结第一句
  await React.act(async () => page.routeStore.set({ route: { ...page.routeStore.get().route, name: 'list' } }))
  await page.settle()
  const rowOf = (name) => page.$$('.rvw-item').find((n) => n.querySelector('.rvw-item-name').textContent === name)
  assert.equal(rowOf('rich').querySelector('.rvw-item-desc').textContent, '登录跳转改为先校验会话。')
  assert.equal(rowOf('old').querySelector('.rvw-item-desc').textContent, '改了登录流程，具体见下。')
})

// ---- 模型设置 ------------------------------------------------------------------------------------------------------------

test('没选齐模型：保留权限列表与「去设置」提示；点按钮跳到插件设置，打不开时给出手动路径；选齐并回到窗口后恢复', options, async (t) => {
  const opened = []
  let result = true
  const page = await mountPage(t, { models: readyModels({ reviewer: null, session: null }), openSettings: () => { opened.push(1); return result } })
  assert.ok(page.$('.rvw-setup'))
  assert.ok(page.$('.rvw-content').firstElementChild.querySelector('.rvw-head'), 'normal page header is first, not a setup preface')
  assert.ok(page.$('.rvw-toolbar').compareDocumentPosition(page.$('.rvw-setup')) & window.Node.DOCUMENT_POSITION_FOLLOWING, 'notice follows title and tabs')
  assert.ok(page.$('[data-rvw-settings]'), 'existing supported settings action remains available')
  assert.equal(page.$('.rvw-setup select'), null, 'notice does not invent a model picker')
  assert.equal(page.$('.rvw-list'), null)
  assert.ok(page.$('.rvw-head'), '模型未就绪时仍保留权限申请入口')
  assert.deepEqual(page.$$('.rvw-setup-list li').map((n) => n.textContent), ['初审意见', '处理对话'])
  await page.click(page.button('去设置'))
  assert.equal(opened.length, 1)
  assert.equal(page.$('.rvw-setup [role=status]'), null)
  result = false
  await page.click(page.button('去设置'))
  assert.match(page.$('.rvw-setup [role=status]').textContent, /Workbench/)
  page.models.write({ reviewer: { provider: 'acme', model: 'small' }, session: { provider: 'acme', model: 'big' } })
  await page.fire('focus', window)
  await page.settle()
  assert.equal(page.$('.rvw-setup'), null)
  assert.ok(page.$('.rvw-head'))
})

test('设置页表单：每项三个选项框（提供商、模型、等级，来自宿主已配置的模型）；选好模型即保存并预选该模型的默认等级；缺的项标「未选择」', options, async (t) => {
  const page = await mountPage(t, { models: readyModels({ reviewer: null, describer: { provider: 'acme', model: 'big' } }) })
  const { ModelSettingsForm } = require('../client/src/models-view.js')
  const box = document.createElement('div')
  document.body.appendChild(box)
  const { createRoot } = require('react-dom/client')
  const root = createRoot(box)
  t.after(() => { try { root.unmount() } catch { /* 已卸载 */ } })
  await React.act(async () => root.render(React.createElement(ModelSettingsForm, { api: page.api, tBound: page.tBound, STYLES })))
  await page.settle()
  const rows = () => [...box.querySelectorAll('.rvw-model-row')]
  assert.deepEqual(rows().map((r) => r.getAttribute('data-slot')), ['reviewer', 'describer', 'session', 'gate'])
  assert.equal(rows()[0].getAttribute('data-missing'), 'true')
  assert.match(rows()[0].textContent, /未选择/)
  assert.equal(rows()[1].getAttribute('data-missing'), 'false')
  assert.equal(box.querySelectorAll('.rvw-model-row .wb-select').length, 12, '每项三个选项框')
  assert.equal(box.querySelector('input[type=text]'), null, '不是自由输入')
  const select = (row, label) => rows()[row].querySelector('[role=combobox][aria-label$="' + label + '"]')
  assert.deepEqual([0, 1, 2].map((i) => [select(i, '提供商') !== null, select(i, '模型') !== null, select(i, '思考等级') !== null]), [[true, true, true], [true, true, true], [true, true, true]])
  assert.equal(select(0, '模型').disabled || select(0, '模型').getAttribute('aria-disabled') === 'true', true, '没选提供商：模型不能选')
  assert.equal(select(0, '思考等级').disabled || select(0, '思考等级').getAttribute('aria-disabled') === 'true', true, '没选模型：等级不能选')
  assert.match(select(1, '思考等级').textContent, /模型默认/, '旧设置没有等级：显示模型默认')
  const choose = async (row, label, text) => {
    await page.click(select(row, label))
    const option = [...document.querySelectorAll('[role=option]')].find((o) => o.textContent.trim().startsWith(text))
    assert.ok(option, '选项 ' + text)
    await page.click(option)
  }
  await choose(0, '提供商', 'Acme')
  assert.equal(page.models.read().reviewer, null, '只选了提供商：不保存')
  await choose(0, '模型', 'Big')
  assert.deepEqual(page.models.read().reviewer, { provider: 'acme', model: 'big', reasoningEffort: 'medium' }, '选模型即保存，并预选它的默认等级')
  assert.match(select(0, '思考等级').textContent, /Medium/)
  await page.click(select(0, '思考等级'))
  assert.deepEqual([...document.querySelectorAll('[role=option]')].map((o) => o.textContent.trim().replace(/\s.*$/, '')), ['Low', 'Medium', 'High'], '只列该模型自己的等级')
  await page.click([...document.querySelectorAll('[role=option]')].find((o) => o.textContent.trim().startsWith('High')))
  assert.deepEqual(page.models.read().reviewer, { provider: 'acme', model: 'big', reasoningEffort: 'high' })
  await choose(0, '提供商', 'Zeta')
  await choose(0, '模型', 'z1')
  assert.deepEqual(page.models.read().reviewer, { provider: 'zeta', model: 'z1' }, '没有等级的模型：保存时不带等级')
  assert.equal(select(0, '思考等级').disabled || select(0, '思考等级').getAttribute('aria-disabled') === 'true', true, '没有等级的模型：等级选择禁用')
  assert.equal(rows()[0].getAttribute('data-missing'), 'false')
  const saved = await page.api.setModels({ settings: { session: { provider: 'acme', model: 'small', reasoningEffort: 'high' } } })
  assert.equal(saved.ok, true)
  assert.deepEqual(page.models.read().session, { provider: 'acme', model: 'small', reasoningEffort: 'high' })
  const refused = await page.api.setModels({ settings: { session: { provider: 'acme', model: 'small', reasoningEffort: 'medium' } } })
  assert.equal(refused.ok, false)
  assert.deepEqual(page.models.read().session, { provider: 'acme', model: 'small', reasoningEffort: 'high' }, '被拒绝的保存不改设置')
})
