import assert from 'node:assert/strict';
import fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { PATCHES, sha256 } from '../maintenance/apply.mjs';

// A4A-2190: the input-bar branch menu of dsh-ide-git@0.34.3 (web). The pure model ships inside the patch between two
// markers; these tests evaluate that exact text, so they cover what gets applied, not a copy of it.
const patchText = fs.readFileSync(new URL('../maintenance/dsh-ide-git-0.34.3.patch', import.meta.url), 'utf8');
function modelOf() {
  const lines = patchText.split('\n');
  const begin = lines.findIndex(line => line.includes('workbench-branch-menu:begin'));
  const end = lines.findIndex(line => line.includes('workbench-branch-menu:end'));
  assert.ok(begin > 0 && end > begin, 'markers in the patch');
  // The block is added text; a later change to it may leave a context line (' ') inside, and a removed line ('-') is not part of it.
  const body = lines.slice(begin, end + 1).filter(line => !line.startsWith('-')).map(line => { assert.ok(line.startsWith('+') || line.startsWith(' '), 'added or context line'); return line.slice(1); }).join('\n');
  return new Function(body + '\nreturn { wbRemoteSplit, wbRefInfo, wbTagOrder, wbTrackingText, wbMenuRows, wbPickPlan, wbDetachPlan, wbCreatePlan, wbRefName }')();
}
const M = modelOf();
const labels = { local: 'Local branches', remote: 'Remote branches', tag: 'Tags' };
const actions = [{ id: 'create', label: 'Create new branch…' }, { id: 'from', label: 'Create new branch from…' }, { id: 'detach', label: 'Checkout detached…' }];
const entry = (name, extra = {}) => ({ name, hash: 'a'.repeat(40), shortHash: 'aaaaaaa', head: false, upstream: null, date: '2026-11-01T10:00:00+08:00', subject: 'subject of ' + name, worktree: null, ahead: 0, behind: 0, author: 'Ada', ...extra });
const list = () => ({
  local: [entry('develop', { head: true, upstream: 'origin/develop', ahead: 0, behind: 274 }), entry('main', { upstream: 'origin/main', ahead: 2 }), entry('scratch')],
  remote: [entry('origin/develop'), entry('origin/feature/x'), entry('origin/main')],
  tags: [entry('v0.2.9'), entry('v0.2.10'), entry('v0.2.2'), entry('v0.10.0'), entry('ci-old', { date: '2026-01-01T00:00:00Z' }), entry('backup/new', { date: '2026-11-18T00:00:00Z' })],
  remotes: ['origin'],
});
const rowsOf = (input = {}) => M.wbMenuRows({ list: list(), query: '', actions, labels, ...input });
const refs = (rows, group) => rows.filter(row => row.kind === 'ref' && row.entry.group === group).map(row => row.entry.name);

test('remote branches are listed in full, including those that have a local branch of the same name', () => {
  const remote = refs(rowsOf(), 'remote');
  assert.deepEqual(remote, ['origin/develop', 'origin/feature/x', 'origin/main']);
  assert.deepEqual(refs(rowsOf(), 'local'), ['develop', 'main', 'scratch']);
});

test('sections come in the VS Code order after the three actions; empty groups render nothing', () => {
  const kinds = rowsOf().filter(row => row.kind !== 'ref').map(row => row.kind + ':' + (row.group || (row.action && row.action.id) || ''));
  assert.deepEqual(kinds, ['action:create', 'action:from', 'action:detach', 'divider:', 'section:local', 'section:remote', 'section:tag']);
  const none = M.wbMenuRows({ list: { local: [entry('main')], remote: [], tags: [], remotes: [] }, query: '', actions: [], labels });
  assert.deepEqual(none.map(row => row.kind), ['section', 'ref']);
  assert.deepEqual(M.wbMenuRows({ list: {}, query: '', actions: [], labels }), []);
  const counts = rowsOf().filter(row => row.kind === 'section').map(row => row.count);
  assert.deepEqual(counts, [3, 3, 6]);
});

test('tags are newest first: versions by number (v0.10.0 > v0.2.10 > v0.2.9), other tags by commit date', () => {
  assert.deepEqual(refs(rowsOf(), 'tag'), ['v0.10.0', 'v0.2.10', 'v0.2.9', 'v0.2.2', 'backup/new', 'ci-old']);
  assert.equal(rowsOf().find(row => row.kind === 'section' && row.group === 'tag').label, 'Tags');
});

test('an annotated tag shows the commit it points at, not the tag message', () => {
  const tag = entry('v1.0.0', { subject: 'release notes', date: '', author: 'Grace', targetSubject: 'fix: real commit', targetDate: '2026-02-03T04:05:06Z', targetShortHash: 'bbbbbbb' });
  assert.deepEqual(M.wbRefInfo(tag), { author: 'Grace', shortHash: 'bbbbbbb', subject: 'fix: real commit', date: '2026-02-03T04:05:06Z' });
  assert.deepEqual(M.wbRefInfo(entry('main')), { author: 'Ada', shortHash: 'aaaaaaa', subject: 'subject of main', date: '2026-11-01T10:00:00+08:00' });
  assert.equal(M.wbRefInfo({ name: 'x' }).author, '');
});

test('ahead/behind shows for a local branch with an upstream (behind first), never without one or on remote/tag rows', () => {
  const rows = rowsOf();
  const tracking = name => rows.find(row => row.kind === 'ref' && row.entry.name === name).tracking;
  assert.equal(tracking('develop'), '274↓ 0↑');
  assert.equal(tracking('main'), '0↓ 2↑');
  assert.equal(tracking('scratch'), '');
  assert.equal(tracking('origin/develop'), '');
  assert.equal(tracking('v0.2.9'), '');
});

test('the one search box filters actions, local, remote and tags together; a name hit keeps its own section', () => {
  const develop = M.wbMenuRows({ list: list(), query: ' DEVELOP ', actions, labels });
  assert.deepEqual(develop.filter(row => row.kind !== 'ref').map(row => row.kind + ':' + (row.group || '')), ['section:local', 'section:remote']);
  assert.deepEqual(develop.filter(row => row.kind === 'ref').map(row => row.entry.name), ['develop', 'origin/develop']);
  const version = M.wbMenuRows({ list: list(), query: 'v0.2', actions, labels });
  assert.deepEqual(version.filter(row => row.kind === 'ref').map(row => row.entry.name), ['v0.2.10', 'v0.2.9', 'v0.2.2']);
  const both = M.wbMenuRows({ list: list(), query: 'm', actions: [], labels });
  assert.deepEqual(new Set(both.filter(row => row.kind === 'section').map(row => row.group)), new Set(['local', 'remote']));
  const detach = M.wbMenuRows({ list: list(), query: 'detached', actions, labels });
  assert.deepEqual(detach.map(row => row.kind), ['action']);
  assert.deepEqual(M.wbMenuRows({ list: list(), query: 'zzz', actions, labels }), []);
});

test('a branch checked out in another worktree is hidden together with its remote row; a running checkout locks every row', () => {
  const data = list();
  data.local[1].worktree = '/elsewhere';
  const rows = M.wbMenuRows({ list: data, query: '', actions: [], labels });
  const row = name => rows.find(item => item.kind === 'ref' && item.entry.name === name);
  assert.equal(row('main'), undefined);
  assert.equal(row('origin/main'), undefined);
  assert.equal(row('origin/develop').disabled, false);
  const busy = M.wbMenuRows({ list: list(), query: '', actions: [], labels, busy: true });
  assert.ok(busy.filter(item => item.kind === 'ref').every(item => item.disabled === true));
  assert.equal(rows.find(item => item.kind === 'ref' && item.current).entry.name, 'develop');
});

test('remote names split at the configured remote, so slashes inside either part survive', () => {
  assert.deepEqual(M.wbRemoteSplit('origin/feature/x', ['origin']), { remote: 'origin', branch: 'feature/x' });
  assert.deepEqual(M.wbRemoteSplit('team/fork/topic', ['team', 'team/fork']), { remote: 'team/fork', branch: 'topic' });
  assert.deepEqual(M.wbRemoteSplit('origin/main', undefined), { remote: 'origin', branch: 'main' });
  assert.deepEqual(M.wbRemoteSplit('nohost', []), { remote: '', branch: 'nohost' });
});

test('picking dispatches: local → switch, remote with a local twin → that local, remote without → create tracking, tag → detached', () => {
  const data = list();
  const group = (name, g) => ({ ...entry(name), group: g });
  assert.deepEqual(M.wbPickPlan({ ...data.local[1], group: 'local' }, data), { type: 'checkout', payload: { branch: 'main' } });
  assert.deepEqual(M.wbPickPlan({ ...data.local[0], group: 'local' }, data), { type: 'stay' });
  assert.deepEqual(M.wbPickPlan(group('origin/main', 'remote'), data), { type: 'checkout', payload: { branch: 'main' } });
  assert.deepEqual(M.wbPickPlan(group('origin/develop', 'remote'), data), { type: 'stay' });
  assert.deepEqual(M.wbPickPlan(group('origin/feature/x', 'remote'), data), { type: 'checkout', payload: { create: true, branch: 'feature/x', startPoint: 'origin/feature/x', track: true } });
  assert.deepEqual(M.wbPickPlan(group('v0.2.9', 'tag'), data), { type: 'checkout', detached: true, payload: { branch: 'refs/tags/v0.2.9' } });
  assert.deepEqual(M.wbDetachPlan(group('main', 'local')), { type: 'checkout', detached: true, payload: { branch: 'refs/heads/main' } });
  assert.deepEqual(M.wbDetachPlan(group('origin/main', 'remote')).payload, { branch: 'refs/remotes/origin/main' });
  assert.deepEqual(M.wbDetachPlan(group('v0.2.9', 'tag')).payload, { branch: 'refs/tags/v0.2.9' });
  assert.deepEqual(M.wbCreatePlan(' topic ', null).payload, { create: true, branch: 'topic' });
  assert.deepEqual(M.wbCreatePlan('topic', group('origin/main', 'remote')).payload, { create: true, branch: 'topic', startPoint: 'origin/main' });
  assert.deepEqual(M.wbCreatePlan('topic', group('v0.2.9', 'tag')).payload, { create: true, branch: 'topic', startPoint: 'refs/tags/v0.2.9' });
});

// ---- real git, in a temporary repository (a bare remote, a second clone, tags); never the real working repository ----
const identity = { GIT_AUTHOR_NAME: 'Ada Author', GIT_AUTHOR_EMAIL: 'ada@example.test', GIT_COMMITTER_NAME: 'Ada Author', GIT_COMMITTER_EMAIL: 'ada@example.test', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
function git(cwd, args, ok = true) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...identity }, timeout: 30000 });
  if (ok) assert.equal(result.status, 0, 'git ' + args.join(' ') + ': ' + result.stderr);
  return result;
}
function scenario(t) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'wb-branch-menu-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bare = join(root, 'remote.git'), work = join(root, 'work'), other = join(root, 'other');
  git(root, ['init', '--bare', '-b', 'main', bare]);
  git(root, ['init', '-b', 'main', work]);
  const commit = (dir, name) => { fs.writeFileSync(join(dir, name), name + '\n'); git(dir, ['add', name]); git(dir, ['commit', '-m', 'add ' + name]); };
  git(work, ['remote', 'add', 'origin', bare]);
  commit(work, 'one'); git(work, ['tag', 'v0.2.9']);
  commit(work, 'two'); git(work, ['tag', '-a', 'v0.2.10', '-m', 'release 0.2.10 notes']);
  git(work, ['branch', 'develop']);
  git(work, ['push', '-u', 'origin', 'main', 'develop']);
  git(work, ['push', 'origin', '--tags']);
  git(work, ['push', 'origin', 'main:refs/heads/feature/x']);
  git(work, ['checkout', 'develop']); commit(work, 'three');        // develop: 1 ahead
  git(root, ['clone', bare, other]); git(other, ['checkout', 'main']); commit(other, 'four'); git(other, ['push', 'origin', 'main']);
  git(work, ['fetch', '--tags']);                                     // main: 1 behind
  return { root, work };
}
const hostDir = process.env.WORKBENCH_GIT_HOST_DIR || join(homedir(), '.dsh/profiles/web/node_modules/dsh-ide-git/src/host');
const patchedRead = PATCHES.find(item => item.pkg === 'dsh-ide-git' && item.version === '0.34.3').hashes['src/host/read.js'].patchedSha256;
const hostReady = (() => { try { return sha256(fs.readFileSync(join(hostDir, 'read.js'))) === patchedRead && fs.existsSync(join(hostDir, 'write.js')); } catch { return false; } })();
// The host's own "checkout" verb (write.js), imported from the patched web profile when it is installed there.
const mirror = (dir, payload) => {
  if (payload.create === true) {
    const args = ['checkout', '-b', payload.branch];
    if (payload.track === true && payload.startPoint) args.push('--track');
    if (payload.startPoint) args.push(payload.startPoint);
    return git(dir, args);
  }
  return git(dir, ['checkout', payload.branch]);
};
const head = dir => { const result = git(dir, ['symbolic-ref', '-q', '--short', 'HEAD'], false); return result.status === 0 ? result.stdout.trim() : null; };
const sha = (dir, ref) => git(dir, ['rev-parse', ref + '^{commit}']).stdout.trim();

async function exercise(t, checkout) {
  const { work } = scenario(t);
  // The menu refetches its list every time it opens, so each pick works from a fresh list.
  const fresh = async () => { const data = await branchesOf(work); return { data, rows: M.wbMenuRows({ list: data, query: '', actions, labels }) }; };
  const entryOf = async name => (await fresh()).rows.find(row => row.kind === 'ref' && row.entry.name === name).entry;
  const pick = async name => { const { data } = await fresh(); const plan = M.wbPickPlan(await entryOf(name), data); assert.equal(plan.type, 'checkout'); await checkout(work, plan.payload); };
  // remote branch whose local twin exists → switch to the twin (develop is checked out; start from main to see a real switch)
  git(work, ['checkout', 'main']);
  await pick('origin/develop');
  assert.equal(head(work), 'develop');
  // remote branch without a local twin → created from it, tracking it
  await pick('origin/feature/x');
  assert.equal(head(work), 'feature/x');
  assert.equal(git(work, ['rev-parse', '--abbrev-ref', 'feature/x@{upstream}']).stdout.trim(), 'origin/feature/x');
  // tag → detached HEAD at the tagged commit (annotated and lightweight)
  await pick('v0.2.10');
  assert.equal(head(work), null);
  assert.equal(sha(work, 'HEAD'), sha(work, 'v0.2.10'));
  await pick('v0.2.9');
  assert.equal(head(work), null);
  assert.equal(sha(work, 'HEAD'), sha(work, 'v0.2.9'));
  // "Checkout detached…" on a branch uses the full ref name, so HEAD detaches even though the branch exists
  await checkout(work, M.wbDetachPlan(await entryOf('main')).payload);
  assert.equal(head(work), null);
  assert.equal(sha(work, 'HEAD'), sha(work, 'refs/heads/main'));
  await checkout(work, M.wbDetachPlan(await entryOf('origin/main')).payload);
  assert.equal(sha(work, 'HEAD'), sha(work, 'refs/remotes/origin/main'));
  // create from a tag, then from HEAD
  await checkout(work, M.wbCreatePlan('hotfix', await entryOf('v0.2.9')).payload);
  assert.equal(head(work), 'hotfix');
  assert.equal(sha(work, 'HEAD'), sha(work, 'v0.2.9'));
  await checkout(work, M.wbCreatePlan('topic', null).payload);
  assert.equal(head(work), 'topic');
  // a branch and a tag with the same name: the tag row still detaches onto the tag
  git(work, ['branch', 'v0.2.10', 'main']);
  const clash = { name: 'v0.2.10', group: 'tag' };
  await checkout(work, M.wbPickPlan(clash, (await fresh()).data).payload);
  assert.equal(head(work), null);
  assert.equal(sha(work, 'HEAD'), sha(work, 'refs/tags/v0.2.10'));
}
let branchesOf = async () => { throw new Error('host not loaded'); };

test('plans run against real git in a temporary repository (host checkout arguments)', async t => {
  branchesOf = async dir => {
    const out = (ref, format) => git(dir, ['for-each-ref', '--format=' + format, ref]).stdout.split('\n').filter(Boolean);
    const info = name => ({ name, hash: sha(dir, name), shortHash: 'x', head: false, upstream: null, date: '', subject: '', worktree: null, ahead: 0, behind: 0 });
    return {
      local: out('refs/heads', '%(refname:short)').map(info).map(item => ({ ...item, head: item.name === head(dir) })),
      remote: out('refs/remotes', '%(refname:short)').filter(name => name !== 'origin').map(info),
      tags: out('refs/tags', '%(refname:short)').map(info), remotes: ['origin'],
    };
  };
  await exercise(t, async (dir, payload) => { mirror(dir, payload); });
});

test('the patched host lists tags, remotes, ahead/behind and authors; its own checkout runs every plan', { skip: hostReady ? false : 'the patched web profile host is not installed' }, async t => {
  const read = await import(pathToFileURL(join(hostDir, 'read.js')).href);
  const write = await import(pathToFileURL(join(hostDir, 'write.js')).href);
  const saved = {}; for (const key of Object.keys(identity)) { saved[key] = process.env[key]; process.env[key] = identity[key]; }
  t.after(() => { for (const key of Object.keys(saved)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } });
  branchesOf = dir => read.branches({ cwd: dir, repoRoot: dir });
  const { work } = scenario(t);
  const data = await read.branches({ cwd: work, repoRoot: work });
  const named = (items, name) => items.find(item => item.name === name);
  assert.deepEqual(data.remote.map(item => item.name).sort(), ['origin/develop', 'origin/feature/x', 'origin/main']);
  assert.deepEqual([data.tags.map(item => item.name).sort()].flat(), ['v0.2.10', 'v0.2.9']);
  assert.equal(named(data.local, 'develop').ahead, 1);
  assert.equal(named(data.local, 'develop').upstream, 'origin/develop');
  assert.equal(named(data.local, 'main').behind, 1);
  assert.equal(named(data.local, 'develop').author, 'Ada Author');
  const lightweight = named(data.tags, 'v0.2.9'), annotated = named(data.tags, 'v0.2.10');
  assert.equal(lightweight.author, 'Ada Author');
  assert.equal(annotated.author, 'Ada Author');
  assert.equal(annotated.targetSubject, 'add two');
  assert.equal(annotated.subject, 'release 0.2.10 notes');
  assert.equal(annotated.targetShortHash, sha(work, 'v0.2.10').slice(0, annotated.targetShortHash.length));
  assert.ok(Number.isFinite(Date.parse(annotated.targetDate)));
  const info = M.wbRefInfo(annotated);
  assert.deepEqual([info.author, info.subject, info.shortHash], ['Ada Author', 'add two', annotated.targetShortHash]);
  assert.equal(M.wbTrackingText({ ...named(data.local, 'develop'), group: 'local' }), '0↓ 1↑');
  await exercise(t, (dir, payload) => write.checkout({ cwd: dir, repoRoot: dir, confirm: true, ...payload }));
});

// A4A-2198: a branch another worktree holds is neither offered nor switchable in the input-bar menu.
test('branches held by another worktree are not listed, neither as local branches nor as their remote twins', () => {
  const held = () => ({ local: [entry('develop', { head: true }), entry('main'), entry('fix/a', { worktree: '/tmp/wt-a' })], remote: [entry('origin/fix/a'), entry('origin/main')], tags: [entry('v1.0.0')], remotes: ['origin'] });
  const rows = M.wbMenuRows({ list: held(), query: '', actions: [], labels });
  assert.deepEqual(refs(rows, 'local'), ['develop', 'main'], 'the branch held elsewhere is gone');
  assert.deepEqual(refs(rows, 'remote'), ['origin/main'], 'and so is its remote twin');
  assert.deepEqual(refs(rows, 'tag'), ['v1.0.0']);
  assert.deepEqual(rows.filter(row => row.kind === 'section').map(row => row.count), [2, 1, 1], 'section counts follow what is shown');
  assert.equal(rows.filter(row => row.kind === 'ref').every(row => row.disabled === false), true, 'what is shown can be picked');
  assert.deepEqual(refs(M.wbMenuRows({ list: held(), query: 'fix', actions: [], labels }), 'local'), [], 'search does not bring it back');
});

// The worktree-switch helpers ship in both patches between two markers; evaluate that exact text.
function switchHelpersOf(file) {
  const text = fs.readFileSync(new URL('../maintenance/' + file, import.meta.url), 'utf8');
  const lines = text.split('\n');
  const begin = lines.findIndex(line => line.includes('workbench-worktree-switch:begin'));
  const end = lines.findIndex(line => line.includes('workbench-worktree-switch:end'));
  assert.ok(begin > 0 && end > begin, 'markers in ' + file);
  const body = lines.slice(begin, end + 1).filter(line => !line.startsWith('-')).map(line => line.slice(1)).join('\n');
  return new Function('navigator', body + '\nreturn { wbPathKey, wbSessionStarted, wbOfferedRepos, wbOpenWorktreeSession, wbHandleWorktreePick }')({ language: 'zh-CN' });
}
function fakeCtx({ blank = true, items = [], failCreate = false } = {}) {
  const calls = { workspaceCreate: [], sessionCreate: [], open: [] };
  const state = { ids: ['s-1'], byId: { 's-1': { blank, cwd: '/p/main' } }, items: items.map(item => ({ ...item })) };
  const services = {
    sessions: {
      list: { getSnapshot: () => state },
      create: async (request) => { calls.sessionCreate.push(request); if (failCreate) throw new Error('boom'); state.ids.push('s-new'); state.byId['s-new'] = { blank: true, cwd: '/p/wt' }; return 's-new'; },
      open: (id) => { calls.open.push(id); },
    },
    workspaces: {
      list: { getSnapshot: () => state },
      create: async (input) => { calls.workspaceCreate.push(input); const workspace = { workspaceId: 'w-new', path: input.path, sessionIds: [] }; state.items.push(workspace); return workspace; },
    },
  };
  return { ctx: { get: (name) => services[name] }, calls, state };
}
const REPOS = [{ path: '/p/main', kind: 'workspace' }, { path: '/p/wt', kind: 'worktree' }, { path: '/p/main/sub', kind: 'nested' }];

for (const file of ['dsh-ide-git-0.34.3.patch', 'dsh-ide-git-0.27.4.patch']) {
  const H = switchHelpersOf(file);
  test('worktree switch (' + file + '): offered rows, started lock and the new session in the worktree workspace', async () => {
    assert.equal(H.wbPathKey('C:\\a\\b\\'), 'C:/a/b');
    assert.deepEqual(H.wbOfferedRepos(fakeCtx({ blank: true }).ctx, 's-1', REPOS).map(r => r.path), ['/p/main', '/p/wt', '/p/main/sub'], 'a fresh conversation may pick any worktree');
    assert.deepEqual(H.wbOfferedRepos(fakeCtx({ blank: false }).ctx, 's-1', REPOS).map(r => r.path), ['/p/main', '/p/main/sub'], 'once started, other worktrees are not offered');
    assert.equal(H.wbSessionStarted({ get() { throw new Error('no service'); } }, 's-1'), false, 'unknown reads as not started');

    // not started: a session is opened in the worktree's workspace (registered on the way) and the Git view stays put
    const fresh = fakeCtx({ blank: true });
    const errors = [];
    assert.equal(H.wbHandleWorktreePick(fresh.ctx, 's-1', REPOS, '/p/main', '/p/wt', e => errors.push(e)), true);
    await new Promise(r => setTimeout(r, 0));
    assert.deepEqual(fresh.calls.workspaceCreate, [{ path: '/p/wt' }]);
    assert.deepEqual(fresh.calls.sessionCreate, [{ workspaceId: 'w-new' }]);
    assert.deepEqual(fresh.calls.open, ['s-new']);
    assert.deepEqual(errors, []);

    // an already registered workspace is reused; a blank session of it is reused too
    const known = fakeCtx({ blank: true, items: [{ workspaceId: 'w-wt', path: '/p/wt/', sessionIds: ['s-1'] }] });
    known.state.byId['s-1'] = { blank: true, cwd: '/p/wt' };
    assert.equal(H.wbHandleWorktreePick(known.ctx, 's-9', REPOS, '/p/main', '/p/wt', () => {}), true);
    await new Promise(r => setTimeout(r, 0));
    assert.deepEqual([known.calls.workspaceCreate, known.calls.sessionCreate, known.calls.open], [[], [], ['s-1']]);

    // started: the pick is swallowed, nothing is opened
    const started = fakeCtx({ blank: false });
    assert.equal(H.wbHandleWorktreePick(started.ctx, 's-1', REPOS, '/p/main', '/p/wt', () => {}), true);
    assert.deepEqual([started.calls.workspaceCreate, started.calls.sessionCreate, started.calls.open], [[], [], []]);

    // not a worktree switch: the current root, a nested repository, an unknown path
    for (const path of ['/p/main', '/p/main/sub', '/elsewhere']) assert.equal(H.wbHandleWorktreePick(fresh.ctx, 's-1', REPOS, '/p/main', path, () => {}), false, path);
    assert.equal(H.wbHandleWorktreePick(fresh.ctx, 's-1', REPOS, '/p/wt', '/p/wt', () => {}), false, 'the worktree already shown is a plain re-pick');

    // a failing create reaches the caller's error handler
    const broken = fakeCtx({ blank: true, failCreate: true });
    const seen = [];
    H.wbHandleWorktreePick(broken.ctx, 's-1', REPOS, '/p/main', '/p/wt', e => seen.push(e.message));
    await new Promise(r => setTimeout(r, 0));
    assert.deepEqual(seen, ['boom']);
  });
}
