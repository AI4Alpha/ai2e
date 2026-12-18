import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
const between = (start, end) => {
  const a = client.indexOf(start), b = client.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return client.slice(a, b);
};
// A narrow DOM port, not a Host or layout-engine simulation. Only selector forms
// used by the actual source functions below are supported; unknown forms fail.
class Element {
  constructor(tag, attrs = {}, text = '') { this.tag = tag; this.attrs = { ...attrs }; this.children = []; this.parentElement = null; this.nodeType = 1; this.text = text; this.style = { order: '', display: '' }; this.dataset = {}; }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node); } }
  get nextElementSibling() { return this.parentElement?.children[this.parentElement.children.indexOf(this) + 1] || null; }
  get textContent() { return this.text + this.children.map(n => n.textContent).join(''); }
  get classList() { return { contains: name => (this.attrs.class || '').split(/\s+/).includes(name), remove() {} }; }
  getAttribute(name) { return this.attrs[name] ?? null; }
  matches(selector) {
    return selector.split(',').some(part => {
      const s = part.trim(), tag = s.match(/^[a-z]+/)?.[0];
      if (s.startsWith('.')) return this.classList.contains(s.slice(1));
      assert.match(s, /^[a-z]*(?:\[[^\]]+\])*$/);
      if (tag && tag !== this.tag) return false;
      return [...s.matchAll(/\[([\w-]+)(?:(\*?=)"([^"]*)")?\]/g)].every(([, key, op, value]) => {
        const actual = this.getAttribute(key);
        return actual !== null && (!op || (op === '*=' ? actual.includes(value) : actual === value));
      });
    });
  }
  closest(selector) { for (let n = this; n; n = n.parentElement) if (n.matches(selector)) return n; return null; }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > ')) return this.children.filter(n => n.matches(selector.slice(9)));
    const found = [];
    const walk = n => { for (const child of n.children) { if (selector.split(',').some(part => { const bits = part.trim().split(/ (?=[a-z])/); return child.matches(bits.at(-1)) && (bits.length === 1 || child.parentElement?.closest(bits[0])); })) found.push(child); walk(child); } };
    walk(this); return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}
const el = (...args) => new Element(...args);
const defaultOrder = JSON.parse(readFileSync(new URL('../../workbench/default-layout.json', import.meta.url), 'utf8')).layout.scopes.tabs.order;
function harness(order = defaultOrder) {
  const body = el('body'), list = el('div', { 'data-conversation-tabs': '', role: 'tablist' }); body.append(list);
  let current = { order: [...order], hidden: [] }, aliases = { ssh: 'host:ssh', 'ssh-terminal': 'host:ssh-terminal' };
  const state = { found: {}, decorated: new Map(), listenerCleanup: [], passTimes: [] };
  const sandbox = {
    document: { body, querySelector: s => body.querySelector(s), querySelectorAll: s => body.querySelectorAll(s) },
    window: {}, state, observer: null, HOST_ACTION_PREFIX: 'dso-host-',
    readScope: () => ({ order: [...current.order], hidden: [...current.hidden] }),
    writeScope: (_scope, next) => { current = next; },
    readAliases: () => ({ ...aliases }), writeAliases: (_scope, next) => { aliases = next; },
    closeSettingsMoreMenu() {}, readPanelEntries: () => [],
  };
  for (const name of ['cancelContextMoreTimer', 'clearHostActionButtons', 'clearContextMenu', 'clearRowMenuStyles', 'removeHeaderMenuBlock', 'cancelGesture']) sandbox[name] = () => {};
  const source = between('function elementChildren(', 'function collectOutlet(')
    + between('function collectUnitsFromUnits(', 'function collectRight(')
    + between('  function remember(element)', '  // The settings nav')
    + between('  function normalizedLayout(scope)', '  // 0.5.4 appended')
    + between('function isSameOrder(', 'function setOrder(')
    + between('  function applyFound(found)', '  function pass(force)')
    + between('  function stop()', '  function subscribe(listener)');
  vm.createContext(sandbox); vm.runInContext(source, sandbox);
  const project = () => { const found = sandbox.collectTabs(); sandbox.assignIds(found.rows, [], 'tabs'); state.found.tabs = found; sandbox.applyFound(found); return found; };
  return { body, list, state, sandbox, project, current: () => current };
}
const tab = (id, text) => el('button', { role: 'tab', 'data-view': id, 'aria-label': text }, text);
const sshButton = label => el('button', { type: 'button', 'data-dsh-ssh-ops-tab': 'true', 'aria-label': label, 'aria-pressed': 'false', title: 'Open SSH' }, 'SSH');

test('actual collector adopts only marked conversation SSH, with stable identity across labels and aliases', () => {
  const h = harness(), ssh = sshButton('SSH 终端'), ordinary = el('button', { 'aria-label': 'SSH Terminal' }, 'SSH');
  h.list.append(tab('chat', '对话'), ssh, ordinary, tab('trajectory', '轨迹'));
  let clicks = 0; ssh.onclick = () => clicks++;
  const click = ssh.onclick;
  for (const label of ['SSH 终端', 'SSH Terminal', 'SSH Terminal: connected']) {
    ssh.attrs['aria-label'] = label;
    const found = h.project();
    assert.deepEqual(Array.from(found.rows, row => row.id), ['chat', 'host:ssh', 'trajectory']);
    assert.equal(ssh.style.order, String(defaultOrder.indexOf('host:ssh') * 2 + 1)); assert.equal(ordinary.style.order, '');
    assert.ok(found.rows.filter(row => row.target !== ssh).every(row => Number(row.unit.style.order) < Number(ssh.style.order)));
    assert.equal(ssh.getAttribute('role'), null); assert.equal(ssh.getAttribute('aria-label'), label);
    assert.equal(ssh.getAttribute('aria-pressed'), 'false'); assert.equal(ssh.onclick, click);
  }
  ssh.onclick(); assert.equal(clicks, 1);
  const outside = sshButton('SSH Terminal'); h.body.append(outside);
  assert.equal(h.sandbox.isSshTabButton(outside), false);
  assert.equal(h.sandbox.deriveId(outside, 'SSH Terminal'), 'host:ssh-terminal');
  assert.equal(h.sandbox.collectUnitsFromUnits([outside], { tabsOnly: true }).rows.length, 0);
  assert.equal(h.sandbox.deriveId(ordinary, 'SSH Terminal'), 'host:ssh-terminal');
});

test('custom SSH order survives repeated projection; stop restores decorations without replacing the button', () => {
  const h = harness(['host:ssh', 'chat', 'trajectory']), ssh = sshButton('SSH Terminal');
  ssh.style.order = '9'; ssh.style.display = 'inline-flex'; const click = () => {}; ssh.onclick = click;
  h.list.append(tab('chat', 'Conversation'), tab('trajectory', 'Trajectory'), ssh);
  h.project(); h.project();
  assert.equal(ssh.style.order, '1'); assert.equal(h.current().order[0], 'host:ssh');
  h.sandbox.stop();
  assert.equal(ssh.style.order, '9'); assert.equal(ssh.style.display, 'inline-flex');
  assert.equal(ssh.dataset.dsoKey, undefined); assert.equal(ssh.onclick, click);
  assert.equal(h.list.children.at(-1), ssh); assert.equal(ssh.getAttribute('role'), null);
});

test('legacy translated SSH ids preserve custom position and tucked state across languages', () => {
  for (const oldId of ['host:ssh-terminal', 'host:ssh-终端']) {
    const h = harness([oldId, 'trajectory', 'chat']), ssh = sshButton(oldId.endsWith('terminal') ? 'SSH 终端' : 'SSH Terminal');
    h.list.append(tab('chat', 'Conversation'), ssh, tab('trajectory', 'Trajectory'));
    h.sandbox.writeScope('tabs', { order: [oldId, 'trajectory', 'chat'], hidden: [oldId] });
    h.project(); h.project();
    assert.deepEqual(Array.from(h.current().order), ['trajectory', 'chat', 'host:ssh']);
    assert.deepEqual(Array.from(h.current().hidden), ['host:ssh']);
    assert.equal(ssh.style.display, 'none');
    // The projection stores tucked rows last; untucking preserves the saved visible position.
    const visible = harness([oldId, 'trajectory', 'chat']);
    visible.list.append(tab('chat', 'Conversation'), sshButton('SSH Terminal'), tab('trajectory', 'Trajectory'));
    visible.project();
    assert.deepEqual(Array.from(visible.current().order), ['host:ssh', 'trajectory', 'chat']);
  }
});

test('ambiguous legacy SSH records are not guessed or removed', () => {
  const order = ['host:ssh-terminal', 'chat', 'host:ssh-终端'];
  const h = harness(order); h.list.append(tab('chat', 'Conversation'), sshButton('SSH Terminal'));
  const found = h.sandbox.collectTabs(); h.sandbox.assignIds(found.rows, [], 'tabs');
  assert.equal(h.sandbox.migrateScopeIds(found), 0);
  assert.deepEqual(h.current().order, order);
});

test('actual sidebar collector yields to both owner labels without writes; native list and other regions still collect', () => {
  for (const label of ['面板', 'Panels']) {
    const h = harness(), nav = el('nav', { class: 'hHd-Xa_panelList' }), row = el('button', { 'aria-label': 'Review' });
    const group = el('button', { 'aria-label': label, 'aria-haspopup': 'menu' }); nav.append(row, group); h.body.append(nav);
    for (let i = 0; i < 5; i++) assert.equal(h.sandbox.collectSidebar({}), null);
    assert.equal(row.style.order, ''); assert.deepEqual(row.dataset, {});
    h.list.append(tab('chat', 'Conversation'), sshButton('SSH Terminal'));
    assert.equal(h.sandbox.collectTabs().rows.length, 2);
  }
  const h = harness(), nav = el('nav', { class: 'hHd-Xa_panelList' });
  nav.append(el('button', { 'aria-label': 'Review' })); h.body.append(nav);
  assert.equal(h.sandbox.collectSidebar({}).rows.length, 1);
});
