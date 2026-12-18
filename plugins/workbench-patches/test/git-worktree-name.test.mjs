import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

// A4A-2204: in dsh-ide-git (0.27.4 desktop, 0.34.3 web) the input-bar repository name and the current row of the repository picker read as the
// directory name when the checkout is a linked worktree. The helper ships in the patch between two markers; these tests evaluate that exact text.
for (const version of ['0.27.4', '0.34.3']) {
  const patchText = fs.readFileSync(new URL(`../maintenance/dsh-ide-git-${version}.patch`, import.meta.url), 'utf8');
  const lines = patchText.split('\n');
  const begin = lines.findIndex(line => line.includes('workbench-worktree-switch:begin'));
  const end = lines.findIndex(line => line.includes('workbench-worktree-switch:end'));
  assert.ok(begin > 0 && end > begin, 'markers');
  const body = lines.slice(begin, end + 1).filter(line => !line.startsWith('-')).map(line => { assert.ok(line.startsWith('+') || line.startsWith(' '), 'added or context line'); return line.slice(1); }).join('\n');
  const { wbLinkedWorktreeName, wbOfferedRepos } = new Function(body + '\nreturn { wbLinkedWorktreeName, wbOfferedRepos }')();
  const ctxOf = (blank) => ({ get: () => ({ list: { getSnapshot: () => ({ byId: { s1: { blank } } }) } }) });
  const MAIN = '/p/workbench', WT = '/p/workbench/.agents/worktrees/dsh-03e6c7ed-7e04';

  test(`${version}: the checkout's own row names the linked worktree by its directory`, () => {
    const repos = [{ path: WT, kind: 'workspace', primaryPath: MAIN }, { path: MAIN, kind: 'worktree' }];
    assert.equal(wbLinkedWorktreeName(repos, WT), 'dsh-03e6c7ed-7e04');
    assert.equal(wbLinkedWorktreeName(repos, WT + '/'), 'dsh-03e6c7ed-7e04', 'a trailing slash does not matter');
    assert.equal(wbLinkedWorktreeName(repos, MAIN), 'workbench', 'a row of kind worktree is one too');
  });

  test(`${version}: the primary checkout, a plain repository and unknown input keep the repository's own name`, () => {
    assert.equal(wbLinkedWorktreeName([{ path: MAIN, kind: 'workspace', primaryPath: MAIN }], MAIN), '', 'primaryPath equals the checkout');
    assert.equal(wbLinkedWorktreeName([{ path: MAIN, kind: 'workspace', primaryPath: MAIN + '/' }], MAIN), '', 'compared without the trailing slash');
    assert.equal(wbLinkedWorktreeName([{ path: MAIN, kind: 'workspace' }], MAIN), '', 'no primaryPath reported (older host answer)');
    assert.equal(wbLinkedWorktreeName([{ path: '/p/sub', kind: 'nested' }], '/p/sub'), '');
    assert.equal(wbLinkedWorktreeName([{ path: MAIN, kind: 'workspace', primaryPath: '' }], MAIN), '');
    assert.equal(wbLinkedWorktreeName([{ path: MAIN, kind: 'workspace', primaryPath: '/other' }], '/nowhere'), '', 'the root is not among the rows');
    assert.equal(wbLinkedWorktreeName(undefined, MAIN), '');
    assert.equal(wbLinkedWorktreeName([], undefined), '');
  });

  test(`${version}: the pill and the picker use the helper`, () => {
    const added = lines.filter(line => line.startsWith('+')).join('\n');
    assert.match(added, /const wbWorktreeName = wbLinkedWorktreeName\(data\.repos, repoRoot\)/);
    assert.match(added, /const repoName = wbWorktreeName !== '' \? wbWorktreeName : originName !== '' \? originName : baseNameOf\(repoRoot\)/);
    assert.match(added, /row\.kind === 'worktree' \|\| wbLinkedWorktreeName\(data\.repos, row\.path\) !== '' \? dirName/);
  });

  test(`${version}: once the conversation has started the other worktrees are not offered, so one checkout leaves nothing to pick`, () => {
    const repos = [{ path: WT, kind: 'workspace', primaryPath: MAIN }, { path: MAIN, kind: 'worktree' }];
    assert.deepEqual(wbOfferedRepos(ctxOf(true), 's1', repos).map(row => row.path), [WT, MAIN], 'a blank session may still choose a worktree');
    const started = ctxOf(false);
    assert.deepEqual(wbOfferedRepos(started, 's1', repos).map(row => row.path), [WT]);
    const nested = [{ path: MAIN, kind: 'workspace' }, { path: MAIN + '/sub', kind: 'nested' }];
    assert.equal(wbOfferedRepos(started, 's1', nested).length, 2, 'repositories inside the workspace stay selectable');
  });

  test(`${version}: picker is removed on the blank-to-started transition and stale clicks are rechecked`, () => {
    const added = lines.filter(line => line.startsWith('+')).join('\n');
    const { wbSessionBlank } = new Function(body + '\nreturn { wbSessionBlank }')();
    let blank = true;
    const ctx = { get: () => ({ list: { getSnapshot: () => ({ byId: { s1: { blank } } }) } }) };
    assert.equal(wbSessionBlank(ctx, 's1'), true);
    blank = false;
    assert.equal(wbSessionBlank(ctx, 's1'), false);
    assert.equal(wbSessionBlank(ctx, 'missing'), false);
    assert.match(added, /setCanPick\(blank\)/);
    assert.match(added, /const singleRepo = !canPick \|\|/);
    assert.match(added, /!singleRepo && menu === 'repo'/);
    assert.match(added, /if \(!wbSessionBlank\(ctx, sessionId\)\) \{ setMenu\(null\); return \}/);
  });
}
