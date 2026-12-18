import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const React = require('react'), { JSDOM } = require('jsdom')
const { DetailView } = require('../client/src/page-detail.js')
const { ListView } = require('../client/src/page-list.js')
const { zh, en } = require('../client/src/i18n.js')
const stamp = '2026-11-23T00:00:00Z', revision = 'a'.repeat(64)

async function fixture(ctx, { status = 'pending', manualReason = 'gate-manual' } = {}) {
  const dom = new JSDOM('<div id=detail></div><div id=list></div>', { url: 'http://fixture.invalid', pretendToBeVisual: true })
  const saved = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]))
  for (const [k, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, k, { value, configurable: true })
  const ai = status === 'ai_approved'
  const round = { n: 1, submittedAt: stamp, content: '核对动作范围。', summary: '状态回归', risk: { level: 'low', tags: [] }, manualReason, decisions: status === 'pending' ? [] : [{ decision: 'approved', by: { kind: ai ? 'system' : 'user' }, authority: ai ? 'risk-policy' : undefined, at: stamp, comment: '通过' }], executions: [] }
  const review = { id: 'review', workspaceId: 'w', title: '状态回归', type: 'confirmation', status, round: 1, contentRevision: revision, updatedAt: stamp, source: { kind: 'ai' }, reviewAssignment: 'human', gateState: manualReason === 'gate-manual' ? 'manual' : 'decided', rounds: [round] }
  const workspace = { id: 'w', title: 'Fixture' }, calls = []
  let view = { status: 'all' }
  const api = { getReview: async () => ({ ok: true, value: { review, workspace, sessions: {} } }), listReviews: async () => ({ ok: true, value: { reviews: [{ ...review, workspace, risk: round.risk, manualReason }], workspaces: [workspace], counts: { [status]: 1 } } }), getScan: async () => ({ ok: true, value: { enabled: false } }), decide: async input => { calls.push(input); return { ok: true, value: {} } } }
  const { createRoot } = require('react-dom/client')
  const roots = [createRoot(document.getElementById('detail')), createRoot(document.getElementById('list'))]
  const t = key => zh[key] || key
  function List() { const [current, setCurrent] = React.useState(view); return React.createElement(ListView, { api, t, nav: {}, scoped: true, view: current, setView: update => { view = { ...current, ...update }; setCurrent(view) } }) }
  await React.act(async () => { roots[0].render(React.createElement(DetailView, { api, t, workspaceId: 'w', reviewId: review.id, nav: { list() {} } })); roots[1].render(React.createElement(List)) })
  ctx.after(async () => { await React.act(async () => roots.forEach(root => root.unmount())); dom.window.close(); for (const [k, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, k, descriptor); else delete globalThis[k] } })
  for (let i = 0; i < 100 && !document.querySelector('.rvw-decide, .rvw-status'); i++) await React.act(async () => new Promise(resolve => setTimeout(resolve, 10)))
  return { calls, view: () => view, $: selector => document.querySelector(selector), click: async node => { assert.ok(node); await React.act(async () => node.click()) }, button: text => [...document.querySelectorAll('#detail button')].find(b => b.textContent.trim() === text) }
}

for (const manualReason of ['gate-manual', 'gate-unavailable', 'gate-model-not-configured']) {
  for (const [decision, skip] of [['approved', false], ['rejected', false], ['rejected', true]]) {
    test(manualReason + ' stays low-risk pending and supports human ' + decision + ' skip=' + skip, async ctx => {
      const f = await fixture(ctx, { manualReason })
      assert.equal(f.$('[data-ai-review]'), null)
      assert.ok(f.$('[data-manual-reason="' + manualReason + '"]'))
      assert.ok(f.$('.rvw-risk-low'))
      assert.deepEqual(f.calls, [])
      if (skip) await f.click(f.$('#detail input[type=checkbox]'))
      await f.click(f.button(decision === 'approved' ? '通过' : '驳回'))
      assert.equal(f.calls.length, 1)
      assert.equal(f.calls[0].decision, decision)
      assert.equal(f.calls[0].expectedRevision, revision)
      assert.equal(f.calls[0].rework, decision === 'rejected' ? (skip ? 'none' : 'auto') : undefined)
    })
  }
}

for (const status of ['ai_approved', 'approved']) {
  test(status + ' has its own tab/count and positive status without human decision controls', async ctx => {
    const f = await fixture(ctx, { status, manualReason: null })
    assert.equal(f.$('.rvw-decide'), null)
    assert.equal(f.$('.rvw-status').dataset.tone, 'good')
    assert.equal(f.$('.rvw-status-text').textContent, zh['status.' + status])
    assert.match(f.$('.rvw-item-status').textContent, new RegExp(zh['status.' + status]))
    assert.ok(f.$('.rvw-item-status .wb-tag-success'))
    assert.match(f.$('[data-tab=all]').textContent, /1/)
    assert.match(f.$('[data-tab=' + status + ']').textContent, /1/)
    await f.click(f.$('[data-tab=' + status + ']'))
    assert.equal(f.view().status, status)
    assert.ok(f.$('.rvw-item'))
    await f.click(f.$('[data-tab=' + (status === 'approved' ? 'ai_approved' : 'approved') + ']'))
    assert.equal(f.$('.rvw-item'), null)
    assert.deepEqual(f.calls, [])
    if (status === 'ai_approved') assert.match(f.$('#detail').textContent, /AI 门阀 · 通过/)
  })
}

test('bilingual policy copy describes approval-only AI and pending human fallback', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const locale of [zh, en]) {
    assert.ok(locale['tab.ai_approved'] && locale['status.ai_approved'])
    assert.doesNotMatch(locale['policy.explain'], /approves or rejects|决定通过或驳回/)
    assert.doesNotMatch(locale['policy.noGate'], /without automatic handoff|不会自动转为人工/)
  }
})
