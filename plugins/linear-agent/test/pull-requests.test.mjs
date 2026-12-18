import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGhPrReader, GH_FIELDS, mergePrInfo, metadataDecisive, parsePullRequestUrl, prFromGh, prFromMetadata, prVerdict, pullRequestsOf } from '../lib/pull-requests.js'

test('识别 GitHub PR 附件并去重；metadata 键缺失视为不可用', () => {
  assert.deepEqual(parsePullRequestUrl('https://github.com/a/b/pull/7/files'), { owner: 'a', repo: 'b', number: 7, url: 'https://github.com/a/b/pull/7' })
  assert.equal(parsePullRequestUrl('https://github.com/a/b/issues/7'), null)
  const prs = pullRequestsOf([{ url: 'https://github.com/a/b/pull/7', metadata: { status: 'Merged' } }, { url: 'https://github.com/a/b/pull/7#x' }, { url: 'https://x.dev' }])
  assert.equal(prs.length, 1)
  assert.equal(prs[0].state, 'merged')
  assert.deepEqual(prFromMetadata(null), { state: null, reviewDecision: null, checks: null, mergeable: null })
  assert.equal(prFromMetadata({ state: 'open', draft: true }).state, 'draft')
  assert.equal(metadataDecisive(prFromMetadata({ status: 'open' })), false)
  assert.equal(metadataDecisive(prFromMetadata({ status: 'closed' })), true)
})

test('gh 结果规范化与判定', () => {
  const failed = prFromGh({ state: 'OPEN', mergeable: 'MERGEABLE', reviewDecision: 'REVIEW_REQUIRED', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: 'FAILURE' }] })
  assert.equal(failed.checks, 'failure')
  assert.equal(prVerdict(failed).kind, 'checks-failed')
  const pending = prFromGh({ state: 'OPEN', statusCheckRollup: [{ status: 'IN_PROGRESS' }] })
  assert.equal(prVerdict(pending).kind, 'pending')
  assert.equal(prVerdict(prFromGh({ state: 'OPEN', mergeStateStatus: 'DIRTY' })).kind, 'conflict')
  assert.equal(prVerdict(prFromGh({ state: 'MERGED' })).kind, 'merged')
  assert.equal(prVerdict(prFromGh({ state: 'OPEN', reviewDecision: 'APPROVED', statusCheckRollup: [{ conclusion: 'SUCCESS' }] })).kind, 'pending', 'mergeable 未知时不算可合并')
  const ready = prFromGh({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: null, baseRefName: 'develop', headRefOid: 'f'.repeat(40), statusCheckRollup: [{ conclusion: 'SUCCESS' }] })
  assert.equal(prVerdict(ready).kind, 'ready')
  assert.equal(ready.baseRef, 'develop')
  assert.equal(prVerdict({ ...ready, mergeState: 'blocked' }).kind, 'pending')
  assert.equal(prVerdict({ ...ready, mergeState: 'behind' }).kind, 'pending')
  assert.equal(prVerdict({ ...ready, reviewDecision: 'review_required' }).kind, 'pending')
  assert.equal(prFromGh({ state: 'MERGED', mergeCommit: { oid: 'abc' } }).mergeCommit, 'abc')
  assert.equal(prVerdict({ state: null, checks: null, reviewDecision: null }).kind, 'unknown')
  assert.deepEqual(mergePrInfo({ state: 'open', checks: null }, { checks: 'failure', state: null }), { state: 'open', checks: 'failure' })
})

test('gh 只读查询：参数数组、无 shell、超时与输出上限；失败返回 null', async () => {
  const calls = []
  const reader = createGhPrReader({
    logger: { warn() {} },
    execFile: (file, args, options, cb) => { calls.push({ file, args, options }); cb(null, JSON.stringify({ state: 'CLOSED' })) },
  })
  assert.deepEqual(await reader.read('https://github.com/a/b/pull/3'), { state: 'closed', reviewDecision: null, checks: null, mergeable: null, mergeState: null, baseRef: null, headOid: null, mergeCommit: null })
  assert.deepEqual(calls[0].args, ['pr', 'view', 'https://github.com/a/b/pull/3', '--json', GH_FIELDS])
  assert.equal(calls[0].file, 'gh')
  assert.equal(calls[0].options.shell, false)
  assert.equal(calls[0].options.timeout, 15000)
  assert.equal(calls[0].options.maxBuffer, 1024 * 1024)
  assert.equal(await reader.read('not a pr'), null)
  const broken = createGhPrReader({ logger: { warn() {} }, execFile: (f, a, o, cb) => cb(new Error('gh: not found')) })
  assert.equal(await broken.read('https://github.com/a/b/pull/3'), null)
})
