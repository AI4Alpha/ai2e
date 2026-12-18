// Actual generated client + React in isolated Chromium. No live approval or DSH access.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
const require = createRequire(import.meta.url);
const output = resolve(process.argv[2] || 'docs/todolist-assets/a4a-2214-review-navigation');
mkdirSync(output, { recursive: true });
const libs = Object.entries({ react: 'react', 'react-dom': 'react-dom', 'react-dom/client': 'react-dom-client', scheduler: 'scheduler' }).map(([id, filename]) => {
  const folder = dirname(require.resolve(id.startsWith('react-dom') ? 'react-dom/package.json' : id + '/package.json'));
  return JSON.stringify(id) + ':function(require,module,exports){' + readFileSync(join(folder, 'cjs', filename + '.production.js'), 'utf8') + '\n}';
});
const original = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const entry = `return load("entry", '');`;
assert.ok(original.includes(entry));
const client = original.replace(entry, 'return {DetailView:load("page-detail", "").DetailView,css:load("styles", ""),zh:load("i18n", "").zh};');
const theme = process.argv[3] ? readFileSync(process.argv[3], 'utf8') : '';
const browser = await chromium.launch({ headless: true, args: ['--password-store=basic', '--use-mock-keychain', '--disable-background-networking'] });
try {
  for (const [width, dark] of [[600, false], [390, true]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.clock.install();
    await page.setContent('<!doctype html><html><body><div class="rvw-page"><div class="rvw-scroll"><div class="rvw-content" id="root"></div></div></div></body></html>');
    await page.addStyleTag({ content: theme + 'body{margin:0;font-family:system-ui;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}' });
    await page.addScriptTag({ content: 'const modules={' + libs.join(',') + '};const cache={};window.fixtureRequire=function(id){if(!cache[id]){const m=cache[id]={exports:{}};modules[id](window.fixtureRequire,m,m.exports);}return cache[id].exports;};window.__ModuleLoader__={load(m){window.fixturePlugin=m.factory(window.fixtureRequire)}};' });
    await page.addScriptTag({ content: client });
    await page.addStyleTag({ content: await page.evaluate(() => window.fixturePlugin.css) });
    await page.evaluate(dark => {
      if (dark) document.body.setAttribute('data-ds-dark-theme', '');
      const React = window.fixtureRequire('react');
      const t = (key, args) => String(window.fixturePlugin.zh[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => args?.[k] ?? '{' + k + '}');
      const workspace = { id: 'fixture', title: '导航验证' };
      window.navigationCalls = [];
      const make = (id, title) => ({ id, title, type: 'confirmation', status: 'pending', round: 1, workspace, rounds: [{ n: 1, submittedAt: '2026-11-21T10:00:00Z', content: '只读夹具，不操作真实审核。', summary: '', evidence: '', risk: { level: 'normal' }, decisions: [], executions: [] }] });
      window.fixtureReviews = [make('a', 'A：原最后一项')];
      window.addReview = () => { window.fixtureReviews.unshift(make('b', 'B：新到申请')); };
      const api = {
        getReview: async ({ reviewId }) => ({ ok: true, value: { workspace, sessions: {}, review: window.fixtureReviews.find(r => r.id === reviewId) } }),
        listReviews: async () => ({ ok: true, value: { reviews: window.fixtureReviews } }),
        decide: async args => { window.navigationCalls.push(args); window.fixtureReviews = window.fixtureReviews.map(r => r.id === args.reviewId ? { ...r, status: args.decision } : r); return { ok: true, value: {} }; },
      };
      function Harness() {
        const [id, setId] = React.useState('a');
        window.openFixture = setId;
        return id === null ? React.createElement('div', { 'data-fixture-list': true }, '列表') : React.createElement(window.fixturePlugin.DetailView, { key: id, api, t, workspaceId: workspace.id, reviewId: id, filter: {}, nav: { list: () => setId(null), open: (_workspace, next) => setId(next) } });
      }
      window.fixtureRoot = window.fixtureRequire('react-dom/client').createRoot(document.getElementById('root'));
      window.fixtureRoot.render(React.createElement(Harness));
    }, dark);
    const next = page.locator('[data-rvw-next]');
    await next.waitFor(); assert.equal(await next.isDisabled(), true);
    // B arrives while A was the original last item. Deciding refreshes the continuation list.
    await page.evaluate(() => window.addReview());
    await page.getByRole('button', { name: '通过', exact: true }).click();
    await page.locator('[data-rvw-next="ready"]').waitFor();
    assert.match(await page.locator('.rvw-next-title').textContent(), /B：新到/);
    assert.equal(await page.locator('.rvw-decide').getByRole('button', { name: /返回列表/ }).count(), 0);
    await page.screenshot({ path: join(output, 'after-new-review-' + width + '.png') });
    await next.click();
    await page.waitForFunction(() => document.querySelector('.wb-page-title')?.textContent === 'B：新到申请');
    await page.locator('.rvw-crumb').click(); await page.locator('[data-fixture-list]').waitFor();
    // A second mount: B arrives only after A's decision and is discovered by visible polling.
    await page.evaluate(() => { window.fixtureReviews = window.fixtureReviews.filter(r => r.id === 'a').map(r => ({ ...r, status: 'pending' })); window.openFixture('a'); });
    await page.getByRole('button', { name: '通过', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-rvw-next]')?.disabled === true);
    await page.clock.runFor(6000);
    assert.match(await page.locator('.wb-page-title').textContent(), /A：原最后/);
    await page.evaluate(() => window.addReview());
    await page.clock.runFor(10000);
    // Give React's async list response a render before advancing the new five-second countdown.
    await page.locator('[data-rvw-next="ready"]').waitFor();
    await page.clock.runFor(5000);
    await page.waitForFunction(() => document.querySelector('.wb-page-title')?.textContent === 'B：新到申请');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.evaluate(() => window.navigationCalls.length), 2);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ width, dark, beforeDecisionArrival: true, afterDecisionPolling: true, topBack: true, noBottomBack: true, mockDecisions: 2, passed: true }));
    await page.evaluate(() => window.fixtureRoot.unmount());
    await page.close();
  }
} finally { await browser.close(); }
