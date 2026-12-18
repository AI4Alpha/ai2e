import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildClient } from '../build.mjs';
const require = createRequire(import.meta.url);
const React = require('react');
const { JSDOM } = require('jsdom');

// Real React DOM in jsdom, not a real browser or a live Linear integration.
test('built diagnostic DOM follows delayed Host stages and disposes polling', async () => {
  const code = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.equal(code, buildClient(), 'test the current committed-format build, not an extracted component');
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://fixture.invalid', pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true };
  const saved = new Map(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { configurable: true, value });
  let root, loaded, sequence = 0, release;
  const timers = new Map(), intervals = new Map(), registrations = new Map(), disposers = [], calls = [];
  const state = { ok: true, auth: { status: 'authorized' }, owner: { status: 'configured', user: { displayName: 'Fixture Owner' } }, poll: {}, projects: [], workspaces: [], issues: [], weekly: { settings: {}, projects: [] } };
  let report = { steps: { create: { status: 'running', message: '' }, cleanup: { status: 'untested', message: '' } } };
  let pending = new Promise(resolve => { release = resolve; });
  const sandbox = { console, Date, window: dom.window, document: dom.window.document,
    setTimeout(fn, ms) { const id = ++sequence; timers.set(id, { fn, ms }); return id; }, clearTimeout(id) { timers.delete(id); },
    setInterval(fn, ms) { const id = ++sequence; intervals.set(id, { fn, ms }); return id; }, clearInterval(id) { intervals.delete(id); },
    fetch: async (_url, options) => { const body = JSON.parse(options.body); calls.push(body);
      if (body.op === 'diagnose') return { json: () => pending };
      if (body.op === 'diagnostic.view') return { json: async () => ({ ok: true, running: true, report: structuredClone(report) }) };
      if (body.op === 'createMeta') return { json: async () => ({ ok: true, teams: [{ id: 'fixture-team', name: 'Fixture' }], projects: [], labels: [] }) };
      return { json: async () => state };
    } };
  dom.window.__ModuleLoader__ = { load(value) { loaded = value; } };
  const click = async node => { assert.ok(node, 'button exists'); await React.act(async () => node.click()); };
  const button = key => [...document.querySelectorAll('button')].find(n => n.textContent === key);
  const openDiag = async () => { await click(document.querySelector('[data-row=app] [aria-label="menu.more"]')); await click(button('diag.run')); };
  const dialog = () => document.querySelector('[role="dialog"]');
  const advance = async () => { const entry = [...timers].find(([, t]) => t.ms === 0 || t.ms === 250); assert.ok(entry, 'diagnostic poll scheduled'); timers.delete(entry[0]); await React.act(async () => entry[1].fn()); };
  const assertRows = current => { const rows = [...dialog().querySelectorAll('.lna-diag-row')]; assert.equal(rows.length, 2); assert.ok(rows[0].textContent.includes('diag.step.create')); assert.ok(rows[1].textContent.includes('diag.step.cleanup')); assert.equal(dialog().querySelectorAll('.lna-diag-spinner').length, current ? 1 : 0); for (let i = 0; i < rows.length; i++) assert.equal(rows[i].querySelectorAll('.lna-diag-spinner').length, current === ['create', 'cleanup'][i] ? 1 : 0); };
  const assertLocked = async () => { assert.ok(button('dialog.close').disabled); assert.ok(button('diag.running').disabled); await click(button('dialog.close')); await React.act(async () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))); assert.ok(dialog(), 'Escape and disabled close cannot dismiss an active run'); };
  try {
    vm.runInNewContext(code, sandbox);
    const mod = loaded.factory(name => { assert.equal(name, 'react'); return React; });
    mod.apply({ effect(fn) { const d = fn(); if (d) disposers.push(d); }, locale: { register: () => () => {}, bind: () => key => key }, get() {}, layout: { panelInfo: { getSnapshot: () => ({}) }, selectPanel() {} }, slots: { inject(_name, fn) { fn(); }, register(opts, component) { registrations.set(opts.key || opts.id || opts.name, { opts, component }); return () => {}; } } });
    const slot = registrations.get('@dsh-local/workbench#linear-agent'); assert.ok(slot);
    const props = slot.opts.inject(); props.store.set({ data: state });
    root = require('react-dom/client').createRoot(document.getElementById('root'));
    await React.act(async () => root.render(React.createElement(slot.component, { ...props, view: 'page' })));
    await openDiag(); assert.ok(dialog());
    assert.equal(dialog().querySelectorAll('.lna-diag-plan li').length, 2);
    assert.match(dialog().textContent, /diag.plan.create/); assert.match(dialog().textContent, /diag.plan.cleanup/); assert.doesNotMatch(dialog().textContent, /diag.(?:plan|step).(?:session|activity)/);
    await click(button('diag.start')); await assertLocked();
    await advance(); assertRows('create'); await assertLocked();
    const spinnerRule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).find(r => r.selectorText === '.lna-diag-spinner');
    assert.ok(spinnerRule); assert.match(spinnerRule.style.animation, /lna-diag-spin.*infinite/);
    assert.ok([...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).some(r => r.name === 'lna-diag-spin' && /rotate\(360deg\)/.test(r.cssText)), 'actual CSS keyframe rotates spinner');
    report = { steps: { create: { status: 'passed', message: 'created fixture' }, cleanup: { status: 'running', message: '' } } };
    await advance(); assertRows('cleanup'); await assertLocked();
    report = { steps: { create: { status: 'passed', message: 'created fixture' }, cleanup: { status: 'passed', message: 'cleaned fixture' } } };
    await React.act(async () => release({ ok: true, report })); assertRows(null);
    assert.equal(button('dialog.close').disabled, false); assert.equal([...timers.values()].filter(t => t.ms === 0 || t.ms === 250).length, 0, 'completion cancels diagnostic polling');
    await click(button('dialog.close')); assert.equal(dialog(), null);
    assert.deepEqual(calls.filter(c => c.op === 'diagnose'), [{ op: 'diagnose', teamId: 'fixture-team' }]);
    assert.equal(calls.filter(c => c.op === 'diagnostic.view').length, 2);
    // Also unmount with a delayed run still outstanding: no late response may restart polling.
    pending = new Promise(resolve => { release = resolve; });
    await openDiag(); await click(button('diag.start'));
    await advance();
    await React.act(async () => root.unmount()); root = null;
    assert.equal([...timers.values()].filter(t => t.ms === 0 || t.ms === 250).length, 0, 'active dialog unmount cancels polling');
    await React.act(async () => release({ ok: true, report }));
    for (const dispose of disposers.reverse()) dispose(); disposers.length = 0;
    const count = calls.length;
    for (const [id, timer] of [...timers]) { timers.delete(id); await React.act(async () => timer.fn()); }
    assert.equal(calls.length, count, 'no requests after completed dialog and settings unmount');
    assert.equal(timers.size, 0); assert.equal(intervals.size, 0);
    assert.equal(calls.filter(c => c.op === 'diagnose').length, 2);
    assert.equal(calls.filter(c => c.op === 'diagnostic.view').length, 3);
  } finally {
    release({ ok: true, report });
    if (root) await React.act(async () => root.unmount());
    for (const dispose of disposers.reverse()) dispose();
    timers.clear(); intervals.clear(); dom.window.close();
    for (const [k, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, k, descriptor); else delete globalThis[k]; }
  }
});
