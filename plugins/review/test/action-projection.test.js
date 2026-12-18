import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const require = createRequire(import.meta.url)
const { projectAction } = require('../client/src/action-projection.js')
const EVIDENCE = ['分支：develop', '上游：origin/develop', '未推送提交（2）：', 'c58373c4 chore(dsh): 同步项目任务看板进度', '0ed1fcca docs(experiments): 更新路径'].join('\n')
const project = (params, type = 'other', extra = {}) => projectAction({ type }, { action: { params }, ...extra })
const semantic = ({ technical, ...value }) => value

function freeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    Object.values(value).forEach(freeze)
  }
  return value
}

test('legacy issue scanner identifies an issue without inventing a target state', () => {
  const result = projectAction({ type: 'issue_mark' }, { action: { description: 'Check this issue', params: { issue: 'A4A-2208', url: 'https://example.invalid/issue' } } });
  assert.deepEqual(result.issues, [{ id: 'A4A-2208', state: null }]);
  assert.equal(result.push, null);
});

test('exports a dependency-free pure CJS interface', () => {
  const source = readFileSync(new URL('../client/src/action-projection.js', import.meta.url), 'utf8')
  const module = { exports: {} }
  vm.runInNewContext(source, { module, require() { throw new Error('no dependencies allowed') } })
  assert.deepEqual(Object.keys(module.exports), ['projectAction'])
  assert.equal(typeof module.exports.projectAction, 'function')
})

test('legacy scan push: branch/upstream/ahead and conventional or plain subjects', () => {
  const output = projectAction({ type: 'push' }, { evidence: EVIDENCE })
  assert.deepEqual(output.push, {
    branch: 'develop', upstream: 'origin/develop', ahead: 2,
    commits: [
      { sha: 'c58373c4', subject: 'chore(dsh): 同步项目任务看板进度', type: 'chore', scope: 'dsh', text: '同步项目任务看板进度' },
      { sha: '0ed1fcca', subject: 'docs(experiments): 更新路径', type: 'docs', scope: 'experiments', text: '更新路径' },
    ],
  })
  assert.deepEqual(output.conflicts, [])
  assert.equal(output.technical.evidence, EVIDENCE)
  const truncated = EVIDENCE.replace('（2）', '（12，列出前 2）').replaceAll('\n', '\r\n')
  assert.equal(projectAction({ type: 'push' }, { evidence: truncated }).push.ahead, 12)
})

test('scan params + argv + legacy evidence reconcile without duplicate commits', () => {
  const round = {
    evidence: EVIDENCE,
    action: {
      argv: ['git', 'push', 'origin', 'HEAD:refs/heads/develop'],
      params: { branch: 'develop', upstream: 'origin/develop', ahead: 2, commits: ['c58373c4', { sha: '0ED1FCCA', subject: 'docs(experiments): 更新路径', custom: 'kept' }] },
    },
  }
  const output = projectAction({ type: 'push', source: { kind: 'scan' } }, round)
  assert.equal(output.push.branch, 'develop')
  assert.equal(output.push.commits.length, 2)
  assert.equal(output.push.commits[0].subject, 'chore(dsh): 同步项目任务看板进度')
  assert.deepEqual(output.conflicts, [])
  assert.strictEqual(output.technical.action, round.action)
})

test('manual other composite projects expectedBranch, commit, issues and board identities', () => {
  const params = {
    commit: '7468cedaf', expectedBranch: 'develop',
    issues: [{ id: 'A4A-2204', state: 'In Progress', future: ['keep'] }],
    boardProject: '/repo/workbench', boardCompleted: ['11111111-1111-1111-1111-111111111111'], boardRemainOpen: ['22222222-2222-2222-2222-222222222222'],
    opaque: { approve: true },
  }
  const output = project(params, 'other', { action: { description: '已成功完成所有操作（untrusted）', argv: ['git', 'push', 'origin', 'HEAD:refs/heads/develop'], params } })
  assert.deepEqual(output.push, { branch: 'develop', upstream: 'origin/develop', ahead: null, commits: [{ sha: '7468cedaf', subject: null, type: '', scope: '', text: null }] })
  assert.deepEqual(output.issues, [{ id: 'A4A-2204', state: 'In Progress' }])
  assert.deepEqual(output.board, { project: '/repo/workbench', completed: [{ id: params.boardCompleted[0], title: null }], remainOpen: [{ id: params.boardRemainOpen[0], title: null }], completedCount: null, remainOpenCount: null })
  assert.strictEqual(output.technical.action.params, params)
  assert.deepEqual(output.conflicts, [])
})

test('explicit composite expected branch + commit works without inventing upstream or count', () => {
  const output = project({ expectedBranch: 'develop', commit: 'abc1234' })
  assert.equal(output.push.branch, 'develop')
  assert.equal(output.push.upstream, null)
  assert.equal(output.push.ahead, null)
})

test('branch-only sync/commit and empty push type are not fabricated push actions', () => {
  assert.equal(project({}, 'push').push, null)
  assert.equal(project({ branch: 'develop', upstream: 'origin/develop', ahead: 3 }, 'sync').push, null)
  assert.equal(project({ branch: 'develop', commit: 'abc1234' }, 'commit').push, null)
  assert.equal(project({ project: '/repo/workbench' }).board, null)
})

test('argv extracts only explicit push refs and never resolves HEAD or defaults', () => {
  for (const argv of [
    ['git', 'push', 'origin', 'develop'],
    ['/usr/bin/git', '-C', '/repo', 'push', '-u', 'origin', 'refs/heads/develop'],
    ['git', 'push', '--force-with-lease', 'origin', 'develop'],
    ['git', 'push', 'origin', '--', 'develop'],
  ]) {
    const output = projectAction({ type: 'other' }, { action: { argv } })
    assert.deepEqual(output.push, { branch: 'develop', upstream: 'origin/develop', ahead: null, commits: [] })
  }
  assert.deepEqual(projectAction({}, { action: { argv: ['git', 'push'] } }).push, { branch: null, upstream: null, ahead: null, commits: [] })
  assert.equal(projectAction({}, { action: { argv: ['git', 'push', 'origin', 'HEAD:refs/heads/release'] } }).push.branch, null)
  assert.equal(projectAction({}, { action: { argv: ['git', 'push', 'https://example.test/repo.git', 'develop'] } }).push.upstream, null)
  assert.equal(projectAction({}, { action: { argv: ['git', 'push', 'origin', 'develop:refs/heads/release'] } }).push.upstream, 'origin/release')
})

test('unknown options, delete/mirror/wildcard/multiple refs stay raw, not branch names', () => {
  for (const tail of [
    ['--delete', 'origin', 'develop'], ['-d', 'origin', 'develop'], ['--mirror', 'origin'],
    ['--repo', 'origin', 'develop'], ['--force-with-lease=develop:abc1234', 'origin', 'develop'],
    ['origin', '+develop:develop'], ['origin', ':develop'], ['origin', 'refs/heads/*:refs/heads/*'],
    ['origin', 'develop', 'release'], ['--', 'origin', '--delete'],
  ]) {
    const argv = ['git', 'push', ...tail]
    const output = projectAction({}, { action: { argv } })
    assert.equal(output.push.branch, null, JSON.stringify(tail))
    assert.strictEqual(output.technical.action.argv, argv)
  }
})

test('no shell/prose/title/related/decision/result inference or implicit command execution', () => {
  const prose = 'git push origin develop; A4A-2204 Done; all approved and successful'
  const review = { type: 'other', title: prose, status: 'executed', related: [{ kind: 'commit', label: 'abc1234 done' }] }
  const round = { summary: prose, content: prose, decision: { verdict: 'approved' }, execution: { ok: true }, evidence: prose, action: { description: prose, argv: ['sh', '-c', prose] } }
  assert.deepEqual(semantic(projectAction(review, round)), { push: null, issues: [], board: null, conflicts: [] })
  for (const argv of ['git push origin develop', ['echo', 'git', 'push', 'origin', 'develop'], ['git', 'status', 'push'], ['git', 'push\n']]) {
    assert.equal(projectAction({ type: 'push' }, { action: { argv } }).push, null)
  }
})

test('conflicting push refs/count/subjects remain unknown and retain every raw fact', () => {
  const params = { branch: 'release', expectedBranch: 'feature', upstream: 'elsewhere/release', ahead: 1, commits: [{ sha: 'c58373c4', subject: 'contradiction' }] }
  const output = project(params, 'other', { evidence: EVIDENCE, action: { argv: ['git', 'push', 'origin', 'develop'], params } })
  assert.equal(output.push.branch, null)
  assert.equal(output.push.upstream, null)
  assert.equal(output.push.ahead, null)
  assert.equal(output.push.commits[0].subject, null)
  assert.deepEqual(output.conflicts.map((entry) => entry.field), ['push.branch', 'push.upstream', 'push.ahead', 'push.commits.c58373c4.subject'])
  assert.strictEqual(output.technical.action.params, params)
  assert.equal(output.technical.evidence, EVIDENCE)
})

test('ahead lower than listed distinct commits is a conflict, not a negative remainder', () => {
  const output = project({ ahead: 0, commits: ['abc1234 fix: a', 'def5678 fix: b'] }, 'push')
  assert.equal(output.push.ahead, null)
  assert.deepEqual(output.conflicts, [{ field: 'push.ahead', values: [0, 2] }])
})

test('issues keep explicit states verbatim, missing states unknown, contradictions explicit', () => {
  const output = project({ issues: [{ id: 'A4A-1', state: 'In Progress' }, { id: 'A4A-1', state: 'Done' }, { id: 'A4A-2' }, { id: 'A4A-3', state: 'Approved' }, 'A4A-4', null, { title: 'A4A-5 Done' }] })
  assert.deepEqual(output.issues, [{ id: 'A4A-1', state: null }, { id: 'A4A-2', state: null }, { id: 'A4A-3', state: 'Approved' }])
  assert.deepEqual(output.conflicts, [{ field: 'issues.A4A-1.state', values: ['In Progress', 'Done'] }])
  assert.equal(output.approved, undefined)
  assert.equal(output.success, undefined)
})

test('board mixes identifiers and objects, reports conflicting lists/titles/project', () => {
  const output = project({ project: '/one', boardProject: '/two', boardCompleted: ['task1', { id: 'task1', title: 'Original' }, { id: 'task1', title: 'Changed' }, { id: 'task2', title: '<script>bad</script>' }], boardRemainOpen: ['task1'] })
  assert.deepEqual(output.board.completed, [{ id: 'task1', title: null }, { id: 'task2', title: '<script>bad</script>' }])
  assert.equal(output.board.project, null)
  assert.deepEqual(output.conflicts.map((entry) => entry.field), ['board.project', 'board.completed.task1.title', 'board.task1'])
})

test('board counts only come from explicit nonnegative safe integers; no identities invented', () => {
  const output = project({ boardCompleted: 3, boardRemainOpen: 0, project: 'P-ENG-12' })
  assert.deepEqual(output.board, { project: 'P-ENG-12', completed: [], remainOpen: [], completedCount: 3, remainOpenCount: 0 })
  for (const value of [-1, 1.2, Infinity, NaN, '2', true, {}, null]) assert.equal(project({ boardCompleted: value }).board, null)
})

test('malformed and mixed values skip unsafe fields without throwing or dropping raw data', () => {
  for (const value of [null, undefined, '', 3, false, [], new Date(0)]) {
    assert.doesNotThrow(() => projectAction(value, value))
    assert.equal(projectAction({ type: 'push' }, { action: value }).technical.action, value)
  }
  const params = { branch: {}, upstream: [], ahead: '2', commits: [null, 5, {}, { sha: 'bad' }, 'def5678 fix: valid'], issues: [3, { id: 1 }, { id: 'valid', state: {} }], boardCompleted: [null, 3, { title: 'no id' }, 'valid'], extra: ['raw'] }
  const output = project(params, 'push')
  assert.equal(output.push.branch, null)
  assert.equal(output.push.upstream, null)
  assert.equal(output.push.ahead, null)
  assert.equal(output.push.commits.length, 1)
  assert.deepEqual(output.issues, [{ id: 'valid', state: null }])
  assert.deepEqual(output.board.completed, [{ id: 'valid', title: null }])
  assert.strictEqual(output.technical.action.params, params)
  assert.doesNotThrow(() => projectAction({}, { action: { argv: ['git', 'push', , 'develop'] } }))
  assert.equal(project({ commit: 'abc1234\nnot a commit' }, 'push').push, null)
  const sha256 = 'a'.repeat(64)
  assert.equal(project({ commit: sha256 }, 'push').push.commits[0].sha, sha256)
})

test('untrusted labels remain inert text, unknown nested fields are preserved exactly', () => {
  const poison = '<img src=x onerror=globalThis.hacked=true>'
  const params = JSON.parse('{' + '"__proto__":{"injected":true},"expectedBranch":"develop","commit":"abc1234","issues":[{"id":"A4A-1","state":"Done","private":{"nested":true}}]' + '}')
  params.commits = [{ sha: 'abc1234', subject: poison, future: { raw: true } }]
  params.boardCompleted = [{ id: 'task1', title: poison }]
  const output = project(params)
  assert.equal(output.push.commits[0].subject, poison)
  assert.equal(output.board.completed[0].title, poison)
  assert.equal(globalThis.hacked, undefined)
  assert.equal({}.injected, undefined)
  assert.strictEqual(output.technical.action.params, params)
  assert.deepEqual(output.technical.action.params.__proto__, { injected: true })
  const inherited = Object.create({ branch: 'invented', upstream: 'origin/invented', issues: [{ id: 'wrong' }] })
  assert.deepEqual(semantic(project(inherited, 'push')), { push: null, issues: [], board: null, conflicts: [] })
})

test('old malformed evidence never parses prose or commits outside its contiguous list', () => {
  for (const evidence of ['', '分支：develop\n上游：origin/develop', EVIDENCE.replace('未推送提交（2）：', '未推送提交（unknown）：'), EVIDENCE.replace(/c58373c4[^\n]*\n0ed1fcca[^\n]*/, 'not a commit')]) {
    assert.equal(projectAction({ type: 'push' }, { evidence }).push, null)
  }
  const output = projectAction({}, { evidence: EVIDENCE + '\nExtra prose\nabcdef1 not a push commit' })
  assert.equal(output.push.commits.length, 2)
  const duplicateHeader = projectAction({}, { evidence: EVIDENCE + '\n分支：release' })
  assert.equal(duplicateHeader.push.branch, null)
  assert.ok(duplicateHeader.conflicts.some((entry) => entry.field === 'push.branch'))
})

test('legacy display limit leaves complete raw evidence available, not truncated', () => {
  const evidence = ['分支：develop', '上游：origin/develop', '未推送提交（80）：', ...Array.from({ length: 80 }, (_, index) => (1000000 + index).toString(16).padStart(7, '0') + ' fix: ' + index)].join('\n')
  const output = projectAction({}, { evidence })
  assert.equal(output.push.commits.length, 50)
  assert.equal(output.push.ahead, 80)
  assert.equal(output.technical.evidence, evidence)
})

test('selected rounds never borrow action/evidence from stale rounds or review metadata', () => {
  const old = { action: { params: { branch: 'old', upstream: 'origin/old' } }, evidence: EVIDENCE }
  const current = { action: { params: { issues: [{ id: 'A4A-2', state: 'In Progress' }] } } }
  const review = freeze({ type: 'other', action: old.action, evidence: EVIDENCE, rounds: [old, current] })
  assert.equal(projectAction(review).push, null)
  assert.equal(projectAction(review, {}).push, null)
  assert.equal(projectAction(review, null).push, null)
  assert.strictEqual(projectAction(review).technical.action, current.action)
  assert.strictEqual(projectAction(review, old).technical.action, old.action)
  const snapshot = JSON.stringify(review)
  assert.deepEqual(projectAction(review), projectAction(review))
  assert.equal(JSON.stringify(review), snapshot)
})
