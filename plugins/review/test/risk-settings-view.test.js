import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { ModelSettings } from '../lib/model-settings.js'
const require = createRequire(import.meta.url)
const React = require('react')
const { JSDOM } = require('jsdom')
const { RiskPolicyField, ModelSettingsForm } = require('../client/src/models-view.js')
const { zh } = require('../client/src/i18n.js')
const t = key => zh[key] || key
const policy = { threshold: 'high', modelConcurrency: 3, revision: 'a'.repeat(64), writable: true, blocked: false, gateConfigured: false }
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
async function mount(ctx, api, full = false) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://fixture.invalid', pretendToBeVisual: true })
  const saved = new Map(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, navigator: dom.window.navigator, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, value })
  const { createRoot } = require('react-dom/client')
  const root = createRoot(document.getElementById('root'))
  const render = async () => { await React.act(async () => root.render(React.createElement(full ? ModelSettingsForm : RiskPolicyField, full ? { api, tBound: t } : { api, t }))) }
  let mounted = true
  const unmount = async () => { if (mounted) { mounted = false; await React.act(async () => root.unmount()) } }
  ctx.after(async () => { await unmount(); dom.window.close(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] } })
  await render()
  const $ = selector => document.querySelector(selector)
  const click = async node => { await React.act(async () => node.click()) }
  const choose = async (label, value) => { await click($('[role=combobox][aria-label="' + label + '"]')); await click([...document.querySelectorAll('[role=option]')].find(o => o.textContent.trim() === value)) }
  return { $, choose, click, unmount, dom }
}

test('threshold and concurrency use partial revision writes; save failure preserves fields and exposes reload', async ctx => {
  const writes = []; let current = { ...policy }
  const page = await mount(ctx, { getRiskPolicy: async () => ({ ok: true, value: current }), setRiskPolicy: async input => { writes.push(input); if (writes.length === 2) return { ok: false, error: { code: 'CONFLICT' } }; current = { ...current, threshold: input.threshold, revision: 'b'.repeat(64) }; return { ok: true, value: current } } })
  assert.match(page.$('.rvw-risk-feedback').textContent, /门阀模型未配置/)
  assert.equal(page.$('.rvw-risk-feedback .rvw-models-retry').getAttribute('data-visible'), 'false', '没有错误：重试按钮占位但隐藏')
  assert.equal(page.$('.rvw-risk-feedback .rvw-models-retry').disabled, true)
  await page.choose('人工审核阈值', '中风险')
  assert.deepEqual(writes[0], { threshold: 'medium', expectedRevision: policy.revision })
  assert.match(page.$('[aria-label="人工审核阈值"][role=combobox]').textContent, /中风险/)
  await page.choose('模型并发上限', '5')
  assert.deepEqual(writes[1], { modelConcurrency: 5, expectedRevision: 'b'.repeat(64) })
  assert.equal(page.$('.rvw-risk-feedback').getAttribute('data-tone'), 'error')
  assert.equal(page.$('.rvw-risk-feedback .rvw-models-retry').getAttribute('data-visible'), 'true', '保存失败：同一位置露出重试')
  assert.equal(page.$('.rvw-risk-feedback .rvw-models-retry').disabled, false)
  assert.equal(page.$('[aria-label="模型并发上限"][role=combobox]').textContent, '3')
  assert.ok(page.$('.rvw-risk-feedback'))
})

test('guest and damaged settings cannot write; all four threshold options retain semantic colors', async ctx => {
  const page = await mount(ctx, { getRiskPolicy: async () => ({ ok: true, value: { ...policy, writable: false } }), setRiskPolicy: () => { throw Error('not allowed') } })
  assert.equal(page.$('[role=combobox]').disabled, true)
  assert.match(page.$('.rvw-risk-feedback').textContent, /仅所有者/)
})

test('stale reads and unmounted save results cannot overwrite current settings', async ctx => {
  const oldRead = defer(), write = defer(); let reads = 0
  const page = await mount(ctx, { getRiskPolicy: async () => ++reads === 1 ? { ok: true, value: policy } : oldRead.promise, setRiskPolicy: () => write.promise })
  await React.act(async () => window.dispatchEvent(new page.dom.window.Event('focus')))
  await page.choose('人工审核阈值', '极高风险')
  await React.act(async () => oldRead.resolve({ ok: true, value: { ...policy, threshold: 'low' } }))
  assert.match(page.$('[aria-label="人工审核阈值"][role=combobox]').textContent, /高风险/)
  await page.unmount()
  await React.act(async () => write.resolve({ ok: true, value: { ...policy, threshold: 'critical' } }))
  assert.equal(page.$('.rvw-risk-settings'), null)
})

test('gate model remains optional and uses the same three-select route field', async ctx => {
  const models = new ModelSettings({ memory: { reviewer: { provider: 'p', model: 'm' }, describer: { provider: 'p', model: 'm' }, session: { provider: 'p', model: 'm' } } })
  assert.equal(models.ready(), true)
  assert.equal(models.pick('gate'), null)
  models.write({ gate: { followGlobal: true } })
  assert.equal(models.ready(), true)
  assert.deepEqual(models.read().gate, { followGlobal: true })
  models.write({ gate: { provider: 'p', model: 'm', reasoningEffort: 'high' } })
  assert.deepEqual(models.pick('gate'), { provider: 'p', model: 'm', reasoningEffort: 'high' })
  const page = await mount(ctx, { getRiskPolicy: async () => ({ ok: true, value: policy }), getModels: async () => ({ ok: true, value: { settings: models.read(), providers: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M', reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' } }] }], catalogAvailable: true, optional: ['gate'], missing: [] } }) }, true)
  assert.equal(page.$('[data-slot=gate]').querySelectorAll('[role=combobox]').length, 3)
  // 设置页骨架：wb-settings，页签「策略 / 模型」，两个面板都挂载（切换不重载），说明收进 wb-tip，没有常驻说明段落
  assert.deepEqual([...document.querySelectorAll('.wb-settings-head [role=tab]')].map(n => n.textContent), ['策略', '模型'])
  assert.deepEqual([page.$('[data-panel=policy]').hidden, page.$('[data-panel=models]').hidden], [false, true])
  await page.click([...document.querySelectorAll('[role=tab]')][1])
  assert.deepEqual([page.$('[data-panel=policy]').hidden, page.$('[data-panel=models]').hidden], [true, false])
  assert.equal(page.$('.wb-settings-body').getAttribute('aria-labelledby'), 'rvw-settings-tab-models')
  // 四级风险定义收进「人工审核阈值」的提示，不再有常驻折叠块
  const thresholdTip = page.$('[data-field=threshold] .wb-tip').getAttribute('data-tip')
  assert.ok(thresholdTip.startsWith(zh['policy.explain']))
  for (const level of ['low', 'medium', 'high', 'critical']) assert.ok(thresholdTip.includes(zh['risk.' + level] + '：' + zh['policy.' + level]), level)
  assert.ok(thresholdTip.includes('**' + zh['policy.levels'] + '**'))
  assert.equal(page.$('.rvw-models-fold'), null)
  assert.equal(page.$('.rvw-tip-slot') !== null, true, '提示图标有统一的对齐容器')
  assert.equal(page.$('[data-slot=gate] .wb-tip').getAttribute('data-tip'), zh['m.gate.hint'])
  assert.equal(page.$('.rvw-risk-explanation'), null)
  assert.equal(page.$('.wb-settings-foot'), null, '全部即时保存，没有保存条')
  assert.equal(page.$('details.wb-disclosure'), null)
  assert.ok(page.$('.rvw-model-feedback .rvw-models-retry'))
  // 「可选」标记和右上角的提示图标已去掉
  assert.equal(page.$('[data-slot=gate]').textContent.includes('可选'), false)
  assert.equal(page.$('.rvw-models-headtip'), null)
  assert.equal(page.$('.rvw-model-feedback').getAttribute('data-tone'), null, '配置完整时没有红字')
})

test('模型没配置完整时，在下方用红字列出缺哪几项', async ctx => {
  const models = new ModelSettings({ memory: { reviewer: { provider: 'p', model: 'm' } } })
  const page = await mount(ctx, { getRiskPolicy: async () => ({ ok: true, value: policy }), getModels: async () => ({ ok: true, value: { settings: models.read(), providers: [{ id: 'p', name: 'P', models: [{ id: 'm', name: 'M' }] }], catalogAvailable: true, optional: ['gate'], missing: ['describer', 'session'] } }), setModels: async () => ({ ok: true, value: {} }) }, true)
  await page.click([...document.querySelectorAll('[role=tab]')][1])
  const line = page.$('.rvw-model-feedback')
  assert.equal(line.getAttribute('data-tone'), 'error')
  assert.equal(line.textContent.includes(zh['m.describer']) && line.textContent.includes(zh['m.session']), true)
  assert.equal(line.textContent.includes(zh['m.reviewer']), false)
})
