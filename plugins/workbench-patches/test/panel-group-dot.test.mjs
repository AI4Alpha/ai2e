import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createPanelDots, mountPanelGroupDot, worstPanelTone } from '../src/panel-group-dot.js';

const require = createRequire(import.meta.url);
let JSDOM;
try { ({ JSDOM } = require('jsdom')); } catch { JSDOM = null; }
const skip = !JSDOM && 'jsdom is not installed';
const EXP = '@dsh-local/experiment-board:board', CFG = '@dsh-local/config-board:board', OTHER = '@dsh-local/workflow:page';

const windows = [];
function sidebar({ lang = 'zh', label = '面板', groupButtons = 1 } = {}) {
  const dom = new JSDOM('<!doctype html><html lang="' + lang + '"><body></body></html>', { pretendToBeVisual: true });
  windows.push(dom.window);
  const { document } = dom.window;
  const nav = document.createElement('nav');
  nav.className = '_panelList_x1';
  for (let i = 0; i < groupButtons; i += 1) {
    nav.insertAdjacentHTML('beforeend', '<button type="button" aria-label="' + label + '" aria-haspopup="menu" aria-expanded="false"><span class="_panelGlyph_x" aria-hidden="true"><svg></svg></span><span>' + label + '</span></button>');
  }
  nav.insertAdjacentHTML('beforeend', '<button type="button" aria-label="审核"><span aria-hidden="true"><svg></svg></span></button>');
  document.body.append(nav);
  return { dom, document, nav };
}
test.after(() => { for (const win of windows) win.close(); });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

test('tone order: red beats yellow beats blue beats green; unknown values are none', () => {
  assert.equal(worstPanelTone(['green', 'blue']), 'blue');
  assert.equal(worstPanelTone(['blue', 'red', 'yellow']), 'red');
  assert.equal(worstPanelTone(['yellow', 'blue']), 'yellow');
  assert.equal(worstPanelTone(['', 'x']), '');
  const dots = createPanelDots();
  dots.set(EXP, 'purple'); assert.equal(dots.get(EXP), '');
  dots.set(EXP, 'yellow'); dots.set(CFG, 'red'); dots.set(OTHER, 'red');
  assert.equal(dots.worst([EXP, CFG]), 'red');
  dots.set(CFG, null); assert.equal(dots.worst([EXP, CFG]), 'yellow', 'a panel clears its dot with null');
  let calls = 0; const off = dots.subscribe(() => { calls += 1; });
  dots.set(EXP, 'yellow'); assert.equal(calls, 0, 'an unchanged tone does not notify');
  dots.set(EXP, 'blue'); assert.equal(calls, 1);
  off(); dots.set(EXP, 'green'); assert.equal(calls, 1);
});

test('the group glyph shows the highest tone of the group panels only, and follows changes', { skip }, async () => {
  const { document, nav } = sidebar();
  const dots = createPanelDots();
  const mounted = mountPanelGroupDot({ document, dots });
  const glyph = () => nav.querySelector('button[aria-haspopup="menu"] > span[aria-hidden]');
  const dot = () => nav.querySelector('[data-workbench-panel-group-dot]');
  assert.equal(dot(), null, 'no dot while no panel has one');
  dots.set(OTHER, 'red'); await flush();
  assert.equal(dot(), null, 'a panel outside the group does not light the group');
  dots.set(EXP, 'yellow'); await flush();
  assert.equal(dot().getAttribute('data-tone'), 'yellow');
  assert.equal(dot().parentElement, glyph());
  assert.equal(glyph().style.position, 'relative');
  assert.equal(dot().style.right, '-3px');
  assert.equal(dot().style.bottom, '-3px');
  assert.equal(dot().style.top, '', 'the badge is not anchored to the top of the icon');
  assert.match(dot().style.background, /state-warn-primary/);
  assert.equal(dot().getAttribute('aria-label'), '面板里有新的提示');
  dots.set(CFG, 'red'); await flush();
  assert.equal(dot().getAttribute('data-tone'), 'red', 'the highest tone wins');
  assert.equal(nav.querySelectorAll('[data-workbench-panel-group-dot]').length, 1);
  dots.set(EXP, null); dots.set(CFG, null); await flush();
  assert.equal(dot(), null, 'looked at: the group dot goes with the panel dots');
  assert.equal(glyph().style.position, '', 'the glyph style is restored');
  mounted.dispose();
});

test('the dot is put back when React re-renders the group, and left alone when the group is ambiguous or gone', { skip }, async () => {
  const { document, nav } = sidebar();
  const dots = createPanelDots(); dots.set(EXP, 'blue');
  const mounted = mountPanelGroupDot({ document, dots }); await flush();
  assert.ok(nav.querySelector('[data-workbench-panel-group-dot]'));
  const group = nav.querySelector('button[aria-haspopup="menu"]');
  group.replaceWith(group.cloneNode(true)); // a re-mount drops the owned child with the old node only if React rebuilt it
  nav.querySelector('button[aria-haspopup="menu"] [data-workbench-panel-group-dot]')?.remove();
  await flush();
  assert.equal(nav.querySelectorAll('[data-workbench-panel-group-dot]').length, 1, 'restored after the node was rebuilt');
  nav.querySelector('button[aria-haspopup="menu"]').remove(); await flush();
  assert.equal(document.querySelectorAll('[data-workbench-panel-group-dot]').length, 0, 'no group row: nothing is added');
  mounted.dispose();
  const twice = sidebar({ groupButtons: 2 });
  const d2 = createPanelDots(); d2.set(EXP, 'red');
  const m2 = mountPanelGroupDot({ document: twice.document, dots: d2 }); await flush();
  assert.equal(twice.document.querySelectorAll('[data-workbench-panel-group-dot]').length, 0, 'two matching rows: nothing is touched');
  m2.dispose();
});

test('English label, aria text, and dispose removes the dot and the observer', { skip }, async () => {
  const { document, nav } = sidebar({ lang: 'en', label: 'Panels' });
  const dots = createPanelDots(); dots.set(CFG, 'blue');
  const mounted = mountPanelGroupDot({ document, dots }); await flush();
  assert.equal(nav.querySelector('[data-workbench-panel-group-dot]').getAttribute('aria-label'), 'New activity in panels');
  mounted.dispose();
  assert.equal(document.querySelectorAll('[data-workbench-panel-group-dot]').length, 0);
  assert.equal(nav.querySelector('button[aria-haspopup="menu"] > span').style.position, '');
  dots.set(CFG, 'red'); await flush();
  assert.equal(document.querySelectorAll('[data-workbench-panel-group-dot]').length, 0, 'disposed: later changes add nothing');
});
