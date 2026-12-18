// Isolated generated-bundle Chromium proof. No server, profile, credentials or real settings writes.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { summarize, detail } from '../lib/model.js'
const require = createRequire(import.meta.url)
const output = resolve(process.argv[2] || '../../docs/todolist-assets/a4a-2225/misclassification')
mkdirSync(output, { recursive: true })
const libs = Object.entries({ react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' }).map(([id, name]) => {
 const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'))
 return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder, 'cjs', name + '.production.js'), 'utf8') + '\n}'
})
const current = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const baseline = execFileSync('git', ['show', '59380376e:plugins/review/client.js'], { encoding: 'utf8', maxBuffer: 2e6 })
const needle = `return load("entry", '');`
const expose = bundle => { assert.ok(bundle.includes(needle)); return bundle.replace(needle, 'return {entry:load("entry",""), css:load("styles",""), zh:load("i18n","").zh, models:load("models-view",""), list:load("page-list",""), popup:load("popup-view",""), detail:load("page-detail","")};') }

const browser = await chromium.launch({ headless: true, args: ['--password-store=basic', '--use-mock-keychain', '--disable-background-networking'] })
try {
 for (const [name, type, title, level, manualReason] of [
  ['scan-commit', 'commit', '未提交改动：95 项', 'low', 'unsupported-action-shape'],
  ['issue-progress', 'issue_mark', 'A4A-2225：同步九项已验证工程，仅留使用反馈', 'low', 'gate-model-not-configured'],
 ]) for (const [width, theme] of [[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']]) for (const phase of ['baseline', 'after']) {
  const context = await browser.newContext({ viewport: { width, height: 1050 }, colorScheme: theme })
  await context.route('**/*', route => route.abort())
  const page = await context.newPage(), errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><section id="list" class="rvw-page"></section><section id="popup"></section><section id="detail" class="rvw-page"></section></body></html>')
  const dark = theme === 'dark'
  await page.addStyleTag({ content: ':root{--dsw-alias-label-primary:' + (dark ? '#f0f1f4' : '#1f2329') + ';--dsw-alias-label-secondary:' + (dark ? '#c3cad4' : '#515761') + ';--dsw-alias-label-tertiary:' + (dark ? '#a1aab6' : '#6a727f') + ';--dsw-alias-bg-base:' + (dark ? '#20242b' : '#ffffff') + ';--dsw-alias-bg-layer-1:' + (dark ? '#292e37' : '#f6f7f8') + ';--dsw-alias-border-l1:' + (dark ? '#4b5563' : '#d2d6dc') + ';--dsw-alias-border-l2:' + (dark ? '#596474' : '#e4e7eb') + ';--dsw-alias-state-success-primary:#248a46;--dsw-alias-state-warn-primary:#c49c17;--dsw-alias-state-error-primary:#df4249;--dsw-alias-state-business-primary:#397be7;--dsw-alias-interactive-bg-hover:' + (dark ? '#353e4c' : '#edf1f5') + '}body{margin:0;font:14px system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}#list,#detail{height:auto;padding:16px;box-sizing:border-box}.rvw-popup{position:relative!important;inset:auto!important;margin:16px!important;transform:none!important}.rvw-detail{max-width:100%;overflow:hidden}' })
  await page.addScriptTag({ content: 'const modules={' + libs.join(',') + '};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports)}return cache[id].exports};window.__ModuleLoader__={load(m){window.fixture=m.factory(window.fixtureRequire)}};' })
  await page.addScriptTag({ content: expose(phase === 'baseline' ? baseline : current) })
  await page.addStyleTag({ content: await page.evaluate(() => window.fixture.css) })
  const stamp = '2026-11-23T02:25:00+08:00'
  const content = type === 'commit' ? '工作区有 95 项未提交改动（已跟踪 55，未跟踪 40）。扫描发现，尚未提交。' : '核对原描述哈希及状态身份后仅勾九工程项，独立读回9勾1空，状态和评论保持并回报。'
  const action = type === 'commit' ? { description: '通过后由 AI 检查这些改动，按改动内容拟定提交信息并执行 git commit，完成后回报提交 sha；不在审核前写入任何提交。' } : { description: '核对原描述哈希及状态身份后，仅同步九项已验证工程；状态和评论保持。', params: { issue: 'A4A-2225', operation: 'checklist', checkedItems: ['工程验证1', '工程验证2'] } }
  const stored = { format: 'workbench-review@1', id: 'fixture-review', workspaceId: 'w', title, type, status: 'pending', round: 1, source: { kind: 'scan' }, createdAt: stamp, updatedAt: stamp, rounds: [{ n: 1, risk: { level: 'high', tags: [], reasons: ['unknown-or-unbounded-scope'] }, content, summary: content, evidence: '', action, submittedAt: stamp, decisions: [], executions: [], initialReview: null, origin: null, ...(type === 'issue_mark' ? { gate: { decision: 'manual', reason: 'gate-model-not-configured', riskLevel: 'low', route: null } } : {}) }] }
  const hostDetail = detail(stored), hostSummary = summarize(stored)
  assert.equal(hostSummary.risk.level, level)
  assert.equal(hostDetail.rounds[0].risk.level, level)
  assert.equal(hostSummary.manualReason, manualReason)
  assert.equal(hostDetail.rounds[0].manualReason, manualReason)
  const host = { detail: hostDetail, summary: hostSummary }
  await page.evaluate(({ phase, type, title, level, manualReason, host }) => {
   const React = window.fixtureRequire('react'), h = React.createElement, render = window.fixtureRequire('react-dom/client').createRoot
   const t = (key, params) => String(window.fixture.zh[key] || key).replace(/\{(\w+)\}/g, (_, name) => params?.[name] ?? '')
   const stamp = '2026-11-23T02:25:00+08:00', risk = { level: phase === 'baseline' ? 'high' : level, tags: [], hardManual: true }
   const summary = type === 'commit' ? '工作区有 95 项未提交改动（已跟踪 55，未跟踪 40）。扫描发现，尚未提交。' : '核对原描述哈希及状态身份后仅勾九工程项，独立读回9勾1空，状态和评论保持并回报。'
   const action = { description: type === 'commit' ? '通过后由 AI 检查这些改动，按改动内容拟定提交信息并执行 git commit，完成后回报提交 sha；不在审核前写入任何提交。' : '核对原描述哈希及状态身份后，仅同步九项已验证工程；状态和评论保持。' }
   const round = { n: 1, risk, manualReason: phase === 'after' ? manualReason : null, content: summary, summary, evidence: '', action, submittedAt: stamp, decisions: [], executions: [], initialReview: null, origin: null }
   let review = { id: 'fixture-review', workspaceId: 'w', workspace: { id: 'w', title: 'workbench' }, title, type, status: 'pending', round: 1, contentRevision: 'a'.repeat(64), source: { kind: 'scan' }, updatedAt: stamp, createdAt: stamp, risk, manualReason: round.manualReason, summary, content: summary, rounds: [round] }
   if (phase === 'after') review = { ...host.detail, workspace: { id: 'w', title: 'workbench' }, risk: host.summary.risk, manualReason: host.summary.manualReason, summary: host.summary.summary, content: host.summary.content };
   const listRow = phase === 'after' ? { ...host.summary, workspace: review.workspace } : review;
   window.review = review; window.writes = []
   const api = { getReview: async () => ({ ok: true, value: { review, workspace: review.workspace, sessions: {} } }), listReviews: async () => ({ ok: true, value: { reviews: [listRow], workspaces: [review.workspace], counts: { pending: 1 } } }), getScan: async () => ({ ok: true, value: { enabled: false } }), decide: async () => { window.writes.push('decide'); return { ok: false, error: { code: 'FORBIDDEN' } } } }
   render(document.getElementById('list')).render(h(window.fixture.list.ListView, { api, t, scoped: true, nav: {}, view: { status: 'pending' }, setView() {} }))
   render(document.getElementById('popup')).render(h(window.fixture.popup.PopupCard, { queue: {}, snapshot: { current: review, phase: 'visible', queue: [], stale: false, busy: false }, api, t, refresh() {} }))
   render(document.getElementById('detail')).render(h(window.fixture.detail.DetailView, { api, t, workspaceId: 'w', reviewId: review.id, nav: { list() {} } }))
  }, { phase, type, title, level, manualReason, host })
  await page.locator('.rvw-popup-summary').waitFor()
  await page.locator('.rvw-decide').waitFor()
  if (phase === 'after') {
   assert.equal(await page.locator('.rvw-popup-head').getAttribute('data-popup-risk'), level)
   const expected = manualReason === 'gate-model-not-configured' ? '审核门阀模型未配置' : '动作范围待核实'
   assert.ok((await page.locator('.rvw-popup-body').textContent()).includes(expected))
   assert.ok((await page.locator('.rvw-decide-hint').last().textContent()).includes(expected))
   assert.ok((await page.locator('.rvw-item-meta').textContent()).includes(expected))
   assert.equal((await page.locator('.rvw-popup-body').textContent()).includes('高风险'), false)
   assert.equal((await page.locator('.rvw-decide').textContent()).includes('高风险'), false)
   assert.equal(await page.evaluate(() => window.review.status), 'pending')
   assert.deepEqual(await page.evaluate(() => window.writes), [])
  }
  assert.deepEqual(errors, [])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: join(output, phase + '-' + name + '-' + width + '-' + theme + '.png'), fullPage: true })
  console.log(JSON.stringify({ phase, name, width, theme, bundle: true, pending: true, passed: true }))
  await context.close()
 }
} finally { await browser.close() }
