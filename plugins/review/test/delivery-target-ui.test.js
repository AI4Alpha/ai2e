import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { PopupCard } = require('../client/src/popup-view.js');
const { DetailView, relatedSessions, sessionTitle } = require('../client/src/page-detail.js');
const { zh, en } = require('../client/src/i18n.js');
const t = (key, args) => String(zh[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => args?.[name] ?? '');
const stamp = '2026-11-23T08:00:00Z';
function review(overrides = {}) {
  return { id: 'review', title: '审核投递目标', workspaceId: 'w', workspace: { id: 'w', title: 'Fixture' }, type: 'confirmation', status: 'pending', contentRevision: 'a'.repeat(64), round: 1, updatedAt: stamp,
    rounds: [{ n: 1, submittedAt: stamp, content: '确认处理范围', summary: '只读预览目标', risk: { level: 'low' }, decisions: [], executions: [] }], ...overrides };
}
async function mount(ctx, value, detail = false, extra = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://fixture.invalid', pretendToBeVisual: true });
  const saved = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, content] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) Object.defineProperty(globalThis, key, { configurable: true, value: content });
  const opened = [], calls = [];
  const api = { getReview: async () => ({ ok: true, value: { review: value, workspace: value.workspace, ...extra } }), listReviews: async () => ({ ok: true, value: { reviews: [] } }), decide: async input => { calls.push(input); return { ok: false, error: { code: 'UNAVAILABLE' } }; } };
  const openSession = id => { opened.push(id); return true; };
  const root = require('react-dom/client').createRoot(document.getElementById('root'));
  await React.act(async () => root.render(detail ? React.createElement(DetailView, { api, t, workspaceId: 'w', reviewId: 'review', nav: { list() {} }, openSession }) : React.createElement(PopupCard, { queue: { decideStart: () => ({}), decideFailure() {}, isCurrent: () => true, dismiss() {} }, snapshot: { current: value, phase: 'visible', queue: [] }, api, t, refresh() {}, openSession })));
  ctx.after(async () => { await React.act(async () => root.unmount()); dom.window.close(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { opened, calls, $: selector => document.querySelector(selector), text: () => document.body.textContent, button: text => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text), click: async node => { assert.ok(node); await React.act(async () => node.click()); } };
}

test('existing target displays the current title and only navigates through the supplied public port', async ctx => {
  const f = await mount(ctx, review({ deliveryTarget: { kind: 'existing', sessionId: 'origin', title: '旧标题' } }), false, { sessions: { origin: true }, sessionTitles: { origin: '改名后的当前标题' } });
  assert.equal(f.$('[data-delivery-target]').textContent, '处理对话改名后的当前标题');
  await f.click(f.button('改名后的当前标题')); assert.deepEqual(f.opened, ['origin']); assert.deepEqual(f.calls, []);
  await f.click(f.button('通过')); assert.match(f.$('[data-delivery-target]').textContent, /改名后的当前标题/); assert.deepEqual(f.calls, []);
});

for (const reason of ['missing', 'archived']) test(reason + ' target displays new conversation without creating one', async ctx => {
  const f = await mount(ctx, review({ deliveryTarget: { kind: 'new', reason } }));
  assert.equal(f.$('[data-delivery-target]').textContent, '处理对话新对话'); assert.equal(f.$('[data-delivery-target] button'), null);
  await f.click(f.button('驳回')); assert.match(f.$('[data-delivery-target]').textContent, /新对话/);
  await f.click(f.$('input[type="checkbox"]')); assert.equal(f.$('[data-delivery-target]').textContent, '处理对话不启动处理对话');
  await f.click(f.button('确认驳回')); assert.equal(f.calls[0].rework, 'none'); assert.deepEqual(f.opened, []);
});

for (const target of [undefined, { kind: 'unknown', reason: 'metadata-unavailable' }, { kind: 'existing' }]) test('unknown or incomplete target never promises reuse or a new conversation: ' + JSON.stringify(target), async ctx => {
  const f = await mount(ctx, review({ deliveryTarget: target }));
  assert.equal(f.$('[data-delivery-target]').textContent, '处理对话状态无法确认'); assert.equal(f.$('[data-delivery-target] button'), null);
  await f.click(f.button('驳回')); await f.click(f.button('确认驳回')); assert.equal(f.calls[0].rework, 'auto');
  assert.equal(f.$('[data-delivery-target]').textContent, '处理对话状态无法确认');
});

test('native permission never promises a new processing conversation', async ctx => {
  const f = await mount(ctx, review({ nativePermission: { state: 'pending' }, deliveryTarget: { kind: 'new' } }));
  // Native permissions are Host-owned: no processing target or new-session promise.
  const assertNoProcessing = () => {
    assert.equal(f.$('[data-delivery-target]'), null);
    assert.doesNotMatch(f.text(), /处理对话|新对话/);
    assert.equal(f.$('input[type="checkbox"]'), null);
    assert.deepEqual(f.opened, []);
  };
  assertNoProcessing();
  assert.ok(f.button(t('native.allow')));
  await f.click(f.button(t('native.deny')));
  assertNoProcessing();
  assert.deepEqual(f.calls, [], 'choosing deny still requires explicit confirmation');
  await f.click(f.button(t('native.confirmDeny')));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].decision, 'rejected');
  assert.equal(f.calls[0].expectedRevision, 'a'.repeat(64));
  assertNoProcessing();
});

test('missing title remains readable without exposing UUID as title or tooltip', async ctx => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const f = await mount(ctx, review({ deliveryTarget: { kind: 'existing', sessionId: id, title: id } }));
  const link = f.$('[data-delivery-target] button'); assert.equal(link.textContent, '对话标题不可用'); assert.equal(link.title, '对话标题不可用'); assert.doesNotMatch(f.text(), /12345678/);
  assert.equal(sessionTitle('标题（origin）', 'origin'), '标题');
});

for (const [kind, target, expected] of [['existing', { kind: 'existing', sessionId: 'current', title: '当前处理目标' }, '处理对话当前处理目标'], ['new', { kind: 'new', reason: 'session-archived' }, '处理对话新对话'], ['unknown', { kind: 'unknown' }, '处理对话状态无法确认']]) test('detail itself renders ' + kind + ' target without relying on an open popup', async ctx => {
  const f = await mount(ctx, review({ deliveryTarget: target }), true);
  const detail = f.$('.rvw-detail'); assert.ok(detail);
  assert.equal(detail.querySelector('[data-delivery-target]').textContent, expected);
  assert.equal(f.$('.rvw-popup'), null); assert.deepEqual(f.calls, []);
  if (kind === 'existing') { await f.click(detail.querySelector('[data-delivery-target] button')); assert.deepEqual(f.opened, ['current']); }
});

test('detail retains all receipt sessions, de-duplicates snapshots, and prefers current titles', async ctx => {
  const a = { at: stamp, ok: true, sessionId: 'first', title: '旧一' }, b = { at: stamp, ok: true, sessionId: 'second', title: '旧二' };
  const value = review({ status: 'approved', source: { sessionId: 'source', title: '来源标题' }, sessionLinks: [{ sessionId: 'first', title: '聚合标题', role: 'notify' }, { sessionId: 'second', role: 'rework' }, { sessionId: 'archived', title: '已归档标题', archived: true } ] });
  value.rounds[0].notifyHistory = [a, b]; value.rounds[0].notify = b;
  const f = await mount(ctx, value, true, { sessions: { source: true, first: true, second: true }, sessionTitles: { first: '当前第一标题', second: '当前第二标题' } });
  assert.equal(f.$('.rvw-side').querySelectorAll('[data-session="first"]').length, 1); assert.equal(f.$('.rvw-side').querySelectorAll('[data-session="second"]').length, 1);
  assert.match(f.$('.rvw-side').textContent, /当前第一标题/); assert.match(f.$('.rvw-side').textContent, /当前第二标题/); assert.match(f.$('.rvw-side').textContent, /来源标题/);
  assert.equal(f.$('.rvw-side [data-session="archived"]').tagName, 'SPAN'); assert.equal(f.$('.rvw-timeline').querySelectorAll('.rvw-record').length, 2);
  await f.click(f.$('.rvw-side [data-session="second"]')); assert.deepEqual(f.opened, ['second']);
  assert.equal(relatedSessions(value).filter(link => link.sessionId === 'second').length, 1);
});

test('delivery strings are available in both supported languages', () => {
  for (const key of ['delivery.new', 'delivery.unknown', 'delivery.none']) { assert.ok(zh[key]); assert.ok(en[key]); }
});
