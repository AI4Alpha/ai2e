// Development-only browser regression against scripts/preview.mjs (isolated data, no real GUI authentication).
// node scripts/smoke-ui.mjs http://127.0.0.1:<port> <ignored screenshot directory>
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
const [url, output] = process.argv.slice(2);
if (!url || !output) throw new Error('preview URL and screenshot directory required');
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = []; page.on('pageerror', e => errors.push(e.message));
let fixture;
try {
  await page.route('**/api/architecture-map', async route => {
    const request = route.request().postDataJSON();
    if (request.op === 'view' && request.viewId === 'architecture-last') {
      const response = await route.fetch({ postData: JSON.stringify({ ...request, viewId: 'architecture' }) });
      return route.fulfill({ response });
    }
    const response = await route.fetch();
    if (request.op !== 'graph') return route.fulfill({ response });
    const data = await response.json();
    if (!data.graph) return route.fulfill({ response });
    const arch = data.graph.diagrams.find(d => d.id === 'architecture');
    const source = arch.nodes.find(n => n.kind === 'module');
    const targets = Array.from({ length: 61 }, (_, i) => ({ id: 'fixture-' + i, label: 'Module ' + i, dir: 'module/' + i, kind: 'module', path: 'core/engine.js', line: 1 }));
    arch.nodes.push(...targets);
    arch.edges = targets.map((n, i) => ({ id: 'fixture-edge-' + i, source: source.id, target: n.id, evidence: i % 2 ? 'inferred' : 'fact', kind: 'import', count: 9, refs: Array.from({ length: 9 }, (_, j) => ({ path: 'core/engine.js', line: j + 1 })) }));
    data.views.push({ id: 'architecture-last', kind: 'architecture', title: 'Last page', nodes: { n1: { node: targets[60].id, path: 'core/engine.js', line: 1 } } });
    fixture = { nodeCount: arch.nodes.length, edgeCount: arch.edges.length, source: source.id };
    return route.fulfill({ response, json: data });
  });
  await page.goto(url); await page.waitForSelector('iframe');
  let frame = page.frames()[1]; await frame.waitForSelector('svg [data-node-id="n1"]');
  await frame.locator('svg [data-node-id="n1"]').click();
  await page.waitForSelector('.amp-details');
  assert.equal(await page.locator('.amp-dep').count(), 24);
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: /更多关系/ }).click();
  assert.equal(await page.locator('.amp-dep').count(), 61);
  const last = page.locator('[data-edge-id="fixture-edge-60"]');
  assert.equal(await last.locator('.amp-src').count(), 4);
  for (let i = 0; i < 2; i++) await last.getByRole('button', { name: /更多依据/ }).click();
  assert.equal(await last.locator('.amp-src').count(), 9);
  await last.locator('.amp-src').last().click();
  assert.equal((await page.evaluate(() => window.__opened.at(-1))).options.params.line, 9);
  await page.getByRole('button', { name: '返回画布' }).click();
  // Theme, polling, detail open/close keep the same iframe and exact manual camera.
  await frame.evaluate(() => { window.__identity = 'same'; Archify.view.restore({ scale: 1.25, x: -40, y: -20 }); });
  const camera = await frame.evaluate(() => Archify.view.state());
  await page.evaluate(() => window.addEventListener('message', e => { if (e.source === document.querySelector('iframe').contentWindow && e.data?.type === 'archify-camera') window.__cameraReceipt = e.data.camera; }));
  await frame.evaluate(() => document.dispatchEvent(new Event('pointerup')));
  await page.waitForFunction(() => window.__cameraReceipt?.scale === 1.25);
  await page.evaluate(() => document.body.classList.add('dark'));
  await frame.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.deepEqual(await frame.evaluate(() => Archify.view.state()), camera);
  await page.waitForResponse(r => r.url().endsWith('/api/architecture-map') && r.request().postDataJSON()?.op === 'status', { timeout: 20000 });
  assert.equal(await frame.evaluate(() => window.__identity), 'same');
  assert.deepEqual(await frame.evaluate(() => Archify.view.state()), camera);
  await page.evaluate(() => document.body.classList.remove('dark'));
  // Real clickable cross-page result switches page, focuses node and opens mapped details.
  await page.getByRole('searchbox').fill('Module 60');
  await page.locator('.amp-search-result').click();
  await page.waitForFunction(() => document.querySelector('.amp-pagesel [role=combobox]').textContent.endsWith('Last page'));
  await page.waitForFunction(() => document.querySelector('.amp-details strong')?.textContent === 'Module 60');
  await page.waitForSelector('iframe'); frame = await page.locator('iframe').elementHandle().then(el => el.contentFrame()); await frame.waitForSelector('[data-node-id="n1"]');
  await frame.waitForFunction(() => document.querySelector('svg').getAttribute('data-focus-active') !== null);
  await page.getByRole('button', { name: '返回画布' }).click();
  await page.getByRole('searchbox').fill('');
  await page.locator('.amp-pagesel [role=combobox]').click();
  await page.locator('.amp-pagesel [role=option]').first().click();
  await page.waitForSelector('iframe'); frame = await page.locator('iframe').elementHandle().then(el => el.contentFrame()); await frame.waitForSelector('[data-node-id="n1"]');
  await frame.waitForFunction(() => { const c = Archify.view.state(); return c.scale === 1.25 && c.x === -40 && c.y === -20; });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByText('设置暂不可用，请在 DSH 插件中启用或重新加载 Workbench。', { exact: true }).waitFor();
  const counts = await page.locator('.amp-tiles').innerText();
  for (const width of [1440, 1024, 720, 480]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.locator('.amp-legend-panel summary').click();
    await page.screenshot({ path: output + '/after-' + width + '.png' });
    await page.locator('.amp-legend-panel summary').click();
    await frame.evaluate(() => { window.__identity = 'narrow'; Archify.view.restore({ scale: 1.25, x: -40, y: -20 }); });
    await frame.locator('svg [data-node-id="n1"]').click();
    await page.waitForSelector('.amp-details');
    if (width <= 720) {
      assert.equal(await page.locator('.amp-canvas-wrap').evaluate(el => el.inert), true);
      assert.equal(await page.locator('.amp-details').evaluate(el => getComputedStyle(el).display), 'flex');
    }
    await page.screenshot({ path: output + '/details-' + width + '.png' });
    await page.getByRole('button', { name: '返回画布' }).click();
    assert.equal(await frame.evaluate(() => window.__identity), 'narrow');
    assert.equal(await page.locator('.amp-canvas-wrap').evaluate(el => el.inert), false);
    await page.getByRole('button', { name: '全屏', exact: true }).click();
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains('amp-stage'));
    await frame.locator('svg [data-node-id="n1"]').click();
    assert.equal(await page.locator('.amp-details').evaluate(el => document.fullscreenElement.contains(el)), true);
    await page.screenshot({ path: output + '/fullscreen-details-' + width + '.png' });
    await page.getByRole('button', { name: '返回画布' }).click();
    await page.getByRole('button', { name: '退出全屏', exact: true }).click();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => document.body.classList.add('dark'));
  await frame.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.screenshot({ path: output + '/after-dark.png' });
  assert.deepEqual(errors, []);
  assert.equal(fixture.edgeCount, 61);
  assert.equal(await page.locator('.amp-tiles').innerText(), counts, 'view interactions never change graph counts');
  console.log('PASS: 61 relations, 9 refs, last source, cross-page search, 4 widths + fullscreen, dark, theme/poll iframe/camera stability.', fixture);
} finally { await page.unrouteAll({ behavior: 'wait' }); await browser.close(); }
