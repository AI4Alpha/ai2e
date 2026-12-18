// WbSelect through real React events in jsdom, and the shared CSS text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createWbSelect } from '../src/wb-select.js';
import { WB_CSS } from '../src/wb-css.js';

const require = createRequire(import.meta.url);
let React, createRoot, JSDOM;
try {
  React = require('react');
  ({ createRoot } = require('react-dom/client'));
  ({ JSDOM } = require('jsdom'));
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND') throw error;
}
const skip = !(React?.act && createRoot && JSDOM) && 'development React and jsdom not installed';

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Bravo', disabled: true },
  { value: 'c', label: 'Charlie', description: 'third' },
  { value: 'd', label: 'Delta' },
];

function mount(t, { options = OPTIONS, initial = 'a', rect = { left: 40, top: 100, width: 180, height: 28 }, innerHeight = 768, extra = {} } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  const { window } = dom;
  const { document } = window;
  const saved = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(window, 'innerHeight', { value: innerHeight, configurable: true });
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  const box = (r) => ({ left: r.left, top: r.top, right: r.left + r.width, bottom: r.top + r.height, width: r.width, height: r.height, x: r.left, y: r.top });
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('wb-select')) return box(rect);
    if (this.classList.contains('wb-menu')) return box({ left: 0, top: 0, width: Math.max(parseFloat(this.style.minWidth) || 0, 120), height: 200 });
    return box({ left: 0, top: 0, width: 0, height: 0 });
  };
  Object.defineProperty(window.HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return this.classList.contains('wb-menu') ? 198 : 0; } });
  const WbSelect = createWbSelect(React);
  const changes = [];
  const opens = [];
  function Harness() {
    const [value, setValue] = React.useState(initial);
    return React.createElement('div', null,
      React.createElement('button', { id: 'outside' }, 'outside'),
      React.createElement(WbSelect, { options, value, 'aria-label': 'Pick', onChange: (v) => { changes.push(v); setValue(v); }, onOpenChange: (o) => opens.push(o), ...extra }));
  }
  const container = document.getElementById('root');
  const root = createRoot(container);
  t.after(async () => {
    await React.act(() => root.unmount());
    window.close();
    for (const [key, value] of [['window', saved.window], ['document', saved.document], ['IS_REACT_ACT_ENVIRONMENT', saved.act]]) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  });
  const api = {
    window, document, changes, opens,
    trigger: () => container.querySelector('[role=combobox]'),
    menu: () => container.querySelector('[role=listbox]'),
    options: () => [...container.querySelectorAll('[role=option]')],
    render: () => React.act(() => root.render(React.createElement(Harness))),
    click: (el) => React.act(() => el.click()),
    key: (key, el) => React.act(() => { (el || api.trigger()).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); }),
    fire: (target, type, init) => React.act(() => { target.dispatchEvent(new window.Event(type, { bubbles: true, ...init })); }),
    cursor: () => api.options().findIndex((o) => o.classList.contains('is-cursor')),
    labels: () => api.options().map((o) => o.querySelector('.wb-option-label').textContent),
  };
  return api;
}

test('closed trigger is a combobox showing the selected label; the list is not rendered', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  const trigger = ui.trigger();
  assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.getAttribute('aria-label'), 'Pick');
  assert.equal(trigger.textContent, 'Alpha');
  assert.equal(ui.menu(), null);
});

test('combobox preserves explicit ARIA validation states and omits unset states', { skip }, async (t) => {
  const extra = { 'aria-invalid': true, 'aria-required': true };
  const ui = mount(t, { extra });
  for (const value of [true, false, undefined]) {
    extra['aria-invalid'] = value;
    extra['aria-required'] = value;
    await ui.render();
    for (const attribute of ['aria-invalid', 'aria-required']) {
      assert.equal(ui.trigger().getAttribute(attribute), value === undefined ? null : String(value));
    }
  }
});

test('label and description references reach the trigger and list naming', { skip }, async (t) => {
  const extra = { id: 'field', 'aria-label': undefined, 'aria-labelledby': 'field-label', 'aria-describedby': 'field-error' };
  const ui = mount(t, { extra });
  await ui.render();
  const label = ui.document.createElement('span'); label.id = 'field-label'; label.textContent = 'Field';
  const error = ui.document.createElement('span'); error.id = 'field-error'; error.textContent = 'Choose a value';
  ui.document.body.append(label, error);
  assert.equal(ui.trigger().id, 'field');
  assert.equal(ui.trigger().getAttribute('aria-describedby'), error.id);
  await ui.click(ui.trigger());
  assert.equal(ui.menu().getAttribute('aria-labelledby'), label.id);
  extra['aria-describedby'] = undefined;
  await ui.render();
  assert.equal(ui.trigger().hasAttribute('aria-describedby'), false);
});

test('click opens the listbox with options, selected state and a check on the selected row', { skip }, async (t) => {
  const ui = mount(t, { initial: 'c' });
  await ui.render();
  await ui.click(ui.trigger());
  assert.equal(ui.trigger().getAttribute('aria-expanded'), 'true');
  assert.equal(ui.trigger().getAttribute('aria-controls'), ui.menu().id);
  assert.deepEqual(ui.labels(), ['Alpha', 'Bravo', 'Charlie', 'Delta']);
  assert.deepEqual(ui.options().map((o) => o.getAttribute('aria-selected')), ['false', 'false', 'true', 'false']);
  assert.deepEqual(ui.options().map((o) => !!o.querySelector('.wb-option-check')), [false, false, true, false]);
  assert.equal(ui.options()[2].querySelector('.wb-option-desc').textContent, 'third');
  assert.equal(ui.cursor(), 2, 'cursor starts on the selected option');
  assert.equal(ui.trigger().getAttribute('aria-activedescendant'), ui.options()[2].id);
  await ui.click(ui.trigger());
  assert.equal(ui.menu(), null, 'clicking the trigger again closes it');
});

test('clicking an option reports its original value, closes and shows the new label', { skip }, async (t) => {
  const ui = mount(t, { options: [{ value: 5, label: 'Five' }, { value: 60, label: 'Sixty' }], initial: 5 });
  await ui.render();
  await ui.click(ui.trigger());
  await ui.click(ui.options()[1]);
  assert.deepEqual(ui.changes, [60], 'numeric values stay numbers');
  assert.equal(ui.menu(), null);
  assert.equal(ui.trigger().textContent, 'Sixty');
  await ui.click(ui.trigger());
  await ui.click(ui.options()[1]);
  assert.deepEqual(ui.changes, [60], 'choosing the current value is not a change');
});

test('keyboard: arrows open and move (skipping disabled), Home/End, Enter selects, Esc closes without selecting', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  await ui.key('ArrowDown');
  assert.ok(ui.menu(), 'ArrowDown opens');
  assert.equal(ui.cursor(), 0);
  await ui.key('ArrowDown');
  assert.equal(ui.cursor(), 2, 'disabled Bravo is skipped');
  await ui.key('ArrowDown');
  assert.equal(ui.cursor(), 3);
  await ui.key('ArrowDown');
  assert.equal(ui.cursor(), 0, 'wraps');
  await ui.key('ArrowUp');
  assert.equal(ui.cursor(), 3);
  await ui.key('Home');
  assert.equal(ui.cursor(), 0);
  await ui.key('End');
  assert.equal(ui.cursor(), 3);
  await ui.key('Escape');
  assert.equal(ui.menu(), null);
  assert.deepEqual(ui.changes, []);
  await ui.key('Enter');
  assert.ok(ui.menu(), 'Enter opens');
  await ui.key('ArrowDown');
  await ui.key('Enter');
  assert.deepEqual(ui.changes, ['c']);
  assert.equal(ui.menu(), null);
  assert.equal(ui.document.activeElement === ui.trigger() || ui.document.activeElement === ui.document.body, true);
  await ui.key(' ');
  assert.ok(ui.menu(), 'Space opens');
  await ui.key('Tab');
  assert.equal(ui.menu(), null, 'Tab closes');
});

test('Esc is consumed by the open menu so a parent popup does not also close', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  let reached = false;
  ui.document.addEventListener('keydown', () => { reached = true; });
  await ui.key('ArrowDown');
  reached = false;
  await ui.key('Escape');
  assert.equal(ui.menu(), null);
  assert.equal(reached, false);
});

test('pointerdown outside closes; inside the root does not', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  await ui.click(ui.trigger());
  await ui.fire(ui.options()[0], 'pointerdown');
  assert.ok(ui.menu(), 'inside the menu keeps it open');
  await ui.fire(ui.document.getElementById('outside'), 'pointerdown');
  assert.equal(ui.menu(), null);
  assert.deepEqual(ui.opens, [true, false]);
});

test('disabled options cannot be chosen', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  await ui.click(ui.trigger());
  assert.equal(ui.options()[1].getAttribute('aria-disabled'), 'true');
  await ui.click(ui.options()[1]);
  assert.ok(ui.menu(), 'still open after clicking a disabled option');
  assert.deepEqual(ui.changes, []);
});

test('a disabled select does not open', { skip }, async (t) => {
  const off = mount(t, { extra: { disabled: true } });
  await off.render();
  assert.equal(off.trigger().disabled, true);
  await off.click(off.trigger());
  assert.equal(off.menu(), null);
});

test('a select without options is disabled', { skip }, async (t) => {
  const empty = mount(t, { options: [] });
  await empty.render();
  assert.equal(empty.trigger().disabled, true);
});

test('placeholder shows when no option matches the value', { skip }, async (t) => {
  const ui = mount(t, { initial: 'zzz', extra: { placeholder: 'Choose' } });
  await ui.render();
  assert.equal(ui.trigger().textContent, 'Choose');
  assert.ok(ui.trigger().querySelector('.wb-select-placeholder'));
});

test('menu is fixed, at least as wide as the trigger, and below it', { skip }, async (t) => {
  const below = mount(t, { rect: { left: 40, top: 100, width: 180, height: 28 } });
  await below.render();
  await below.click(below.trigger());
  const menu = below.menu();
  assert.equal(menu.style.minWidth, '180px');
  assert.equal(menu.style.left, '40px');
  assert.equal(menu.style.top, '132px', 'trigger bottom 128 + 4 gap');
  assert.equal(menu.style.visibility, 'visible');
  assert.equal(menu.style.maxWidth, '180px', 'options with a description wrap inside the trigger width');
});

test('menu without descriptions is not width-capped', { skip }, async (t) => {
  const ui = mount(t, { options: OPTIONS.filter((o) => !o.description) });
  await ui.render();
  await ui.click(ui.trigger());
  assert.equal(ui.menu().style.maxWidth, '');
});

test('menu flips above the trigger when there is more room above', { skip }, async (t) => {
  const up = mount(t, { rect: { left: 40, top: 700, width: 180, height: 28 }, innerHeight: 768 });
  await up.render();
  await up.click(up.trigger());
  const menu = up.menu();
  assert.equal(Number.parseFloat(menu.style.top) + 200 + 4, 700, 'menu bottom sits 4px above the trigger');
});

test('a containing block offset (transform, contain) is compensated', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  const proto = ui.window.HTMLElement.prototype.getBoundingClientRect;
  ui.window.HTMLElement.prototype.getBoundingClientRect = function () {
    const r = proto.call(this);
    if (!this.classList.contains('wb-menu')) return r;
    // an ancestor starting at (10, 20) in the viewport: the menu at left:0/top:0 lands there
    const l = 10 + (parseFloat(this.style.left) || 0);
    const tp = 20 + (parseFloat(this.style.top) || 0);
    return { ...r, left: l, top: tp, right: l + r.width, bottom: tp + r.height };
  };
  await ui.click(ui.trigger());
  assert.equal(ui.menu().style.left, '30px', '40 - 10');
  assert.equal(ui.menu().style.top, '112px', '132 - 20');
});

test('scroll and resize close the menu, except scrolling inside the menu itself', { skip }, async (t) => {
  const ui = mount(t);
  await ui.render();
  await ui.click(ui.trigger());
  await ui.fire(ui.menu(), 'scroll', { bubbles: false });
  assert.ok(ui.menu(), 'menu scroll keeps it open');
  await ui.fire(ui.document.getElementById('outside'), 'scroll', { bubbles: false });
  assert.equal(ui.menu(), null, 'any other scroll closes');
  await ui.click(ui.trigger());
  assert.ok(ui.menu());
  await React.act(() => { ui.window.dispatchEvent(new ui.window.Event('resize')); });
  assert.equal(ui.menu(), null);
});

test('shared CSS: wb- classes only, host tokens only, no remote resources', () => {
  for (const name of ['wb-btn', 'wb-btn-primary', 'wb-btn-ghost', 'wb-icon-btn', 'wb-input', 'wb-select', 'wb-menu', 'wb-option', 'wb-tag', 'wb-tag-warn']) {
    assert.ok(WB_CSS.includes('.' + name), name);
  }
  const selectors = WB_CSS.replace(/\{[^}]*\}/g, '{}').match(/\.[a-z][\w-]*/g);
  assert.ok(selectors.length > 40);
  for (const sel of selectors) assert.ok(sel.startsWith('.wb-') || /^\.is-/.test(sel), sel);
  assert.ok(!/https?:|url\(|@import/.test(WB_CSS));
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(WB_CSS), 'no hex colors');
  const colors = WB_CSS.match(/var\(--[\w-]+/g).map((v) => v.slice(4));
  assert.ok(colors.length > 20);
  for (const c of colors) assert.ok(c.startsWith('--dsw-alias-'), c);
  assert.match(WB_CSS, /\.wb-btn,\.wb-icon-btn\{[^}]*height:28px/);
  assert.match(WB_CSS, /\.wb-input\{[^}]*height:28px/);
  assert.match(WB_CSS, /\.wb-select\{[^}]*height:28px/);
  assert.match(WB_CSS, /\.wb-menu\{position:fixed/);
});

test('the stylesheet defines exactly two control tiers: standard 28px and compact 22px', async () => {
  const { WB_CSS } = await import('../src/wb-css.js');
  assert.match(WB_CSS, /\.wb-btn,\.wb-icon-btn\{[^}]*height:28px/, 'standard button height');
  assert.match(WB_CSS, /\.wb-icon-btn\{width:28px/, 'standard icon button width');
  assert.match(WB_CSS, /\.wb-btn-sm\{height:22px/, 'compact button height');
  assert.match(WB_CSS, /\.wb-icon-btn\.wb-btn-sm\{width:22px/, 'compact icon button width');
  assert.match(WB_CSS, /\.wb-select-sm \.wb-select\{height:22px/, 'compact select trigger');
  const heights = [...new Set([...WB_CSS.matchAll(/(?<![-\w])height:(\d+)px/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  assert.deepEqual(heights, [20, 22, 28, 32], 'only tag 20, compact 22, standard 28 and page-header 32 (menu options are 28): ' + heights.join(','));
  assert.match(WB_CSS, /\.wb-btn-lg\{height:32px/, 'page-header button height');
  assert.match(WB_CSS, /\.wb-icon-btn\.wb-btn-lg\{width:32px/, 'page-header icon button');
  assert.match(WB_CSS, /\.wb-select-lg \.wb-select\{height:32px/, 'page-header select trigger');
});
