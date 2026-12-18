import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { PATCHES } from '../maintenance/apply.mjs';

// A4A-2199 / A4A-2204: run the exact sidebar projection and grouping code shipped in the version-pinned patch.
const patchText = fs.readFileSync(new URL('../maintenance/dsh-git-worktree-0.12.5.patch', import.meta.url), 'utf8');
const patchLines = patchText.split('\n');
function patchedBlock(start, stop) {
  const begin = patchLines.findIndex(line => line.includes(start));
  const end = patchLines.findIndex((line, i) => i > begin && line.includes(stop));
  assert.ok(begin > 0 && end > begin, start);
  return patchLines.slice(begin, end).filter(line => line.startsWith('+') || line.startsWith(' ')).map(line => line.slice(1)).join('\n');
}
function helpers(fetchImpl = async () => { throw new Error('no network'); }) {
  const body = patchedBlock('workbench-worktree-tree:begin', 'workbench-worktree-tree:end');
  const group = patchedBlock('function groupByWorkspace(list, workspaces, archived, archivedFilter, ungroupedOrder, projection)', 'function visiblePendingKind');
  // These small dependencies represent unchanged upstream row construction and visibility.
  const native = {
    owningGroupKey: (workspaces, id) => workspaces.find(w => w.sessionIds.includes(id))?.workspaceId ?? '',
    mainSessionId: list => list.ids.find(id => list.byId[id]?.retainedBy?.mainView > 0),
    sessionVisible: (session, current, archived, filter) => session.origin !== 'subagent' && (!session.blank || session.id === current) && (filter === 'show' || (filter === 'only') === archived.has(session.id)),
    orderedUngrouped: members => members,
    buildGroup: (key, workspaceId, cwd, createdAt, label, members) => ({ key, workspaceId, cwd, createdAt, label, sessions: [...members] }),
  };
  return new Function('fetch', ...Object.keys(native), body + '\n' + group + '\nreturn { wbTreePathKey, wbWorktreeManagedPath, wbWorktreePrimary, wbQueryWorktreePrimary, wbWorktreeInfoFor, wbRefreshWorktreeInfo, wbComputeWorktreeParents, wbWorktreeLabels, wbProjectWorktreeSessions, wbTreeProtectedIds, wbTreeSessionPath, wbTreeGroupKey, groupByWorkspace }')(fetchImpl, ...Object.values(native));
}
const ws = (workspaceId, path, extra = {}) => ({ workspaceId, path, title: path.split('/').pop(), sessionIds: [], ...extra });
const info = (self, primary) => ({ self, primary });
const group = (workspace) => ({ key: workspace.workspaceId, workspaceId: workspace.workspaceId, cwd: workspace.path, label: workspace.title });
const freshState = () => ({ cache: new Map(), unavailableUntil: 0 });
// A fake Git plugin: repos answers per cwd; primaryPath only on the checkout's own row.
const gitPlugin = (families, { withPrimaryPath = true } = {}) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const { cwd } = JSON.parse(init.body);
    calls.push({ url, cwd });
    const family = families.find(f => f.includes(cwd));
    const rows = family === undefined ? [] : [{ path: cwd, kind: 'workspace', ...(withPrimaryPath ? { primaryPath: family[0] } : {}) }, ...family.filter(p => p !== cwd).map(p => ({ path: p, kind: 'worktree' }))];
    return { ok: true, json: async () => ({ ok: true, data: { repos: rows } }) };
  };
  return { fetchImpl, calls };
};
const MAIN = '/p/polygraph', WT_A = '/p--worktrees/A4A-1-db', WT_B = '/p--worktrees/A4A-2-ui';

test('no worktrees: the sidebar keeps its two levels (project -> conversations)', () => {
  const H = helpers();
  const list = [ws('w1', MAIN), ws('w2', '/p/other')];
  const path = new Map([['w1', undefined], ['w2', undefined]]);
  const { parents, worktrees } = H.wbComputeWorktreeParents(list, new Map([['w1', info(MAIN, MAIN)], ['w2', info('/p/other', '/p/other')]]), path);
  assert.equal(worktrees.size, 0);
  assert.deepEqual([...parents], [...path]);
  assert.deepEqual(H.wbWorktreeLabels(list.map(group), list, worktrees), list.map(group));
});

test('worktrees of a project become child rows of it, named by their directory, keeping path nesting for the rest', () => {
  const H = helpers();
  const list = [ws('w1', MAIN, { title: 'polygraph' }), ws('w2', WT_A, { title: 'polygraph' }), ws('w3', WT_B, { title: 'A4A-2-ui' }), ws('w4', MAIN + '/sub')];
  const pathParents = new Map([['w1', undefined], ['w2', undefined], ['w3', undefined], ['w4', 'w1']]);
  const infos = new Map([['w1', info(MAIN, MAIN)], ['w2', info(WT_A, MAIN)], ['w3', info(WT_B, MAIN + '/')]]);
  const { parents, worktrees } = H.wbComputeWorktreeParents(list, infos, pathParents);
  assert.deepEqual([...parents], [['w1', undefined], ['w2', 'w1'], ['w3', 'w1'], ['w4', 'w1']]);
  assert.deepEqual([...worktrees], [['w2', 'w1'], ['w3', 'w1']]);
  assert.equal(pathParents.get('w2'), undefined, 'input map is not modified');
  const labels = H.wbWorktreeLabels(list.map(group), list, worktrees).map(g => g.label);
  assert.deepEqual(labels, ['polygraph', 'A4A-1-db', 'A4A-2-ui', 'sub'], 'a worktree titled like the repository shows its directory name; the project row is untouched');
});

test('a renamed worktree workspace keeps the name the user gave it', () => {
  const H = helpers();
  const list = [ws('w1', MAIN, { title: 'polygraph' }), ws('w2', WT_A, { title: '数据库改造' })];
  const { worktrees } = H.wbComputeWorktreeParents(list, new Map([['w2', info(WT_A, MAIN)]]), new Map());
  assert.equal(H.wbWorktreeLabels(list.map(group), list, worktrees)[1].label, '数据库改造');
});

test('a worktree whose workspace is not in the list stays out of the tree; so does a project that is not listed', () => {
  const H = helpers();
  const onlyWorktree = [ws('w2', WT_A)];
  assert.equal(H.wbComputeWorktreeParents(onlyWorktree, new Map([['w2', info(WT_A, MAIN)]]), new Map([['w2', undefined]])).worktrees.size, 0);
  const onlyProject = [ws('w1', MAIN)];
  const result = H.wbComputeWorktreeParents(onlyProject, new Map([['w1', info(MAIN, MAIN)]]), new Map());
  assert.equal(result.worktrees.size, 0);
  assert.equal(result.parents.size, 0);
});

test('the path spelling of the checkout (symlinks, trailing slash, backslashes) does not break the match', () => {
  const H = helpers();
  const list = [ws('w1', '/Users/me/p/'), ws('w2', '/Users/me/wt/db')];
  const infos = new Map([['w1', info('/private/real/p', '/private/real/p')], ['w2', info('/Users/me/wt/db', '/private/real/p')]]);
  assert.deepEqual([...H.wbComputeWorktreeParents(list, infos, new Map()).worktrees], [['w2', 'w1']], 'the parent is found through the checkout path its own answer reported');
  assert.equal(H.wbTreePathKey('C:\\p\\wt\\'), 'C:/p/wt');
});

test('managed worktrees are never asked about, never children and never parents (their own aggregation stays)', async () => {
  const H = helpers();
  assert.equal(H.wbWorktreeManagedPath('/p--worktrees/p--1a2b3c4d--worktree'), true);
  assert.equal(H.wbWorktreeManagedPath(WT_A), false);
  const git = gitPlugin([[MAIN, WT_A, '/p--worktrees/p--1a2b3c4d--worktree']]);
  const API = helpers(git.fetchImpl);
  const list = [ws('w1', MAIN), ws('w2', WT_A), ws('w3', '/p--worktrees/p--1a2b3c4d--worktree'), ws('w4', '/p/protected', { __dshGitWorktreeProtected: true })];
  const state = freshState();
  await API.wbRefreshWorktreeInfo(list, state, undefined, () => {});
  assert.deepEqual(git.calls.map(c => c.cwd).sort(), [WT_A, MAIN], 'only the ordinary workspaces reach the Git plugin');
  const infos = API.wbWorktreeInfoFor(list, state);
  const { worktrees } = API.wbComputeWorktreeParents(list, new Map([...infos, ['w3', info('/x', MAIN)], ['w4', info('/p/protected', MAIN)]]), new Map());
  assert.deepEqual([...worktrees], [['w2', 'w1']], 'the managed and the protected workspace are not regrouped');
  const asParent = [ws('w1', MAIN, { __dshGitWorktreeProtected: true }), ws('w2', WT_A)];
  assert.equal(API.wbComputeWorktreeParents(asParent, new Map([['w2', info(WT_A, MAIN)]]), new Map()).worktrees.size, 0);
});

test('a Git plugin that is missing, fails, answers badly or does not send primaryPath leaves two levels and never throws', async () => {
  const answers = [async () => { throw new Error('offline'); }, async () => ({ ok: false, json: async () => ({}) }), async () => ({ ok: true, json: async () => ({ ok: false }) }), async () => ({ ok: true, json: async () => null }), async () => ({ ok: true, json: async () => ({ ok: true, data: {} }) })];
  for (const answer of answers) {
    const H = helpers(answer);
    const list = [ws('w1', MAIN), ws('w2', WT_A)];
    const state = freshState();
    let changed = 0;
    await H.wbRefreshWorktreeInfo(list, state, undefined, () => changed++);
    assert.equal(changed, 0);
    assert.equal(H.wbWorktreeInfoFor(list, state).size, 0);
    assert.ok(state.unavailableUntil > Date.now(), 'unavailable: later workspaces are not asked again for a while');
    assert.equal(H.wbComputeWorktreeParents(list, H.wbWorktreeInfoFor(list, state), new Map()).worktrees.size, 0);
  }
  // An older Git plugin Host answers, but without primaryPath: not a failure, just nothing to group by.
  const old = gitPlugin([[MAIN, WT_A]], { withPrimaryPath: false });
  const H = helpers(old.fetchImpl);
  const state = freshState();
  const list = [ws('w1', MAIN), ws('w2', WT_A)];
  await H.wbRefreshWorktreeInfo(list, state, undefined, () => {});
  assert.equal(H.wbWorktreeInfoFor(list, state).size, 0);
  assert.equal(H.wbWorktreePrimary([{ kind: 'nested', path: '/p/x', primaryPath: '/p/y' }]), null, 'only the checkout row of the asked workspace counts');
});

test('refresh asks once per workspace (cache), reports a change once, and groups from the answers', async () => {
  const git = gitPlugin([[MAIN, WT_A, WT_B], ['/p/other']]);
  const H = helpers(git.fetchImpl);
  const list = [ws('w1', MAIN), ws('w2', WT_A), ws('w3', WT_B), ws('w4', '/p/other'), ws('w5', '/p/nogit'), ws('w6', MAIN + '/')];
  const state = freshState();
  let changed = 0;
  await H.wbRefreshWorktreeInfo(list, state, undefined, () => changed++);
  assert.equal(changed, 1);
  assert.deepEqual(git.calls.map(c => c.url), Array(5).fill('/dsh-ide-git/api/repos'), 'one request per distinct path');
  const before = git.calls.length;
  await H.wbRefreshWorktreeInfo(list, state, undefined, () => changed++);
  assert.equal(git.calls.length, before, 'cached');
  assert.equal(changed, 1);
  const { worktrees } = H.wbComputeWorktreeParents(list, H.wbWorktreeInfoFor(list, state), new Map());
  assert.deepEqual([...worktrees].sort(), [['w2', 'w1'], ['w3', 'w1']]);
});

test('an aborted refresh neither records nor reports', async () => {
  const git = gitPlugin([[MAIN, WT_A]]);
  const H = helpers(git.fetchImpl);
  const controller = new AbortController();
  controller.abort();
  const state = freshState();
  let changed = 0;
  await H.wbRefreshWorktreeInfo([ws('w1', MAIN)], state, controller.signal, () => changed++);
  assert.equal(changed, 0);
  assert.equal(state.cache.size, 0);
  assert.equal(state.unavailableUntil, 0);
});

test('inconsistent answers never create a cycle or a chain through a worktree', () => {
  const H = helpers();
  const list = [ws('a', '/p/a'), ws('b', '/p/b')];
  const loop = H.wbComputeWorktreeParents(list, new Map([['a', info('/p/a', '/p/b')], ['b', info('/p/b', '/p/a')]]), new Map([['a', undefined], ['b', undefined]]));
  assert.equal(loop.worktrees.size, 0, 'two checkouts that call each other primary are left alone');
  const pathCycle = H.wbComputeWorktreeParents([ws('m', '/p/m'), ws('x', '/p/x')], new Map([['x', info('/p/x', '/p/m')]]), new Map([['m', 'x'], ['x', undefined]]));
  assert.equal(pathCycle.parents.get('m'), 'x');
  assert.equal(pathCycle.parents.get('x'), undefined, 'a worktree edge that would close a loop with the path nesting is dropped');
  assert.equal(pathCycle.worktrees.size, 0);
});

const snapshot = (...sessions) => ({ ids: sessions.map(s => s.id), byId: Object.fromEntries(sessions.map(s => [s.id, s])) });
const session = (id, cwd, extra = {}) => ({ id, cwd, ...extra });
function project(H, list, workspaces, state) {
  const infos = H.wbWorktreeInfoFor(workspaces, state);
  const links = H.wbComputeWorktreeParents(workspaces, infos, new Map());
  return H.wbProjectWorktreeSessions(list, workspaces, infos, links, state, H.wbTreeProtectedIds(workspaces));
}
const rows = groups => Object.fromEntries(groups.map(g => [g.key, g.sessions.map(s => s.id)]));

test('actual Git checkout cwd moves sessions from stale memberships or ungrouped into one child per checkout', async () => {
  const nested = WT_A + '/src';
  const alias = '/alias/wt';
  const git = async (_url, init) => {
    const { cwd } = JSON.parse(init.body);
    const self = [nested, alias].includes(cwd) ? WT_A : cwd;
    return { ok: true, json: async () => ({ ok: true, data: { repos: [{ path: self, kind: 'workspace', primaryPath: MAIN }] } }) };
  };
  const H = helpers(git);
  const state = freshState();
  const workspaces = [ws('project', MAIN, { sessionIds: ['main', 'forge', 'linked', 'duplicate'] }), ws('registered', WT_B, { sessionIds: ['registered-session', 'duplicate'] })];
  const before = structuredClone(workspaces);
  const list = snapshot(session('main', MAIN), session('forge', nested, { retainedBy: { mainView: 1 } }), session('linked', WT_B), session('alias', alias), session('registered-session', WT_B), session('duplicate', WT_B));
  let changes = 0;
  await H.wbRefreshWorktreeInfo(workspaces, state, undefined, () => changes++, [nested, alias, WT_B]);
  assert.equal(changes, 1);
  const projection = project(H, list, workspaces, state);
  const virtual = H.wbTreeGroupKey(workspaces, projection, 'forge');
  assert.equal(H.wbTreeGroupKey(workspaces, projection, 'alias'), virtual);
  assert.equal(H.wbTreeGroupKey(workspaces, projection, 'linked'), 'registered');
  assert.equal(H.wbTreeGroupKey(workspaces, projection, 'main'), 'project');
  assert.deepEqual([...projection.parents], [['registered', 'project'], [virtual, 'project']]);
  const groups = H.groupByWorkspace(list, workspaces, new Set(), 'show', [], projection);
  assert.deepEqual(rows(groups), { project: ['main'], registered: ['registered-session', 'linked', 'duplicate'], [virtual]: ['forge', 'alias'] });
  const child = groups.find(g => g.key === virtual);
  assert.equal(child.label, 'A4A-1-db');
  assert.equal(child.workspaceId, undefined, 'cannot be passed to workspace services');
  assert.deepEqual(workspaces, before, 'membership is never mutated');
  assert.deepEqual(rows(H.groupByWorkspace(list, workspaces, new Set(['alias']), 'only', [], projection)), { project: [], [virtual]: ['alias'] });
});

for (const [scenario, memberships] of [['stale linked-worktree membership', ['main-session', 'linked-session']], ['no workspace membership', ['linked-session']]]) {
  test('a session at the verified primary checkout renders under its project with ' + scenario, async () => {
    const H = helpers(gitPlugin([[MAIN, WT_A]]).fetchImpl);
    const state = freshState();
    const workspaces = [ws('project', MAIN), ws('linked', WT_A, { sessionIds: [...memberships] })];
    const list = snapshot(session('main-session', MAIN, { retainedBy: { mainView: 1 } }), session('linked-session', WT_A));
    await H.wbRefreshWorktreeInfo(workspaces, state, undefined, () => {}, [MAIN, WT_A]);
    const projection = project(H, list, workspaces, state);
    assert.equal(H.wbTreeGroupKey(workspaces, projection, 'main-session'), 'project');
    assert.equal(projection.paths.size, 0, 'no projection-only row for the primary checkout');
    assert.deepEqual(rows(H.groupByWorkspace(list, workspaces, new Set(), 'show', [], projection)), { project: ['main-session'], linked: ['linked-session'] });
    assert.deepEqual(workspaces[0].sessionIds, []);
    assert.deepEqual(workspaces[1].sessionIds, memberships);
  });
}

test('unrelated, unverified, hidden, managed, and missing-primary sessions do not create worktree rows', () => {
  const H = helpers();
  const managed = '/p/polygraph--abcd--worktree';
  const protectedPath = '/p/protected';
  const normal = '/p/unrelated';
  const workspaces = [ws('project', MAIN, { sessionIds: ['main', 'name-only', 'managed', 'protected', 'hidden'] }), ws('protected', protectedPath, { __dshGitWorktreeProtected: true, sessionIds: ['protected'] })];
  const list = snapshot(session('main', MAIN), session('name-only', WT_A), session('managed', managed), session('protected', WT_B), session('hidden', WT_B, { blank: true }), session('unrelated', normal), session('missing-primary', '/p/else/linked'), session('child', WT_B, { origin: 'subagent' }));
  const state = { cache: new Map([[MAIN, { value: info(MAIN, MAIN) }], [WT_B, { value: info(WT_B, MAIN) }], [managed, { value: info(managed, MAIN) }], [normal, { value: info(normal, normal) }], ['/p/else/linked', { value: info('/p/else/linked', '/p/else') }]]) };
  const projection = project(H, list, workspaces, state);
  const groups = H.groupByWorkspace(list, workspaces, new Set(), 'default', [], projection);
  assert.deepEqual(rows(groups), { project: ['main', 'name-only', 'managed', 'protected'], protected: [], '': ['unrelated', 'missing-primary'] });
  assert.equal(H.wbTreeGroupKey(workspaces, projection, 'child'), '');
  assert.equal(H.wbTreeGroupKey(workspaces, projection, 'managed'), 'project');
});

test('a bad cwd does not block another checkout lookup, and duplicate session paths share a query', async () => {
  const git = gitPlugin([[MAIN, WT_A]]);
  const H = helpers((url, init) => JSON.parse(init.body).cwd === '/missing' ? { ok: false, status: 400 } : git.fetchImpl(url, init));
  const state = freshState();
  await H.wbRefreshWorktreeInfo([ws('project', MAIN)], state, undefined, () => {}, ['/missing', WT_A, WT_A + '/', 'remote://server/project']);
  assert.equal(state.cache.get('/missing').value, null);
  assert.equal(state.unavailableUntil, 0);
  assert.deepEqual(git.calls.map(c => c.cwd).sort(), [MAIN, WT_A].sort());
});

// Mount the exact effect and projection memo from the patched sidebar. The harness
// supplies hook lifecycle and fake time, not the refresh or projection logic.
function mountWorktreeEffect(fetch, list, workspaces) {
  let state, cleanup, dependencies, projection, memoDependencies;
  const same = (a, b) => a !== void 0 && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial) {
      if (state === void 0) state = initial;
      return [state, next => { state = typeof next === 'function' ? next(state) : next; }];
    },
    useEffect(effect, deps) {
      if (same(dependencies, deps)) return;
      cleanup?.();
      dependencies = deps;
      cleanup = effect();
    },
    useMemo(make, deps) {
      if (!same(memoDependencies, deps)) {
        projection = make();
        memoDependencies = deps;
      }
      return projection;
    },
  };
  const logic = patchedBlock('workbench-worktree-tree:begin', 'workbench-worktree-tree:end');
  const effect = patchedBlock('const [settledWorktree', 'const pathParents =');
  const memo = patchedBlock('const treeData =', 'const { links: worktreeLinks');
  const getTree = new Function('fetch', 'react$1', logic + '\nreturn (list, workspaces, worktreePaths, workspaceReady, pathParents) => {\n' + effect + '\n' + memo + '\nreturn treeData.projection; }')(fetch, react);
  const paths = [...new Set(list.ids.map(id => list.byId[id].cwd))];
  const pathParents = new Map();
  return { render: () => getTree(list, workspaces, paths, true, pathParents), unmount: () => cleanup?.() };
}

test('a mounted sidebar recovers after Git fails, then rechecks expired data without any input change', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1 });
  const flush = () => new Promise(resolve => setImmediate(resolve));
  const git = gitPlugin([[MAIN, WT_A]]);
  let available = false;
  let stillLinked = true;
  let attempts = 0;
  const mount = mountWorktreeEffect(async (url, init) => {
    attempts++;
    if (!available) throw new Error('offline');
    if (!stillLinked && JSON.parse(init.body).cwd === WT_A) return { ok: true, json: async () => ({ ok: true, data: { repos: [] } }) };
    return git.fetchImpl(url, init);
  }, snapshot(session('forge', WT_A)), [ws('project', MAIN, { sessionIds: ['forge'] })]);
  mount.render();
  await flush();
  assert.equal(mount.render().groupForSession.has('forge'), false);
  const first = attempts;
  available = true;
  t.mock.timers.tick(29999);
  await flush();
  assert.equal(attempts, first, 'honors the route backoff');
  t.mock.timers.tick(1);
  await flush();
  const recovered = mount.render();
  assert.equal(recovered.parents.get(recovered.groupForSession.get('forge')), 'project', 'same mounted tree gets its linked checkout');
  stillLinked = false;
  const successful = attempts;
  t.mock.timers.tick(299999);
  await flush();
  assert.equal(attempts, successful, 'does not fetch before the cache expires');
  t.mock.timers.tick(1);
  await flush();
  assert.equal(mount.render().groupForSession.has('forge'), false, 'expired linkage is removed when Git no longer confirms it');
  assert.ok(attempts > successful);
  mount.unmount();
  const afterUnmount = attempts;
  t.mock.timers.tick(300000);
  await flush();
  assert.equal(attempts, afterUnmount, 'unmount clears the next refresh');
});

test('the patch is wired into the modern-022-rc3 sidebar tree and is pinned to 0.12.5', () => {
  const added = patchText.split('\n').filter(line => line.startsWith('+')).join('\n');
  assert.match(added, /const pathParents = \(0, react\$1\.useMemo\)/, 'path nesting is kept as the base');
  assert.match(added, /wbComputeWorktreeParents\(workspaces, info, pathParents\)/);
  assert.match(added, /const parents = projection.parents;/);
  assert.match(added, /wbWorktreeLabels\(deriveGroups\(/);
  assert.match(added, /wbRefreshWorktreeInfo\(workspaces, wbWorktreeState, controller\.signal/);
  assert.match(added, /"\/dsh-ide-git\/api\/repos"/);
  assert.match(patchText, /workbench-worktree-switch:begin/, 'the Session Target menu hunk is still there');
  const entry = PATCHES.find(e => e.pkg === 'dsh-git-worktree');
  assert.equal(entry.version, '0.12.5');
  assert.deepEqual(Object.keys(entry.hashes), ['lib/client.js']);
});
