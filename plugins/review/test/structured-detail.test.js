// Actual detail component with a read-only API double; no ReviewBoard store or real approvals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');
const { DetailView } = require('../client/src/page-detail.js');
const { zh } = require('../client/src/i18n.js');
const t = (key, args) => String(zh[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => args?.[k] ?? '{' + k + '}');
const long = '原始证据'.repeat(350) + '<img src=x onerror="window.evidenceExecuted=true">END-ORIGINAL';
function fixture(source = 'ai', type = 'other') {
  const round = { n: 1, submittedAt: '2026-11-21T10:00:00Z', content: '## 总结\n统一审核详情。\n## 验证\n- 作者声明：仅完成单元测试\n## 待验\n- 未验证生产环境', summary: '统一审核详情。附加限定：尚未发布。', evidence: long,
    action: { description: '待执行：推送提交、更新议题并标记看板任务', argv: ['git', 'push', 'origin', 'develop'], cwd: '/fixture/project', params: { branch: 'develop', upstream: 'origin/develop', ahead: 1, commits: [{ sha: 'abc1234', subject: 'fix: review detail' }], issues: [{ id: 'A4A-2208', state: 'Human Review' }, { id: 'A4A-2209' }], boardCompleted: [{ id: 'task-a', title: '审核详情实现' }], boardRemainOpen: [{ id: 'task-b', title: '生产验收' }], futureUnknown: { enabled: false, limit: 0, value: null, nested: ['a b', '<script>not executable</script>'] } } },
    origin: { kind: source, at: '2026-11-21T10:00:00Z', workspace: { title: 'Fixture' }, reason: '只读展示夹具', related: [{ kind: 'issue', label: '保留关联议题', url: 'https://example.invalid/issue/keep' }] }, decisions: [], executions: [], risk: { level: 'low', tags: [] } };
  return { id: 'review-fixture', type, title: '统一审核详情', round: 1, status: 'pending', rounds: [round], source: { kind: source }, workspace: { id: 'fixture', title: 'Fixture' } };
}
async function mount(ctx, review) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://fixture.invalid/', pretendToBeVisual: true });
  const saved = new Map(['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperties(globalThis, { window: { configurable: true, value: dom.window }, document: { configurable: true, value: dom.window.document }, navigator: { configurable: true, value: { clipboard: { writeText: async value => copied.push(value) } } }, IS_REACT_ACT_ENVIRONMENT: { configurable: true, value: true } });
  const copied = [], calls = [];
  const api = new Proxy({ getReview: async () => ({ ok: true, value: { review, sessions: {}, workspace: review.workspace } }), listReviews: async () => ({ ok: true, value: { reviews: [] } }) }, { get(target, key) { return key in target ? target[key] : async (...args) => { calls.push([key, ...args]); return { ok: false }; }; } });
  const root = createRoot(document.getElementById('root'));
  await React.act(async () => { root.render(React.createElement(DetailView, { api, t, workspaceId: 'fixture', reviewId: review.id, nav: { list() {}, open() {} }, filter: {} })); });
  ctx.after(async () => { await React.act(async () => root.unmount()); dom.window.close(); for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  return { dom, copied, calls, $: selector => document.querySelector(selector), $$: selector => [...document.querySelectorAll(selector)] };
}
test('other composite renders push, issue transitions, and task groups without executing', async ctx => {
  const page = await mount(ctx, fixture());
  assert.deepEqual(page.$$('[data-action-object]').map(node => node.dataset.actionObject), ['push', 'issues', 'tasks']);
  const issues = page.$('[data-action-object="issues"]');
  assert.match(issues.textContent, /A4A-2208.*Human Review/s);
  const unspecified = [...issues.querySelectorAll('li')].find(node => node.textContent.includes('A4A-2209'));
  assert.equal(unspecified.querySelector('.rvw-object-target'), null, 'missing target must not default to Done');
  assert.match(page.$('[data-action-object="tasks"]').textContent, /task-a/);
  assert.match(page.$('[data-action-object="tasks"]').textContent, /task-b/);
  assert.deepEqual(page.calls, []);
});
test('technical and original start closed; exact long text, HTML, and unknown params remain accessible', async ctx => {
  const review = fixture();
  review.rounds[0].content += '\n' + '无标题长文本'.repeat(220) + '<script>content-is-text</script>CONTENT-END';
  const page = await mount(ctx, review);
  for (const selector of ['details.rvw-technical', 'details.rvw-original']) {
    const disclosure = page.$(selector); assert.ok(disclosure); assert.equal(disclosure.open, false);
    await React.act(async () => disclosure.querySelector('summary').click()); assert.equal(disclosure.open, true);
  }
  assert.equal(page.$('[data-original-field="evidence"]').textContent, long);
  assert.equal(page.$('[data-original-field="content"]').textContent, review.rounds[0].content);
  assert.equal(page.$('[data-original-field="summary"]').textContent, review.rounds[0].summary);
  assert.deepEqual(JSON.parse(page.$('[data-original-field="action"]').textContent), review.rounds[0].action);
  assert.equal(page.$('.rvw-original img'), null); assert.equal(page.$('.rvw-technical script'), null);
  assert.equal(page.dom.window.evidenceExecuted, undefined);
  await React.act(async () => page.$('.rvw-argv').click());
  assert.deepEqual(page.copied, [review.rounds[0].action.argv.join(' ')]);
  for (const field of ['action', 'content', 'summary', 'evidence']) {
    const pre = page.$('[data-original-field="' + field + '"]');
    await React.act(async () => pre.parentElement.querySelector('.rvw-raw-copy').click());
    assert.equal(page.copied.at(-1), field === 'action' ? JSON.stringify(review.rounds[0].action, null, 2) : review.rounds[0][field]);
  }
  assert.deepEqual(page.calls, [], 'opening, revealing and copying must not invoke approval/execution');
  assert.match(page.$('.rvw-cv-validation').textContent, /作者声明/);
  assert.match(page.$('.rvw-cv-pending').textContent, /未验证生产环境/);
});
test('scan push projection retains appended evidence and all related links', async ctx => {
  const review = fixture('scan', 'push');
  review.rounds[0].evidence = '分支：develop\n上游：origin/develop\n未推送提交（1）：\nabc1234 fix: review detail\n\n额外证据：未经生产验证\n' + long;
  const page = await mount(ctx, review);
  assert.ok(page.$('[data-action-object="push"]'));
  assert.equal(page.$('[data-original-field="evidence"]').textContent, review.rounds[0].evidence);
  assert.equal(page.$('.rvw-related a').getAttribute('href'), 'https://example.invalid/issue/keep');
  assert.equal(page.$('.rvw-origin-fold').open, false);
  assert.deepEqual(page.calls, []);
});
test('scan and manual origins use identical content and action projections', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const { RoundBody } = require('../client/src/page-detail.js');
  const markup = source => { const review = fixture(source); return new JSDOM(renderToStaticMarkup(React.createElement(RoundBody, { t, review, round: review.rounds[0], sessions: {}, workspaceTitle: 'Fixture' }))); };
  const scan = markup('scan'), manual = markup('ai');
  try {
    for (const selector of ['.rvw-content-section', '.rvw-action', '.rvw-original']) assert.equal(scan.window.document.querySelector(selector).outerHTML, manual.window.document.querySelector(selector).outerHTML, selector + ' must not diverge by source');
  } finally { scan.window.close(); manual.window.close(); }
});
test('older review without content, origin or action remains readable and no target is invented', async ctx => {
  const review = fixture(); Object.assign(review.rounds[0], { content: '', origin: null, action: null, evidence: '旧证据：保留', summary: '旧审核单的完整提交说明。' });
  const page = await mount(ctx, review);
  assert.equal(page.$('[data-original-field="evidence"]').textContent, '旧证据：保留');
  assert.equal(page.$('[data-original-field="summary"]').textContent, '旧审核单的完整提交说明。');
  assert.equal(page.$('[data-action-object]'), null);
  assert.deepEqual(page.calls, []);
});
