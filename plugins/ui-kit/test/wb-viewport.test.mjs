import test from 'node:test';
import assert from 'node:assert/strict';
import { bindConversationViewport } from '../src/wb-viewport.js';

// A tiny stand-in for the DOM pieces the helper touches: rect-bearing nodes, attributes, inline style, closest(), observers.
function node(rect, extra = {}) {
  const attrs = new Map();
  return Object.assign({
    style: { removeProperty(name) { delete this[name]; } },
    scrollTop: 0, scrollLeft: 0,
    getBoundingClientRect: () => ({ top: rect.top, bottom: rect.bottom ?? rect.top + (rect.height ?? 0), height: rect.height ?? (rect.bottom - rect.top) }),
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k),
  }, extra);
}
function fixture({ inConversation = true } = {}) {
  const seat = node({ top: 580, height: 120 });
  const host = node({ top: 0, bottom: 700 }, { querySelector: (sel) => (sel === '[data-composer-seat]' ? seat : null) });
  const owner = node({ top: 0, bottom: 700 });
  owner.style.overflow = '';
  const el = node({ top: 20, height: 0 }, {
    parentElement: node({ top: 0, bottom: 700 }),
    closest: (sel) => (!inConversation ? null : sel === '[data-conversation-scroll]' ? owner : sel === '[data-conversation-content]' ? host : null),
  });
  const listeners = new Map();
  const observed = [];
  const win = {
    innerHeight: 700, visualViewport: null,
    addEventListener: (k, f) => listeners.set(k, f), removeEventListener: (k) => listeners.delete(k),
    ResizeObserver: class { constructor(cb) { this.cb = cb; } observe(n) { observed.push(n); } disconnect() { observed.length = 0; } },
  };
  return { el, owner, seat, win, listeners, observed };
}

test('a page in a conversation tab gets the overlay marker, a locked outer scroller and a height that ends above the composer', () => {
  const f = fixture();
  f.owner.scrollTop = 300;
  const stop = bindConversationViewport(f.el, { window: f.win });
  assert.equal(f.el.hasAttribute('data-conversation-composer-overlay'), true);
  assert.equal(f.owner.style.overflow, 'hidden');
  assert.equal(f.owner.scrollTop, 0);
  assert.equal(f.el.style.height, '544px'); // seat top 580 - 16 gap - page top 20
  assert.ok(f.observed.includes(f.owner) && f.observed.includes(f.seat));
  assert.ok(f.listeners.has('resize'));
  stop();
  assert.equal(f.el.hasAttribute('data-conversation-composer-overlay'), false);
  assert.equal(f.owner.style.overflow, '');
  assert.equal(f.owner.scrollTop, 300);
  assert.equal(f.el.style.height, undefined);
  assert.equal(f.listeners.size, 0);
});

test('the height follows the composer when it grows', () => {
  const f = fixture();
  bindConversationViewport(f.el, { window: f.win });
  f.seat.getBoundingClientRect = () => ({ top: 500, bottom: 700, height: 200 });
  f.listeners.get('resize')();
  assert.equal(f.el.style.height, '464px');
});

test('outside a conversation tab nothing is touched unless the viewport fallback is asked for', () => {
  const f = fixture({ inConversation: false });
  const stop = bindConversationViewport(f.el, { window: f.win });
  assert.equal(f.el.hasAttribute('data-conversation-composer-overlay'), false);
  assert.equal(f.el.style.height, undefined);
  stop();
  const g = fixture({ inConversation: false });
  bindConversationViewport(g.el, { window: g.win, viewportFallback: true });
  assert.equal(g.el.hasAttribute('data-conversation-composer-overlay'), false);
  assert.equal(g.el.style.height, '680px'); // window bottom 700 - page top 20
});

test('missing element or window is a no-op', () => {
  assert.doesNotThrow(() => bindConversationViewport(null)());
  assert.doesNotThrow(() => bindConversationViewport(fixture().el, { window: null, ...{} })());
});
