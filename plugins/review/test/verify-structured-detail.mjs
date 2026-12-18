// Isolated generated-bundle verification. No DSH profile, authentication, network or approval calls.
// Usage: node test/verify-structured-detail.mjs [output-directory] [host-design-platform.css]
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const output = resolve(process.argv[2] || '../../docs/todolist-assets/a4a-2208-review');
mkdirSync(output, { recursive: true });
const libs = Object.entries({ react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' }).map(([id, filename]) => {
  const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'));
  return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder, 'cjs', filename + '.production.js'), 'utf8') + '\n}';
});
const original = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const entry = `return load("entry", '');`;
assert.ok(original.includes(entry), 'expected generated loader entry');
// Expose only existing bundled modules in memory; never rewrite the generated artifact.
const client = original.replace(entry, 'return { DetailView: load("page-detail", "").DetailView, css: load("styles", ""), zh: load("i18n", "").zh };');
const hostTheme = process.argv[3] ? readFileSync(process.argv[3], 'utf8') : '';
const browser = await chromium.launch({ headless: true, args: ['--password-store=basic', '--use-mock-keychain', '--disable-background-networking'] });
try {
  for (const [containerWidth, viewportWidth, height, mode] of [[600, 1440, 1000, 'light'], [390, 390, 844, 'dark']]) {
    const page = await browser.newPage({ viewport: { width: viewportWidth, height }, colorScheme: mode });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="host"><div class="rvw-page"><div class="rvw-scroll"><div class="rvw-content" id="root"></div></div></div></div></body></html>');
    // Synthetic token palette only when no installed Host stylesheet was explicitly provided.
    await page.addStyleTag({ content: hostTheme || ':root{--dsw-alias-label-primary:#202329;--dsw-alias-label-secondary:#585e69;--dsw-alias-label-tertiary:#737b88;--dsw-alias-bg-base:#fff;--dsw-alias-border-l1:#dedfe2;--dsw-alias-border-l2:#c8ccd2;--dsw-alias-border-l3:#989fab;--dsw-alias-interactive-bg-hover:#f1f3f5;--dsw-alias-state-business-primary:#316ed6;--dsw-alias-state-error-primary:#b52f40;--dsw-alias-state-warn-primary:#996c13;--dsw-alias-label-primary-foreground:#fff}body[data-ds-dark-theme]{--dsw-alias-label-primary:#e5e8ef;--dsw-alias-label-secondary:#b6beca;--dsw-alias-label-tertiary:#939ead;--dsw-alias-bg-base:#20242b;--dsw-alias-border-l1:#3d4551;--dsw-alias-border-l2:#596474;--dsw-alias-interactive-bg-hover:#303844;--dsw-alias-state-business-primary:#80afff;--dsw-alias-state-warn-primary:#d8b66a}' });
    await page.addStyleTag({ content: 'body{margin:0;font-family:system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}#host{width:' + containerWidth + 'px;height:' + height + 'px;margin:auto;max-width:100%}' });
    await page.addScriptTag({ content: 'const modules={' + libs.join(',') + '};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports);}return cache[id].exports;};window.__ModuleLoader__={load(m){window.fixturePlugin=m.factory(window.fixtureRequire)}};' });
    await page.addScriptTag({ content: client });
    await page.addStyleTag({ content: await page.evaluate(() => window.fixturePlugin.css) });
    await page.evaluate(mode => {
      if (mode === 'dark') document.body.setAttribute('data-ds-dark-theme', '');
      window.fixtureCalls = []; window.fixtureCopies = [];
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => window.fixtureCopies.push(text) } });
      const round = { n: 1, submittedAt: '2026-11-21T10:00:00Z', content: '## 总结\n审核结构统一为对象、变更和证据。\n## 详细\n- plugins/review/client/src/page-detail.js：保留原始内容与动作参数\n## 验证\n- 夹具提供的测试声明，不代表生产验收\n## 风险\n- 生产操作仍待用户决定', summary: '提交说明保留独立限定：未执行真实变更。', evidence: '分支：develop\n上游：origin/develop\n未推送提交（1）：\nabc1234 fix: preserve review evidence\n\n额外证据：' + '原始长证据'.repeat(250) + '<img src=x onerror="window.evidenceExecuted=true">END-ORIGINAL',
        action: { description: '待执行：推送上述提交，更新明确指定的议题和看板任务。', argv: ['git', 'push', 'origin', 'develop'], cwd: '/fixture/project with spaces', params: { branch: 'develop', upstream: 'origin/develop', ahead: 1, issues: [{ id: 'A4A-2208', state: 'Human Review' }, { id: 'A4A-2209' }], boardCompleted: [{ id: 'task-2208', title: '审核详情结构化' }], boardRemainOpen: [{ id: 'task-followup', title: '生产验证' }], futureUnknown: { flag: false, count: 0, value: null, longKey: 'unknown'.repeat(100) } } },
        origin: { kind: 'scan', workspace: { title: '只读夹具' }, reason: '隔离展示，不连接真实服务', related: [{ kind: 'issue', label: '原始关联议题', url: 'https://example.invalid/issue/keep' }] }, decisions: [], executions: [], risk: { level: 'low', tags: [] } };
      const review = { id: 'review-fixture', type: 'other', title: '审核详情结构化', round: 1, status: 'pending', rounds: [round], source: { kind: 'scan' }, workspace: { id: 'fixture', title: '只读夹具' } };
      window.fixtureReview = review;
      const api = new Proxy({ getReview: async () => ({ ok: true, value: { review, sessions: {}, workspace: review.workspace } }), listReviews: async () => ({ ok: true, value: { reviews: [] } }) }, { get(target, key) { return key in target ? target[key] : async (...args) => { window.fixtureCalls.push([key, ...args]); return { ok: false }; }; } });
      const React = window.fixtureRequire('react');
      const t = (key, args) => String(window.fixturePlugin.zh[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => args?.[k] ?? '{' + k + '}');
      window.fixtureRoot = window.fixtureRequire('react-dom/client').createRoot(document.getElementById('root'));
      window.fixtureRoot.render(React.createElement(window.fixturePlugin.DetailView, { api, t, workspaceId: 'fixture', reviewId: review.id, filter: {}, nav: { list() {}, open() {} } }));
    }, mode);
    await page.locator('[data-action-object="tasks"]').waitFor();
    assert.deepEqual(await page.locator('[data-action-object]').evaluateAll(nodes => nodes.map(node => node.dataset.actionObject)), ['push', 'issues', 'tasks']);
    for (const selector of ['.rvw-technical', '.rvw-original']) assert.equal(await page.locator(selector).evaluate(node => node.open), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    const layout = await page.locator('.rvw-detail').evaluate(node => getComputedStyle(node).gridTemplateAreas);
    assert.equal(layout, '"main" "side" "decide"', 'container width, not wide viewport, selects single column');
    await page.screenshot({ path: join(output, 'after-container-' + containerWidth + '-' + mode + '-closed.png') });
    const technical = page.locator('.rvw-technical > summary'); await technical.focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('.rvw-technical').evaluate(node => node.open), true);
    await page.locator('.rvw-technical .rvw-argv').click();
    const raw = page.locator('.rvw-original > summary'); await raw.focus(); await page.keyboard.press('Enter');
    assert.equal(await page.locator('.rvw-original').evaluate(node => node.open), true);
    assert.equal(await page.locator('[data-original-field="evidence"]').textContent(), await page.evaluate(() => window.fixtureReview.rounds[0].evidence));
    const originalCopy = page.locator('.rvw-original .rvw-original-field').last().locator('.rvw-raw-copy');
    await originalCopy.click();
    assert.equal(await page.evaluate(() => window.fixtureCopies.at(-1)), await page.evaluate(() => window.fixtureReview.rounds[0].evidence));
    assert.deepEqual(await page.evaluate(() => window.fixtureCalls), []);
    assert.equal(await page.locator('.rvw-original img,.rvw-technical script').count(), 0);
    assert.equal(await page.evaluate(() => window.evidenceExecuted), undefined);
    assert.equal(await page.locator('.rvw-related a').getAttribute('href'), 'https://example.invalid/issue/keep');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator('.rvw-page').evaluate(node => node.scrollWidth <= node.clientWidth), true);
    // Reach the very last original character with the sticky decision region still present.
    const footerGeometry = await page.locator('[data-original-field="evidence"]').evaluate(pre => {
      const outer = document.querySelector('.rvw-scroll');
      const decisions = document.querySelector('.rvw-decide');
      pre.scrollTop = pre.scrollHeight;
      outer.scrollTop = outer.scrollHeight;
      const bounds = pre.getBoundingClientRect(), decisionBounds = decisions.getBoundingClientRect();
      if (bounds.bottom > decisionBounds.top - 8) outer.scrollTop += bounds.bottom - decisionBounds.top + 8;
      const node = pre.firstChild;
      const range = document.createRange(); range.setStart(node, node.textContent.length - 12); range.setEnd(node, node.textContent.length);
      const last = range.getBoundingClientRect(), box = pre.getBoundingClientRect(), footer = decisions.getBoundingClientRect();
      const x = (last.left + last.right) / 2, y = (last.top + last.bottom) / 2;
      return { tail: range.toString(), preBottom: box.bottom, lastTop: last.top, lastBottom: last.bottom, footerTop: footer.top, footerBottom: footer.bottom, visible: last.top >= Math.max(0, box.top) && last.bottom <= Math.min(innerHeight, box.bottom, footer.top), hitOriginal: document.elementFromPoint(x, y) === pre, innerScrolledToEnd: pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 1 };
    });
    assert.equal(footerGeometry.tail, 'END-ORIGINAL');
    assert.equal(footerGeometry.innerScrolledToEnd, true);
    assert.equal(footerGeometry.visible, true, JSON.stringify(footerGeometry));
    assert.equal(footerGeometry.hitOriginal, true, 'sticky decisions must not intercept the original last line');
    assert.ok(footerGeometry.footerTop >= 0 && footerGeometry.footerBottom <= height + 1, 'decision region remains in view');
    await page.screenshot({ path: join(output, 'after-container-' + containerWidth + '-' + mode + '-original.png') });
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ containerWidth, viewportWidth, mode, layout, bundle: true, rawExact: true, actionCalls: 0, theme: hostTheme ? 'provided Host CSS' : 'synthetic token fixture', passed: true }));
    await page.close();
  }
} finally { await browser.close(); }
