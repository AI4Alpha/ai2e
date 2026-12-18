import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { QuestionForm, questionAnswers } = require('../client/src/question-form.js');
const { PopupCard } = require('../client/src/popup-view.js');
const { DetailView, DeliveryTarget } = require('../client/src/page-detail.js');
const { createPopupQueue } = require('../client/src/popup-queue.js');
const { zh, en } = require('../client/src/i18n.js');
const t = (key, args) => String(zh[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => args?.[name] ?? '');
const sessionId = '04d9ebdf-a45d-4555-9927-385c8ff493a3';
const questions = [
  { id: 'single-internal-id', header: '部署方式', question: '选择部署方式', detail: '<script>not executable</script>', options: [{ label: '<img src=x onerror=run()>', description: '**literal description**' }, { label: '手动' }] },
  { id: 'multi-internal-id', question: '验证范围', options: [{ label: '单元测试' }, { label: '构建' }], multiSelect: true },
  { id: 'skip-internal-id', question: '补充信息', options: [{ label: '有' }, { label: '无' }] },
];
function fixture(overrides = {}) {
  return { id: 'question-review', workspaceId: 'fixture', workspace: { id: 'fixture', title: 'Fixture' }, type: 'question', title: '部署问题',
    round: 1, status: 'pending', nativeQuestion: { state: 'pending' }, contentRevision: 'a'.repeat(64), updatedAt: '2026-11-23T01:00:00Z',
    source: { kind: 'native', sessionId }, questions, rounds: [], ...overrides };
}
async function mount(ctx, render) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'https://fixture.invalid/', pretendToBeVisual: true });
  const saved = new Map(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, { window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, navigator: { configurable: true, value: dom.window.navigator }, IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true } });
  const { createRoot } = require('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  await React.act(async () => root.render(render()));
  ctx.after(async () => { await React.act(async () => root.unmount()); dom.window.close(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { dom, $: selector => document.querySelector(selector), $$: selector => [...document.querySelectorAll(selector)],
    render: async next => React.act(async () => root.render(next())),
    click: async node => React.act(async () => node.click()),
    submit: async () => React.act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }))),
    input: async (node, value) => React.act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value').set.call(node, value); node.dispatchEvent(new dom.window.Event('input', { bubbles: true })); }) };
}
function form(api, review, extra = {}) { return React.createElement(QuestionForm, { api, review, t, workspaceId: 'fixture', ...extra }); }
function option(page, index, label) { return [...page.$$('fieldset')[index].querySelectorAll('label')].find(node => node.textContent.startsWith(label)).querySelector('input'); }

test('shared form sends every answer with radio, checkbox, Other, exact session/revision and explicit skip', async ctx => {
  const calls = [];
  const page = await mount(ctx, () => form({ answerQuestion: async input => { calls.push(input); return { ok: true }; } }, fixture()));
  assert.equal(page.$$('form').length, 1);
  assert.equal(page.$$('fieldset')[0].querySelector('input').type, 'radio');
  assert.equal(page.$$('fieldset')[1].querySelector('input').type, 'checkbox');
  assert.equal(page.$('script, img, a'), null, 'public labels/details are inert text');
  assert.doesNotMatch(page.$('#root').textContent, /internal-id|04d9ebdf/);
  assert.ok(page.$('#root').textContent.includes('**literal description**'));
  await page.click(option(page, 0, '手动'));
  await page.click(option(page, 0, '其他'));
  await page.input(page.$('textarea'), '  保留自定义回答  ');
  await page.click(option(page, 1, '单元测试'));
  await page.click(option(page, 1, '构建'));
  await page.click(option(page, 2, '有'));
  await page.click([...page.$$('fieldset')[2].querySelectorAll('button')].find(node => node.textContent === '跳过'));
  await page.submit();
  assert.deepEqual(calls, [{ workspaceId: 'fixture', reviewId: 'question-review', sessionId, expectedRevision: 'a'.repeat(64), answers: [
    { id: questions[0].id, selected: [], custom: '保留自定义回答' }, { id: questions[1].id, selected: ['单元测试', '构建'] }, { id: questions[2].id, selected: [] },
  ] }]);
  assert.equal(page.$('input, textarea, button, form'), null, 'answered receipt is inert');
  assert.match(page.$('#root').textContent, /保留自定义回答/);
});

test('busy prevents duplicates and transport failure retains choices and custom input', async ctx => {
  let finish; const calls = [];
  const api = { answerQuestion: input => { calls.push(input); return new Promise(resolve => { finish = resolve; }); } };
  const page = await mount(ctx, () => form(api, fixture()));
  await page.click(option(page, 0, '其他')); await page.input(page.$('textarea'), '不丢失');
  await page.click(option(page, 1, '构建'));
  await page.submit(); await page.submit();
  assert.equal(calls.length, 1); assert.ok(page.$$('input, textarea, button').every(node => node.disabled));
  await React.act(async () => finish({ ok: false, error: { code: 'UNAVAILABLE', message: '暂不可用' } }));
  assert.equal(page.$('textarea').value, '不丢失'); assert.equal(option(page, 1, '构建').checked, true);
  assert.match(page.$('[role=alert]').textContent, /暂不可用/);
  await page.submit(); assert.equal(calls.length, 2);
  await React.act(async () => finish({ ok: true }));
});

test('stale revision refreshes, retains draft until refreshed revision and rejects another submission', async ctx => {
  let refreshed = 0, calls = 0;
  const api = { answerQuestion: async () => { calls++; return { ok: false, error: { code: 'CONFLICT' } }; } };
  const page = await mount(ctx, () => form(api, fixture(), { onRefresh: () => refreshed++ }));
  await page.click(option(page, 0, '其他')); await page.input(page.$('textarea'), '旧版本输入');
  await page.submit(); await page.submit();
  assert.equal(refreshed, 1); assert.equal(calls, 1); assert.equal(page.$('textarea').value, '旧版本输入');
  assert.ok(page.$$('input, textarea, button').every(node => node.disabled));
  await page.render(() => form(api, fixture({ contentRevision: 'b'.repeat(64) })));
  assert.equal(page.$('textarea'), null); assert.equal(page.$('input').disabled, false);
});

test('all terminal states and settling have no answer or decision controls', async ctx => {
  const { renderToStaticMarkup } = require('react-dom/server');
  for (const state of ['answered', 'expired', 'cancelled', 'unavailable', 'response_unknown', 'withdrawn', 'settling']) {
    const review = fixture({ status: state === 'settling' ? 'pending' : state === 'answered' ? 'answered' : 'withdrawn', nativeQuestion: { state } });
    const dom = new JSDOM(renderToStaticMarkup(form({}, review)));
    try { assert.equal(dom.window.document.querySelector('input, textarea, button, form'), null, state); assert.doesNotMatch(dom.window.document.body.textContent, /question\.[a-z_]+/); } finally { dom.window.close(); }
  }
  const review = fixture();
  assert.equal(renderToStaticMarkup(React.createElement(DeliveryTarget, { t, review })), '');
  assert.deepEqual(questionAnswers(questions, {}), questions.map(question => ({ id: question.id, selected: [] })));
  for (const locale of [zh, en]) for (const key of ['type.question', 'status.answered', 'tab.answered', 'question.submit', 'question.other']) assert.ok(locale[key]);
});

test('popup uses queue admission and answered success without rejection cooldown or decide', async ctx => {
  let refreshes = 0, changed = 0; const calls = [];
  const storage = { getItem: () => '', setItem() {} };
  const queue = { ...createPopupQueue({ storage }) };
  const review = fixture(); queue.ingest([review]);
  const api = { getReview: async () => ({ ok: true, value: { review } }), answerQuestion: async input => { calls.push(input); return { ok: true }; }, decide: () => { throw new Error('question cannot decide'); } };
  const admissions = [], successes = [], failures = [];
  const originalStart = queue.decideStart, originalSuccess = queue.decideSuccess, originalFailure = queue.decideFailure;
  queue.decideStart = token => { admissions.push(token); return originalStart(token); };
  queue.decideSuccess = (...args) => { successes.push(args); return originalSuccess(...args); };
  queue.decideFailure = (...args) => { failures.push(args); return originalFailure(...args); };
  function View() { const snapshot = React.useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot); return snapshot.current ? React.createElement(PopupCard, { queue, snapshot, api, t, refresh: () => refreshes++, onChanged: () => changed++ }) : null; }
  const page = await mount(ctx, () => React.createElement(View)); ctx.after(() => queue.destroy());
  assert.equal(page.$$('form').length, 1); assert.equal(page.$('[data-delivery-target]'), null);
  assert.equal(page.$('.rvw-popup-risk-icon'), null); assert.doesNotMatch(page.$('#root').textContent, /通过|驳回|门阀|新对话/);
  await page.submit();
  assert.equal(calls.length, 1); assert.equal(admissions.length, 1); assert.equal(successes.length, 1); assert.equal(successes[0].length, 1);
  assert.equal(failures.length, 0); assert.equal(changed, 1); assert.equal(refreshes, 1);
});

test('popup failures release queue admission, preserve draft, and refresh conflicts', async ctx => {
  let mode = 'error', refreshes = 0;
  const calls = [], failures = [];
  const queue = { ...createPopupQueue({ storage: { getItem: () => '', setItem() {} } }) };
  const review = fixture(); queue.ingest([review]);
  const fail = queue.decideFailure;
  queue.decideFailure = token => { failures.push(token); return fail(token); };
  const api = { getReview: async () => ({ ok: true, value: { review } }), answerQuestion: async input => { calls.push(input); return { ok: false, error: { code: mode === 'conflict' ? 'CONFLICT' : 'UNAVAILABLE', message: '请重试' } }; } };
  const refresh = () => refreshes++;
  function View() { const snapshot = React.useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot); return snapshot.current ? React.createElement(PopupCard, { queue, snapshot, api, t, refresh }) : null; }
  const page = await mount(ctx, () => React.createElement(View)); ctx.after(() => queue.destroy());
  await page.click(option(page, 0, '其他')); await page.input(page.$('textarea'), '弹层草稿');
  await page.submit();
  assert.equal(queue.getSnapshot().busy, false); assert.equal(failures.length, 1);
  assert.equal(page.$('textarea').value, '弹层草稿'); assert.equal(page.$('button[type=submit]').disabled, false);
  mode = 'conflict'; await page.submit();
  assert.equal(refreshes, 1); assert.equal(failures.length, 2);
  assert.equal(page.$('textarea').value, '弹层草稿'); assert.equal(page.$('button[type=submit]').disabled, true);
  await page.submit(); assert.equal(calls.length, 2);
});

test('popup rejects stale detail revisions and removes controls for terminal detail receipts', async ctx => {
  const queue = createPopupQueue({ storage: { getItem: () => '', setItem() {} } });
  const review = fixture(); queue.ingest([review]);
  let detail = fixture({ contentRevision: 'b'.repeat(64) }), refreshes = 0, reads = 0;
  const api = { getReview: async () => { reads++; return { ok: true, value: { review: detail } }; } };
  const refresh = () => refreshes++;
  const render = () => React.createElement(PopupCard, { key: reads, queue, snapshot: queue.getSnapshot(), api, t, refresh });
  const page = await mount(ctx, render); ctx.after(() => queue.destroy());
  assert.equal(refreshes, 1); assert.equal(page.$('form'), null);
  detail = fixture({ status: 'withdrawn', nativeQuestion: { state: 'cancelled' } });
  await page.render(render);
  assert.equal(refreshes, 2); assert.equal(page.$('input, textarea, button, form'), null);
});

test('non-answered success envelope renders actual native receipt rather than inventing an answer', async ctx => {
  const review = fixture();
  const page = await mount(ctx, () => form({ answerQuestion: async () => ({ ok: true, value: { review: fixture({ status: 'withdrawn', nativeQuestion: { state: 'response_unknown' } }) } }) }, review));
  await page.submit();
  assert.equal(page.$('input, textarea, button, form'), null);
  assert.match(page.$('[role=status]').textContent, /答案响应结果未知/);
});

test('detail uses one shared question form and never renders approval, gate, delivery or UUID labels', async ctx => {
  const review = fixture(); let calls = 0;
  const api = { getReview: async () => ({ ok: true, value: { review, workspace: review.workspace } }), listReviews: async () => ({ ok: true, value: { reviews: [] } }), answerQuestion: async () => { calls++; return { ok: true }; }, decide: () => { throw new Error('question cannot decide'); } };
  const page = await mount(ctx, () => React.createElement(DetailView, { api, t, workspaceId: 'fixture', reviewId: review.id, filter: {}, nav: { list() {}, open() {} } }));
  assert.equal(page.$$('form').length, 1); assert.equal(page.$('[data-delivery-target], .rvw-decide, [data-ai-review]'), null);
  assert.doesNotMatch(page.$('#root').textContent, /通过|驳回|门阀|新对话|04d9ebdf/);
  await page.submit(); assert.equal(calls, 1); assert.equal(page.$('form'), null);
});
