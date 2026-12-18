import test from 'node:test'
import assert from 'node:assert/strict'
import { issuesOf, isPushRequest, leftHumanReview, mergedIntoUpstream, shasOf } from '../lib/scan/resolve.js'
import { createGit } from '../lib/scan/git.js'
import { makeRepo } from './helpers.js'

test('shasOf / issuesOf：从参数与相关对象里取，去重、小写或大写、限长；认不出的忽略', () => {
  assert.deepEqual(shasOf({ params: { commit: 'ABCDEF1' }, related: [{ kind: 'commit', label: 'abcdef1 fix' }, { kind: 'commit', label: '1234567 more' }, { kind: 'branch', label: 'deadbeef' }] }), ['abcdef1', '1234567'])
  assert.deepEqual(shasOf({ params: { commit: 'not-a-sha' } }), [])
  assert.deepEqual(shasOf(), [])
  assert.deepEqual(issuesOf({ params: { issue: 'a4a-12' }, related: [{ kind: 'issue', label: 'A4A-12' }, { kind: 'issue', label: 'A4A-13' }] }), ['A4A-12', 'A4A-13'])
  assert.deepEqual(issuesOf({ params: { issue: 'oops' } }), [])
})

test('isPushRequest：type 为 push，或动作命令是 git push', () => {
  assert.equal(isPushRequest({ type: 'push' }), true)
  assert.equal(isPushRequest({ type: 'other', argv: ['git', 'push', 'origin', 'develop'] }), true)
  assert.equal(isPushRequest({ type: 'other', argv: ['git', 'commit'] }), false)
  assert.equal(isPushRequest({ type: 'commit' }), false)
})

test('leftHumanReview：上一轮有、这一轮没有的；没有上一轮名单时为空', () => {
  assert.deepEqual(leftHumanReview(['A-1', 'A-2'], ['A-2']), ['A-1'])
  assert.deepEqual(leftHumanReview(undefined, ['A-2']), [])
})

test('mergedIntoUpstream：提交都在上游才为真；没推送、不存在、没有上游、空列表都为假', async (t) => {
  const repo = await makeRepo(t)
  const git = createGit()
  const cwd = repo.work
  await repo.commit('b.txt', '2\n', 'one')
  const sha = repo.git('rev-parse', 'HEAD').toString().trim()
  assert.equal(await mergedIntoUpstream(git, cwd, [sha]), false, '还没推送')
  repo.git('push', '-q')
  assert.equal(await mergedIntoUpstream(git, cwd, [sha]), true)
  assert.equal(await mergedIntoUpstream(git, cwd, [sha, 'deadbeefcafe']), false, '有一个不存在')
  assert.equal(await mergedIntoUpstream(git, cwd, []), false)
  const noUpstream = await makeRepo(t, { upstream: false })
  assert.equal(await mergedIntoUpstream(git, noUpstream.work, [sha]), false)
})
