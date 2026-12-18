import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { createWbActionMenu } from '../src/wb-action-menu.js';

async function mount(t, extra = {}) {
  const dom = new JSDOM('<div id="root"></div><button id="outside">Outside</button>', { pretendToBeVisual: true });
  const saved = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { document } = dom.window;
  const root = createRoot(document.getElementById('root'));
  const ActionMenu = createWbActionMenu(React);
  const selections = [];
  const props = { label: 'Actions', items: [
    { key: 'a', label: 'Alpha', onSelect: () => selections.push('a') },
    { key: 'b', label: 'Bravo', disabled: true, onSelect: () => selections.push('b') },
    { key: 'c', label: 'Delete', danger: true, onSelect: () => selections.push('c') }
  ], ...extra };
  const render = () => React.act(() => root.render(React.createElement(ActionMenu, props)));
  let unmounted = false;
  const unmount = async () => { if (!unmounted) { await React.act(() => root.unmount()); unmounted = true; } };
  t.after(async () => { await unmount(); dom.window.close(); for (const [k,v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  await render();
  return { document, window: dom.window, props, selections, render, unmount,
    trigger: () => document.querySelector('[aria-haspopup="menu"]'),
    menu: () => document.querySelector('[role="menu"]'),
    items: () => [...document.querySelectorAll('[role="menuitem"]')],
    click: (el) => React.act(() => el.click()),
    key: async (el, key) => { const event = new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); await React.act(() => el.dispatchEvent(event)); return event; }
  };
}

test('outside dismiss never steals focus, internal scroll stays open, unmount removes listeners', async (t) => {
  const ui = await mount(t);
  await ui.click(ui.trigger());
  await React.act(() => ui.menu().dispatchEvent(new ui.window.Event('scroll', { bubbles: true })));
  assert.ok(ui.menu());
  const outside = ui.document.getElementById('outside');
  await React.act(() => outside.focus());
  await React.act(() => outside.dispatchEvent(new ui.window.Event('pointerdown', { bubbles: true })));
  assert.ok(ui.menu() === null);
  assert.equal(ui.document.activeElement, outside);
  await ui.click(ui.trigger());
  const removed = [];
  const remove = ui.document.removeEventListener.bind(ui.document);
  ui.document.removeEventListener = (...args) => { removed.push(args[0]); return remove(...args); };
  await ui.unmount();
  assert.ok(removed.includes('pointerdown'));
});

test('fixed placement flips, clamps and limits height without a minimum overflow', async (t) => {
  const ui = await mount(t);
  Object.defineProperties(ui.window, { innerWidth: { value: 240 }, innerHeight: { value: 180 } });
  ui.window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this.getAttribute('aria-haspopup') ? { left: 210, right: 238, top: 140, bottom: 168, width: 28, height: 28 }
      : { left: 0, top: 0, width: 120, height: 200 };
  };
  Object.defineProperty(ui.window.HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 400 });
  await ui.click(ui.trigger());
  assert.equal(ui.menu().style.position, 'fixed');
  assert.equal(ui.menu().style.left, '112px');
  assert.equal(ui.menu().style.top, '8px');
  assert.equal(ui.menu().style.maxHeight, '128px');
  assert.equal(ui.menu().style.overflowY, 'auto');
});

test('ArrowUp opens last, Escape is consumed and restores trigger, Tab closes without prevention', async (t) => {
  const ui = await mount(t);
  let escaped = 0;
  ui.document.addEventListener('keydown', () => escaped++);
  await ui.key(ui.trigger(), 'ArrowUp');
  assert.ok(ui.document.activeElement === ui.items()[2]);
  await ui.key(ui.document.activeElement, 'ArrowUp');
  assert.ok(ui.document.activeElement === ui.items()[0]);
  const escape = await ui.key(ui.document.activeElement, 'Escape');
  assert.equal(escape.defaultPrevented, true);
  assert.equal(escaped, 0);
  assert.ok(ui.document.activeElement === ui.trigger());
  assert.ok(ui.menu() === null);
  await ui.key(ui.trigger(), 'Enter');
  const tab = await ui.key(ui.document.activeElement, 'Tab');
  assert.equal(tab.defaultPrevented, false);
  assert.ok(ui.document.activeElement === ui.trigger(), 'Tab starts from live trigger, not a removed item');
  assert.ok(ui.menu() === null);
});

test('Enter, Space and click select once, restore focus before callback and preserve callback focus', async (t) => {
  const ui = await mount(t);
  const observed = [];
  ui.props.items[0].onSelect = () => {
    observed.push(ui.document.activeElement === ui.trigger());
    ui.document.getElementById('outside').focus();
  };
  for (const mode of ['Enter', ' ', 'click']) {
    await ui.click(ui.trigger());
    assert.equal(ui.items()[2].dataset.danger, 'true');
    await ui.click(ui.items()[1]);
    assert.ok(ui.menu());
    assert.deepEqual(ui.selections, []);
    if (mode === 'click') await ui.click(ui.items()[0]);
    else await ui.key(ui.items()[0], mode);
    assert.ok(ui.menu() === null);
    assert.equal(ui.document.activeElement.id, 'outside');
  }
  assert.deepEqual(observed, [true, true, true]);
});

test('disabled and empty triggers cannot open; all-disabled menus focus their menu safely', async (t) => {
  const ui = await mount(t, { disabled: true });
  await ui.click(ui.trigger());
  await ui.key(ui.trigger(), 'ArrowUp');
  assert.ok(ui.menu() === null);
  ui.props.disabled = false;
  ui.props.items = [];
  await ui.render();
  assert.equal(ui.trigger().disabled, true);
  ui.props.items = [{ key: 'x', label: 'Unavailable', disabled: true }];
  await ui.render();
  await ui.click(ui.trigger());
  assert.ok(ui.document.activeElement === ui.menu());
  await ui.key(ui.menu(), 'ArrowDown');
  await ui.key(ui.menu(), 'Enter');
  assert.ok(ui.menu());
  ui.props.disabled = true;
  await ui.render();
  assert.ok(ui.menu() === null);
});

test('custom icon trigger opens first enabled action; navigation wraps and skips disabled', async (t) => {
  const ui = await mount(t, { renderTrigger: (props) => React.createElement('button', { ...props, className: 'original-icon' }, '…') });
  assert.equal(ui.trigger().className, 'original-icon');
  assert.equal(ui.trigger().getAttribute('aria-expanded'), 'false');
  await ui.key(ui.trigger(), 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.items()[0]);
  await ui.key(ui.document.activeElement, 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.items()[2]);
  await ui.key(ui.document.activeElement, 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.items()[0]);
  await ui.key(ui.document.activeElement, 'End');
  assert.equal(ui.document.activeElement, ui.items()[2]);
  await ui.key(ui.document.activeElement, 'Home');
  assert.equal(ui.document.activeElement, ui.items()[0]);
});
