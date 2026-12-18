// Isolated generated-bundle Chromium proof. No server, profile, credentials or real settings writes.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright'
const require = createRequire(import.meta.url)
const output = resolve(process.argv[2] || '../../docs/todolist-assets/a4a-2225')
mkdirSync(output, { recursive: true })
const libs = Object.entries({ react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' }).map(([id, name]) => {
 const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'))
 return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder, 'cjs', name + '.production.js'), 'utf8') + '\n}'
})
const current = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
const baseline = execFileSync('git', ['show', '984f53500:plugins/review/client.js'], { encoding: 'utf8', maxBuffer: 2e6 })
const needle = `return load("entry", '');`
const expose = bundle => { assert.ok(bundle.includes(needle)); return bundle.replace(needle, 'return {entry:load("entry",""), css:load("styles",""), zh:load("i18n","").zh, models:load("models-view",""), list:load("page-list",""), popup:load("popup-view","")};') }
const browser = await chromium.launch({ headless: true, args: ['--password-store=basic', '--use-mock-keychain', '--disable-background-networking'] })
try {
 for (const [width, height, theme] of [[1440, 1050, 'light'], [1440, 1050, 'dark'], [768, 1100, 'light'], [768, 1100, 'dark'], [390, 1100, 'light'], [390, 1100, 'dark']]) {
  for (const phase of ['baseline', 'after']) {
   const context = await browser.newContext({ viewport: { width, height }, colorScheme: theme })
   await context.route('**/*', route => route.abort())
   const page = await context.newPage(); const errors = []; page.on('pageerror', error => errors.push(error.message))
   await page.setContent('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main id="settings"></main><section id="list" class="rvw-page"></section><section id="popup"></section></body></html>')
   const dark = theme === 'dark'
   await page.addStyleTag({ content: ':root{--dsw-alias-label-primary:' + (dark ? '#f0f1f4' : '#1f2329') + ';--dsw-alias-label-secondary:' + (dark ? '#c3cad4' : '#515761') + ';--dsw-alias-label-tertiary:' + (dark ? '#a1aab6' : '#6a727f') + ';--dsw-alias-bg-base:' + (dark ? '#20242b' : '#ffffff') + ';--dsw-alias-bg-layer-1:' + (dark ? '#292e37' : '#f6f7f8') + ';--dsw-alias-border-l1:' + (dark ? '#4b5563' : '#d2d6dc') + ';--dsw-alias-border-l2:' + (dark ? '#596474' : '#e4e7eb') + ';--dsw-alias-state-success-primary:#248a46;--dsw-alias-state-warn-primary:#c49c17;--dsw-alias-state-error-primary:#df4249;--dsw-alias-state-business-primary:#397be7;--dsw-alias-interactive-bg-hover:' + (dark ? '#353e4c' : '#edf1f5') + '}body{margin:0;font:14px system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}#settings{padding:24px;max-width:760px}#list{padding:16px;box-sizing:border-box;height:auto}.rvw-popup{position:relative!important;inset:auto!important;margin:16px!important;transform:none!important}#popup{min-height:200px}' })
   await page.addScriptTag({ content: 'const modules={' + libs.join(',') + '};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports)}return cache[id].exports};window.__ModuleLoader__={load(m){window.fixture=m.factory(window.fixtureRequire)}};' })
   await page.addScriptTag({ content: expose(phase === 'baseline' ? baseline : current) })
   await page.addStyleTag({ content: await page.evaluate(() => window.fixture.css) })
   await page.evaluate(async phase => {
    const React = window.fixtureRequire('react'), h = React.createElement, render = window.fixtureRequire('react-dom/client').createRoot
    const t = key => window.fixture.zh[key] || key
    const provider = { id: 'p', name: 'Example provider', models: [{ id: 'm', name: 'Example model', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }] }
    const route = { provider: 'p', model: 'm', reasoningEffort: 'high' }
    const settings = { reviewer: route, describer: route, session: route, gate: route }
    const policy = { threshold: 'high', modelConcurrency: 3, revision: 'a'.repeat(64), source: 'owner', version: 1, writable: true, blocked: false, gateConfigured: true }
    window.policy = policy; window.writes = []; window.failSave = false
    const api = {
     getModels: async () => ({ ok: true, value: { settings, providers: [provider], catalogAvailable: true, optional: ['gate'], missing: [] } }),
     setModels: async input => { Object.assign(settings, input.settings); return api.getModels() },
     getRiskPolicy: async () => ({ ok: true, value: { ...policy } }),
     setRiskPolicy: async input => { window.writes.push(input); if (window.failSave) return { ok: false, error: { code: 'CONFLICT', message: '设置已变更，请重新读取' } }; Object.assign(policy, input, { revision: 'b'.repeat(64) }); return { ok: true, value: { ...policy } } },
     getScan: async () => ({ ok: true, value: { enabled: false } }),
    }
    render(document.getElementById('settings')).render(h(window.fixture.models.ModelSettingsForm, { api, tBound: t }))
    const levels = phase === 'baseline' ? ['normal', 'high'] : ['low', 'medium', 'high', 'critical']
    const stamp = new Date().toISOString()
    const rows = levels.map((level, i) => ({ id: 'risk' + i, workspaceId: 'w', workspace: { id: 'w', title: '隔离夹具' }, type: 'confirmation', title: t('risk.' + level) + '操作', status: 'pending', updatedAt: stamp, round: 1, contentRevision: String(i).repeat(64), risk: { level, tags: [] }, summary: '仅用于本地颜色与布局验证。' }))
    api.listReviews = async () => ({ ok: true, value: { reviews: rows, workspaces: [{ id: 'w', title: '隔离夹具' }], counts: { pending: rows.length } } })
    render(document.getElementById('list')).render(h(window.fixture.list.ListView, { api, t, scoped: true, nav: {}, view: { status: 'pending' }, setView() {} }))
    const roots = levels.map((level, i) => { const node = document.createElement('div'); document.getElementById('popup').appendChild(node); return render(node) })
    levels.forEach((level, i) => { const row = rows[i], round = { risk: row.risk, content: row.summary, action: {} }; const popupApi = { getReview: async () => ({ ok: true, value: { review: { ...row, rounds: [round] } } }) }; roots[i].render(h(window.fixture.popup.PopupCard, { queue: {}, snapshot: { current: row, phase: 'visible', queue: [], stale: false, busy: false }, api: popupApi, t, refresh() {} })) })
   }, phase)
   await page.locator('[data-slot=session] [role=combobox]').first().waitFor()
   if (phase === 'after') {
    await page.waitForFunction(() => document.querySelector('[role=combobox][aria-label="模型并发上限"]')?.textContent === '3')
    assert.equal(await page.locator('[data-slot=gate] [role=combobox]').count(), 3)
    assert.equal(await page.getByRole('combobox', { name: '模型并发上限', exact: true }).textContent(), '3')
    await page.getByRole('combobox', { name: '人工审核阈值', exact: true }).click()
    assert.equal(await page.locator('[role=option] .rvw-risk').count(), 4)
    const colors = await page.locator('[role=option] .rvw-risk').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color))
    assert.equal(new Set(colors).size, 4)
    await page.screenshot({ path: join(output, phase + '-threshold-options-' + width + '-' + theme + '.png'), fullPage: false })
    if (await page.getByRole('option', { name: '中风险', exact: true }).count() === 0) await page.getByRole('combobox', { name: '人工审核阈值', exact: true }).click()
    await page.getByRole('option', { name: '中风险', exact: true }).click()
    await page.getByRole('combobox', { name: '模型并发上限', exact: true }).click()
    await page.getByRole('option', { name: '5', exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.writes.map(({ expectedRevision, ...fields }) => fields)), [{ threshold: 'medium' }, { modelConcurrency: 5 }])
    const before = await page.locator('[data-slot=reviewer]').boundingBox()
    await page.evaluate(() => window.failSave = true)
    await page.getByRole('combobox', { name: '人工审核阈值', exact: true }).click()
    await page.getByRole('option', { name: '极高风险', exact: true }).click()
    await page.getByText('设置已变更，请重新读取', { exact: false }).waitFor()
    assert.equal((await page.locator('[data-slot=reviewer]').boundingBox()).y, before.y)
    const shieldColors = await page.locator('.rvw-popup-risk-icon').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).color))
    assert.equal(new Set(shieldColors).size, 4)
    for (const level of ['low', 'medium', 'high', 'critical']) assert.equal(await page.locator('.rvw-popup-head[data-popup-risk-tone=' + level + ']').count(), 1)
   }
   assert.deepEqual(errors, [])
   assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
   await page.screenshot({ path: join(output, phase + '-settings-risk-' + width + '-' + theme + '.png'), fullPage: true })
   console.log(JSON.stringify({ phase, width, height, theme, bundle: true, errors, passed: true }))
   await context.close()
  }
 }
} finally { await browser.close() }
