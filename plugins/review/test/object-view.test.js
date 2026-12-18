import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { parsePushEvidence, parseCommitLine, pushObject } = createRequire(import.meta.url)('../client/src/object-view.js')

const EVIDENCE = ['分支：develop', '上游：origin/develop', '未推送提交（2）：', 'c58373c4 chore(dsh): 同步项目任务看板进度', '0ed1fcca docs(experiments): 更新事后补写脚本路径'].join('\n')

test('提交行拆成 sha、type、scope、主题；不是约定式提交时只保留主题', () => {
  assert.deepEqual(parseCommitLine('c58373c4 chore(dsh): 同步项目任务看板进度'), { sha: 'c58373c4', type: 'chore', scope: 'dsh', text: '同步项目任务看板进度' })
  assert.deepEqual(parseCommitLine('abc1234 fix: 修复'), { sha: 'abc1234', type: 'fix', scope: '', text: '修复' })
  assert.deepEqual(parseCommitLine('abc1234 Merge branch develop'), { sha: 'abc1234', type: '', scope: '', text: 'Merge branch develop' })
  assert.equal(parseCommitLine('not a commit'), null)
})

test('push 证据解析：分支、上游、领先数、提交；列出数量少于领先数时保留领先数', () => {
  const push = parsePushEvidence(EVIDENCE)
  assert.deepEqual([push.branch, push.upstream, push.ahead, push.commits.length], ['develop', 'origin/develop', 2, 2])
  assert.equal(parsePushEvidence(EVIDENCE.replace('（2）', '（7，列出前 2）')).ahead, 7)
})

test('证据缺字段、没有提交或不是 push 单：返回 null，调用方退回文本渲染', () => {
  assert.equal(parsePushEvidence(undefined), null)
  assert.equal(parsePushEvidence('分支：a\n上游：b'), null)
  assert.equal(parsePushEvidence('分支：a\n上游：b\n未推送提交（1）：\n乱七八糟'), null)
  assert.equal(pushObject('commit', EVIDENCE), null)
  assert.ok(pushObject('push', EVIDENCE))
})
