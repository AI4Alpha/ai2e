import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { PATCHES } from '../maintenance/apply.mjs';

// A4A-2197: the Session Target menu of dsh-git-worktree@0.12.5 lists the project's existing worktrees. The helpers ship in the
// patch between two markers; these tests evaluate that exact text.
const patchText = fs.readFileSync(new URL('../maintenance/dsh-git-worktree-0.12.5.patch', import.meta.url), 'utf8');
function helpers(fetchImpl) {
  const lines = patchText.split('\n');
  const begin = lines.findIndex(line => line.includes('workbench-worktree-switch:begin'));
  const end = lines.findIndex(line => line.includes('workbench-worktree-switch:end'));
  assert.ok(begin > 0 && end > begin, 'markers');
  const body = lines.slice(begin, end + 1).filter(line => !line.startsWith('-')).map(line => { assert.ok(line.startsWith('+') || line.startsWith(' '), 'added or context line'); return line.slice(1); }).join('\n');
  return new Function('fetch', body + '\nreturn { wbPathKey, wbSessionBlank, wbListWorktrees, wbOpenWorktreeSession }')(fetchImpl);
}
const services = ({ blank = true, items = [] } = {}) => {
  const calls = { workspaceCreate: [], sessionCreate: [], open: [] };
  const state = { ids: ['s-1'], byId: { 's-1': { blank, cwd: '/p/main' } }, items: items.map(item => ({ ...item })) };
  return { calls, services: {
    sessions: { list: { getSnapshot: () => state }, create: async (r) => { calls.sessionCreate.push(r); return 's-new'; }, open: (id) => calls.open.push(id) },
    workspaces: { list: { getSnapshot: () => state }, create: async (i) => { calls.workspaceCreate.push(i); return { workspaceId: 'w-new', path: i.path, sessionIds: [] }; } },
  } };
};
const reply = repos => async (url, init) => { reply.last = { url, body: JSON.parse(init.body) }; return { json: async () => ({ ok: true, data: { repos } }) }; };

test('worktree rows: only worktrees, never the ones this plugin manages, named by directory, with the branch', async () => {
  const repos = [{ path: '/p/main', kind: 'workspace' }, { path: '/p--worktrees/A4A-1-db', kind: 'worktree', branch: 'fix/a' }, { path: '/p--worktrees/p--1a2b3c4d--worktree', kind: 'worktree', branch: 'x' }, { path: '/p/sub', kind: 'nested' }, { path: '/p--worktrees/detached', kind: 'worktree', branch: null }];
  const H = helpers(reply(repos));
  const rows = await H.wbListWorktrees(services().services, 's-1', undefined);
  assert.deepEqual(rows, [{ path: '/p--worktrees/A4A-1-db', name: 'A4A-1-db', branch: 'fix/a' }, { path: '/p--worktrees/detached', name: 'detached', branch: '' }]);
  assert.deepEqual(reply.last, { url: '/dsh-ide-git/api/repos', body: { cwd: '/p/main' } }, 'asks the Git plugin about the session cwd');
});

test('once the conversation has started nothing is offered and nothing is asked', async () => {
  let asked = false;
  const H = helpers(async () => { asked = true; return { json: async () => ({}) }; });
  assert.deepEqual(await H.wbListWorktrees(services({ blank: false }).services, 's-1'), []);
  assert.deepEqual(await H.wbListWorktrees({ sessions: { list: { getSnapshot() { throw new Error('gone'); } } } }, 's-1'), []);
  assert.equal(asked, false);
});

test('a Git plugin that is missing or answers badly leaves the menu without rows', async () => {
  for (const answer of [{ ok: false }, { ok: true, data: {} }, null]) {
    const H = helpers(async () => ({ json: async () => answer }));
    assert.deepEqual(await H.wbListWorktrees(services().services, 's-1'), []);
  }
});

test('choosing a row opens a session in the worktree workspace, reusing a registered workspace and a blank session', async () => {
  const H = helpers(reply([]));
  const fresh = services();
  assert.equal(await H.wbOpenWorktreeSession(fresh.services, '/p--worktrees/db'), 's-new');
  assert.deepEqual([fresh.calls.workspaceCreate, fresh.calls.sessionCreate, fresh.calls.open], [[{ path: '/p--worktrees/db' }], [{ workspaceId: 'w-new' }], ['s-new']]);
  const known = services({ items: [{ workspaceId: 'w-db', path: '/p--worktrees/db/', sessionIds: ['s-1'] }] });
  known.services.sessions.list.getSnapshot().byId['s-1'] = { blank: true, cwd: '/p--worktrees/db' };
  assert.equal(await H.wbOpenWorktreeSession(known.services, '/p--worktrees/db'), 's-1');
  assert.deepEqual([known.calls.workspaceCreate, known.calls.sessionCreate, known.calls.open], [[], [], ['s-1']]);
});

test('the patch is wired into the Session Target menu and is pinned to 0.12.5', () => {
  const added = patchText.split('\n').filter(line => line.startsWith('+')).join('\n');
  assert.match(added, /if \(!menuOpen \|\| target\?\.state !== "local"\)/, 'rows only for a Local target');
  assert.match(added, /id: "wt:" \+ row\.path/);
  assert.match(added, /id\.startsWith\("wt:"\)/);
  const entry = PATCHES.find(e => e.pkg === 'dsh-git-worktree');
  assert.equal(entry.version, '0.12.5');
  assert.deepEqual(Object.keys(entry.hashes), ['lib/client.js']);
});
