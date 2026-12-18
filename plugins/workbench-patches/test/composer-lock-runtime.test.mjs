import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { PATCHES, sha256 } from '../maintenance/apply.mjs';

// Supply pristine published src/client.js fixtures. Never read a live profile.
// Render the real patched component and execute its actual effects/callbacks,
// rather than treating the presence of a guard in source as behavior evidence.
function sourceFor(t, version, input) {
  const entry = PATCHES.find(row => row.pkg === 'dsh-ide-git' && row.version === version);
  const original = fs.readFileSync(input);
  assert.equal(sha256(original), entry.hashes['src/client.js'].sha256);
  const dir = fs.mkdtempSync(join(tmpdir(), 'wb-composer-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'src/client.js');
  fs.mkdirSync(dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  // patch only the client portion; sibling Host changes are tested separately.
  const definition = fs.readFileSync(new URL('../maintenance/' + entry.file, import.meta.url), 'utf8').split('--- a/src/host/')[0];
  const result = spawnSync('patch', ['-p1', '-f', '-s', '--fuzz=0'], { cwd: dir, input: definition, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const source = fs.readFileSync(file, 'utf8');
  assert.equal(sha256(source), entry.hashes['src/client.js'].patchedSha256);
  return source;
}

function harness(source, { blank = true, remembered = '/p/main/sub' } = {}) {
  const checkout = '/p/main', nested = checkout + '/sub';
  const data = { isRepo: true, repos: [{ path: checkout, kind: 'workspace' }, { path: nested, kind: 'nested' }] };
  const listeners = new Set(), composerRepoWatchers = new Set(), composerBranchWatchers = new Set();
  const requests = [], deferred = [];
  const summary = { origin: 'main', branch: 'develop', changes: { staged: [], unstaged: [], untracked: [] } };
  const session = { id: 's1', cwd: checkout, blank };
  const ctx = { get: name => name === 'sessions' ? { list: { getSnapshot: () => ({ byId: { s1: session } }), subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } } } : undefined };
  const states = [], refs = [], effects = [], queue = [];
  let cursor = 0, dirty = true, tree;
  const useState = initial => {
    const i = cursor++;
    if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
    return [states[i], next => { const value = typeof next === 'function' ? next(states[i]) : next; if (!Object.is(value, states[i])) { states[i] = value; dirty = true; } }];
  };
  const useRef = current => { const i = cursor++; return refs[i] ??= { current }; };
  const useEffect = (fn, deps) => {
    const i = cursor++, old = effects[i];
    if (!old || deps.length !== old.deps.length || deps.some((value, j) => !Object.is(value, old.deps[j]))) {
      queue.push(() => { old?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; });
    }
  };
  const request = async (op, payload) => {
    requests.push({ op, payload });
    if (op === 'repos') return data;
    if (op === 'summary') return summary;
    if (op === 'openRepo') return await new Promise(resolve => deferred.push(resolve));
    if (op === 'branches') return { local: [], remote: [], tags: [] };
    return {};
  };
  const E = (type, props, ...children) => ({ type, props: { ...props, children } });
  const bindings = {
    useState, useRef, useEffect, E, ctx, composerRepoWatchers, composerBranchWatchers,
    composerStatusEnabled: () => true, sessionCwdOf: (_ctx, id) => id === 's1' ? session.cwd : undefined,
    readPaintRepos: () => data, readRememberedRepo: () => remembered,
    workspaceRepoOf: value => value.repos.find(row => row.kind === 'workspace')?.path ?? null,
    subscribeRailConfig: () => () => {}, request, writePaintRepos() {}, readManualRepos: () => [],
    readPaintPage: () => ({ summary }), mergePaintPage() {}, composerFingerprintOf: () => '',
    COMPOSER_POLL_MS: 30000, COMPOSER_STATS_MS: 30000, COMPOSER_ERROR_TTL_MS: 5000,
    setInterval: () => 1, clearInterval() {}, setTimeout: () => 1, clearTimeout() {},
    document: { addEventListener() {}, removeEventListener() {} },
    baseNameOf: value => String(value).split('/').pop(), composerFileSplitOf: () => ({ added: 0, deleted: 0 }),
    gitPanelSeatOf: () => null, Icon: 'Icon', ComposerMarqueeName: 'ComposerMarqueeName', SearchPicker: 'SearchPicker', ComposerBranchMenu: 'ComposerBranchMenu',
    tx: (_key, _zh, en) => en, fill: text => text,
    rememberRepoShared(_id, path) { remembered = path; }, rememberManualRepo() {},
    notifyBranchSwitched() {}, visiblePanelSeatOf: () => null, requestPanelReveal() {}, openGitPanel() {},
  };
  function block(start, end) { const from = source.indexOf(start); const to = source.indexOf(end, from + start.length); assert.ok(from >= 0 && to > from, start); return source.slice(from, to); }
  const helpers = block('    function wbPathKey(', '    /* workbench-worktree-switch:end */');
  const pick = block('    function composerPickRepoOf(', '    /* Long repository/branch names:');
  const component = block('    function ComposerGitStatus(props)', '    /* The conversation shell re-renders');
  const Component = new Function(...Object.keys(bindings), helpers + pick + component + ';return ComposerGitStatus;')(...Object.values(bindings));
  function flush() {
    let turns = 0;
    while (dirty) {
      assert.ok(turns++ < 30, 'render settles');
      dirty = false; cursor = 0;
      tree = Component({ ctx, sessionId: 's1', t: key => key });
      for (const run of queue.splice(0)) run();
    }
    return tree;
  }
  async function settle() { for (let i = 0; i < 8; i++) { await Promise.resolve(); flush(); } }
  function nodes(node = tree) { return !node || typeof node !== 'object' ? [] : [node, ...(node.props?.children ?? []).flat(Infinity).flatMap(value => nodes(value))]; }
  const pill = () => nodes().find(node => node.type === 'button' && node.props.children?.[0]?.props?.name === 'commit');
  const picker = () => nodes().find(node => node.type === 'SearchPicker');
  flush();
  return { checkout, nested, session, requests, deferred, pill, picker, flush, settle,
    notify() { for (const fn of listeners) fn(); flush(); },
    pickElsewhere(path) { for (const fn of composerRepoWatchers) fn('s1', path); flush(); },
    dispose() { for (const effect of effects) effect?.cleanup?.(); },
  };
}

for (const [version, env] of [['0.27.4', 'WORKBENCH_GIT_0274_CLIENT'], ['0.34.3', 'WORKBENCH_GIT_0343_CLIENT']]) {
  test(version + ': mounted composer closes repository menu on start and rejects retained callbacks', { skip: !process.env[env] }, async t => {
    const H = harness(sourceFor(t, version, process.env[env])); t.after(H.dispose);
    await H.settle();
    assert.equal(H.pill().props.disabled, false);
    H.pill().props.onClick(); H.flush();
    const stale = H.picker().props.onPick;
    const manual = H.picker().props.onOpenRepo;
    const pending = typeof manual === 'function' ? manual('/elsewhere') : null;
    H.session.blank = false; H.notify(); await H.settle();
    assert.equal(H.pill().props.disabled, true);
    assert.equal(H.picker(), undefined);
    stale(H.nested); H.flush();
    if (pending) {
      H.deferred[0]({ repo: { path: '/elsewhere' } });
      await assert.rejects(pending, /repository selection closed/);
    }
    await H.settle();
    const latest = H.requests.filter(row => row.op === 'summary').at(-1);
    assert.equal(latest.payload.repoRoot, H.checkout);
  });

  test(version + ': started composer ignores a shared repository change outside its fixed checkout', { skip: !process.env[env] }, async t => {
    const H = harness(sourceFor(t, version, process.env[env]), { blank: false }); t.after(H.dispose);
    await H.settle();
    assert.equal(H.pill().props.disabled, true);
    H.pickElsewhere('/elsewhere'); await H.settle();
    const latest = H.requests.filter(row => row.op === 'summary').at(-1);
    assert.equal(latest.payload.repoRoot, H.checkout, 'the disabled composer must not follow an arbitrary shared repo pick');
  });
}
