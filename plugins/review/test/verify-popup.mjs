// Opt-in actual generated plugin + public shell.overlay contract, no live reviews.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const output = resolve(process.argv[2] || 'docs/todolist-assets/a4a-2214-popup');
mkdirSync(output, { recursive: true });
const libs = Object.entries({ react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' }).map(([id, filename]) => {
  const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'));
  return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder, 'cjs', filename + '.production.js'), 'utf8') + '\n}';
});
const client = readFileSync(process.argv[4] || new URL('../client.js', import.meta.url), 'utf8');
const baseline = Boolean(process.argv[4]);
const theme = process.argv[3] ? readFileSync(process.argv[3], 'utf8') : '';
const browser = await chromium.launch({ headless: true, args: ['--password-store=basic', '--use-mock-keychain', '--disable-background-networking'] });
try {
  for (const [width, dark, reduced] of [[1440, false, false], [1440, true, false], [768, false, false], [768, true, false], [390, false, false], [390, true, true]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html lang="zh"><body><main>业务页面仍可交互<button id="background">背景按钮</button></main><div id="root"></div></body></html>');
    await page.addStyleTag({ content: theme + 'body{margin:0;font-family:system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}#root{position:fixed;inset:0;pointer-events:none}main{padding:24px}#root>*{pointer-events:auto}' });
    await page.addScriptTag({ content: 'const modules={' + libs.join(',') + '};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports);}return cache[id].exports;};window.__ModuleLoader__={load(m){window.fixturePlugin=m.factory(window.fixtureRequire)}};' });
    await page.addScriptTag({ content: client });
    await page.evaluate(async ({ dark, reduced }) => {
      if (dark) document.body.setAttribute('data-ds-dark-theme', '');
      const React = window.fixtureRequire('react');
      window.animationHistory = [];
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, opts) {
        const phase = this.dataset.popupPhase;
        window.animationHistory.push({ event: 'start', phase, review: this.dataset.popupReview, frames });
        const animation = animate.call(this, frames, opts);
        animation.finished.then(() => window.animationHistory.push({ event: 'end', phase }), () => {});
        return animation;
      };
      const revision = value => value.repeat(64);
      const workspace = { id: 'fixture', title: '示例工作区' };
      const make = (id, title, stamp) => ({ id, title, workspace, type: 'confirmation', status: 'pending', round: 1,
        contentRevision: revision(id), updatedAt: stamp, deliveryTarget: id === 'a' ? { kind: 'existing', sessionId: 'origin', title: '当前处理对话标题' } : { kind: 'new', reason: 'archived' },
        rounds: [{ n: 1, submittedAt: '2026-11-21T10:00:00Z', content: '## 总结\n核对当前变更并确认是否继续。\n\n## 详细\n' + '可滚动正文，底栏保持可操作。\n\n'.repeat(45), summary: '只读浏览器夹具', evidence: '', risk: { level: 'normal' }, decisions: [], executions: [], action: { description: '这是状态化测试，不会执行真实操作。' } }] });
      window.popupRows = [make('b', 'B · 后更新的审核申请', '2026-11-21T10:02:00Z'), make('a', 'A · 先更新的审核申请', '2026-11-21T10:01:00Z')];
      window.popupCalls = []; window.openedSessions = []; window.failDecision = false;
      let overlay, dictionary;
      const cleanups = [], timers = [];
      let history = '';
      const storage = { getItem: () => history, setItem: (_k, value) => { history = value; } };
      // Exactly the installed client's public Remote contract, wrapped in host-style results.
      const remote = {
        getSettings: async () => ({ ok: true, value: { ready: true } }),
        getPendingCounts: async () => ({ ok: true, value: { total: window.popupRows.filter(r => r.status === 'pending').length } }),
        listReviews: async () => ({ ok: true, value: { reviews: window.popupRows } }),
        getReview: async ({ reviewId }) => ({ ok: true, value: { workspace, review: window.popupRows.find(r => r.id === reviewId) } }),
        decide: async input => {
          window.popupCalls.push(input);
          if (window.failDecision) { window.failDecision = false; return { ok: false, error: { code: 'UNAVAILABLE', message: '暂时保存失败' } }; }
          const row = window.popupRows.find(r => r.id === input.reviewId);
          if (row.contentRevision !== input.expectedRevision) return { ok: false, error: { code: 'CONFLICT', message: '旧版本' } };
          row.status = input.decision;
          return { ok: true, value: { review: row } };
        },
      };
      const slots = {
        inject(_name, fn) { const off = fn(); if (typeof off === 'function') cleanups.push(off); return () => {}; },
        register(meta, component) { if (meta.name === 'shell.overlay') overlay = { meta, component }; return () => {}; },
        entriesOfSlot() { return []; }, subscribe() { return () => {}; },
      };
      const ctx = { inject() { return () => {}; }, effect(fn) { const off = fn(); if (typeof off === 'function') cleanups.push(off); return off; },
        locale: { register(_ns, data) { dictionary = data; return () => {}; }, bind() { return key => dictionary?.zh?.[key] ?? key; } },
        remote: { $mount: async () => {} }, slots, layout: { selectPanel(id) { window.openedPanel = id; }, panelInfo: { getSnapshot: () => ({}), subscribe: () => () => {} } },
        get(name) { return name === 'uiWorkspace' ? { openSession(id) { window.openedSessions.push(id); return true; } } : name === 'remote.review' ? remote : name === 'pluginNavigation' ? { openBundle() {} } : undefined; },
        reflect: { provide: () => () => {} },
      };
      // Plugin reads localStorage when setting up the queue, never imports a browser's saved state.
      Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
      await window.fixturePlugin.apply(ctx);
      if (!overlay) throw Error('public shell.overlay was not registered');
      window.popupProps = overlay.meta.inject();
      window.popupQueue = window.popupProps.queue;
      window.popupStorage = storage;
      window.refreshPopup = () => window.dispatchEvent(new Event('focus'));
      const root = window.fixtureRequire('react-dom/client').createRoot(document.getElementById('root'));
      root.render(React.createElement(overlay.component, window.popupProps));
      window.disposePopup = () => { root.unmount(); cleanups.reverse().forEach(off => off()); timers.forEach(clearInterval); };
    }, { dark, reduced });
    const visible = page.locator('[data-popup-phase="visible"]');
    await visible.waitFor();
    assert.equal(await visible.getAttribute('data-popup-review'), 'a', 'updatedAt, not feed/created order');
    await page.locator('#background').click();
    if (!baseline) {
      assert.equal(await page.locator('[data-delivery-target]').textContent(), '处理对话当前处理对话标题');
      await page.getByRole('button', { name: '当前处理对话标题', exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.openedSessions), ['origin']);
      assert.equal(await page.evaluate(() => window.popupCalls.length), 0);
    }
    await page.getByRole('button', { name: '通过', exact: true }).click();
    assert.equal(await page.evaluate(() => window.popupCalls.length), 0, 'choosing a decision never submits the newly rendered form');
    await page.locator('.rvw-popup textarea').fill('保留的处理意见');
    await page.getByRole('button', { name: '查看详情', exact: true }).click();
    await page.locator('[data-popup-details]').waitFor();
    assert.equal(await page.evaluate(() => window.openedPanel), undefined, 'inline details do not navigate');
    assert.equal(await page.locator('.rvw-popup textarea').inputValue(), '保留的处理意见');
    await page.locator('[data-popup-details] .rvw-cv-bar').click();
    assert.equal(await page.locator('.rvw-popup-body').evaluate(node => node.scrollHeight > node.clientHeight), true, 'expanded content genuinely overflows');
    const footerBefore = await page.locator('.rvw-popup-foot').boundingBox();
    const geometry = await page.locator('.rvw-popup-footer-row').evaluate(row => { const buttons = [...row.querySelectorAll('button')]; return buttons.map(b => { const r=b.getBoundingClientRect(); return {y:r.y,h:r.height}; }); });
    assert.ok(geometry.every(r => Math.abs(r.y - geometry[0].y) < 2), 'details/cancel/confirm share one row');
    assert.equal(await page.locator('.rvw-popup-body textarea').count(), 0);
    await page.locator('.rvw-popup-body').evaluate(node => { node.scrollTop = node.scrollHeight; });
    const footerAfter = await page.locator('.rvw-popup-foot').boundingBox();
    assert.deepEqual(footerAfter, footerBefore, 'scrolling long content never moves input or action footer');
    await page.screenshot({ path: join(output, 'after-inline-details-' + width + (dark ? '-dark' : '') + (reduced ? '-reduced' : '') + '.png') });
    await page.getByRole('button', { name: '收起详情', exact: true }).click();
    await page.screenshot({ path: join(output, 'after-form-' + width + (dark ? '-dark' : '') + (reduced ? '-reduced' : '') + '.png') });
    await page.evaluate(() => { window.failDecision = true; });
    await page.getByRole('button', { name: '确认通过', exact: true }).click();
    await page.locator('.rvw-popup [role="alert"]').waitFor();
    assert.equal(await page.locator('.rvw-popup textarea').inputValue(), '保留的处理意见');
    await page.getByRole('button', { name: '确认通过', exact: true }).click();
    await page.locator('[data-popup-phase="visible"][data-popup-review="b"]').waitFor();
    if (!baseline) assert.equal(await page.locator('[data-delivery-target]').textContent(), '处理对话新对话');
    await page.screenshot({ path: join(output, 'new-target-' + width + (dark ? '-dark' : '') + '.png') });
    const oldRevision = await visible.getAttribute('data-popup-revision');
    await page.evaluate(() => { const b = window.popupRows.find(r => r.id === 'b'); b.contentRevision = 'c'.repeat(64); b.title = 'B · 高风险的新版本'; b.deliveryTarget = { kind: 'unknown', reason: 'metadata-unavailable' }; b.rounds[0].risk = { level: 'high', tags: ['destructive'] }; b.updatedAt = '2026-11-21T10:03:00Z'; window.refreshPopup(); });
    await page.locator('[data-popup-phase="visible"][data-popup-revision="' + 'c'.repeat(64) + '"]').waitFor();
    assert.notEqual(await visible.getAttribute('data-popup-revision'), oldRevision);
    if (!baseline) assert.equal(await page.locator('[data-delivery-target]').textContent(), '处理对话状态无法确认');
    assert.equal(await page.locator('.rvw-popup-head').getAttribute('data-popup-risk'), 'high');
    assert.equal(await page.locator('.rvw-popup-head').getAttribute('data-popup-risk-tone'), 'high');
    assert.equal(await page.locator('.rvw-popup-risk-icon path').first().getAttribute('d'), 'M12 3 5 5.5v6c0 4.5 3 7.5 7 9.5 4-2 7-5 7-9.5v-6Z');
    assert.equal(await page.locator('.rvw-popup-risk-icon').evaluate(node => { const probe=document.createElement('span');probe.style.color='var(--rvw-risk-high)';document.querySelector('.rvw-popup').append(probe);const expected=getComputedStyle(probe).color;const actual=getComputedStyle(node).color;probe.remove();return actual===expected; }), true);
    await page.getByRole('button', { name: '查看详情', exact: true }).click();
    await page.screenshot({ path: join(output, 'after-high-risk-' + width + (dark ? '-dark' : '') + (reduced ? '-reduced' : '') + '.png') });
    await page.getByRole('button', { name: '收起详情', exact: true }).click();
    await page.getByRole('button', { name: '驳回', exact: true }).click();
    assert.equal(await page.locator('.rvw-popup textarea').inputValue(), '');
    await page.locator('.rvw-popup input[type="checkbox"]').check();
    if (!baseline) assert.equal(await page.locator('[data-delivery-target]').textContent(), '处理对话不启动处理对话');
    await page.screenshot({ path: join(output, 'no-rework-' + width + (dark ? '-dark' : '') + '.png') });
    await page.getByRole('button', { name: '确认驳回', exact: true }).click();
    await page.locator('.rvw-popup').waitFor({ state: 'detached' });
    const calls = await page.evaluate(() => window.popupCalls);
    assert.equal(calls.length, 3);
    assert.equal(calls[2].comment, ''); assert.equal(calls[2].rework, 'none');
    assert.equal(calls[2].expectedRevision, 'c'.repeat(64));
    const animations = await page.evaluate(() => window.animationHistory);
    if (!reduced) {
      const firstExit = animations.findIndex(a => a.event === 'start' && a.phase === 'exiting');
      const endExit = animations.findIndex((a, i) => i > firstExit && a.event === 'end' && a.phase === 'exiting');
      const nextEntry = animations.findIndex((a, i) => i > firstExit && a.event === 'start' && a.phase === 'entering');
      assert.ok(firstExit >= 0 && endExit > firstExit && nextEntry > endExit, 'exit completes before next entry');
      assert.equal(animations[firstExit].frames[1].transform, 'translateY(28px)');
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    await page.evaluate(() => window.disposePopup());
    console.log(JSON.stringify({ width, dark, reduced, shellOverlay: true, updatedOrder: true, submitRetry: true, revisionRequeue: true, blankRejectNoAI: true, mockCalls: calls.length, errors: errors.length, passed: true }));
    await page.close();
  }
} finally { await browser.close(); }
