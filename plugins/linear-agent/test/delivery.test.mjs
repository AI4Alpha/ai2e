import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checksFromRuns, createGitDelivery, deliveryVerdict, hasOpenQuestions, normalizeCommits, parseGithubRemote } from '../lib/delivery.js'

const SHA = 'b'.repeat(40)

test('origin 地址：https / ssh / 带 .git；非 GitHub 返回 null', () => {
  assert.deepEqual(parseGithubRemote('https://github.com/ai4e/workbench.git\n'), { owner: 'ai4e', repo: 'workbench' })
  assert.deepEqual(parseGithubRemote('git@github.com:ai4e/workbench.git'), { owner: 'ai4e', repo: 'workbench' })
  assert.deepEqual(parseGithubRemote('ssh://git@github.com/ai4e/work.bench'), { owner: 'ai4e', repo: 'work.bench' })
  assert.equal(parseGithubRemote('https://gitlab.com/a/b.git'), null)
  assert.equal(parseGithubRemote(''), null)
})

test('提交号：去空去重、小写；非十六进制报错；问题字段「无」不算待确认', () => {
  assert.deepEqual(normalizeCommits(undefined), [])
  assert.deepEqual(normalizeCommits([' ABCDEF1 ', 'abcdef1', '']), ['abcdef1'])
  assert.throws(() => normalizeCommits(['xyz']), /十六进制/)
  assert.throws(() => normalizeCommits('abcdef1'), /数组/)
  for (const q of ['无', '无。', ' none ', '', '-']) assert.equal(hasOpenQuestions(q), false, q)
  assert.equal(hasOpenQuestions('是否保留旧配置项'), true)
})

test('判定：检查失败 > 未推送 > 未知 > 检查中 > 已交付；没有检查算成功', () => {
  assert.deepEqual(deliveryVerdict([]), { kind: 'delivered', reason: null })
  assert.equal(deliveryVerdict([{ sha: SHA, contained: true, checks: 'success' }]).kind, 'delivered')
  assert.equal(deliveryVerdict([{ sha: SHA, contained: true, checks: 'pending' }]).kind, 'pending')
  assert.equal(deliveryVerdict([{ sha: SHA, contained: false, checks: null }, { sha: SHA, contained: true, checks: 'failure' }]).kind, 'checks-failed')
  assert.equal(deliveryVerdict([{ sha: SHA, contained: false, checks: null }]).kind, 'not-pushed')
  assert.equal(deliveryVerdict([{ sha: SHA, contained: null, checks: null }]).kind, 'unknown')
  assert.equal(deliveryVerdict([{ sha: SHA, contained: true, checks: null }]).kind, 'unknown')
  assert.equal(checksFromRuns([]), 'success')
  assert.equal(checksFromRuns(['success', 'skipped']), 'success')
  assert.equal(checksFromRuns(['success', 'in_progress']), 'pending')
  assert.equal(checksFromRuns(['success', 'failure']), 'failure')
})

function fakeExec(handler) {
  const calls = []
  const execFile = (file, args, options, cb) => {
    calls.push({ file, args, shell: options.shell })
    const [err, out, errOut] = handler(file, args)
    setImmediate(() => cb(err, out, errOut ?? ''))
  }
  return { calls, execFile }
}

test('prepare：本地 git 解析完整 SHA、GitHub 仓库与当前分支，参数数组无 shell；提交不存在时报错', async () => {
  const { calls, execFile } = fakeExec((file, args) => {
    if (args.includes('rev-parse') && args.includes('--verify')) return args.at(-1).startsWith('bbbbbbb') ? [null, SHA + '\n'] : [new Error('x'), '']
    if (args.includes('get-url')) return [null, 'git@github.com:ai4e/workbench.git\n']
    if (args.includes('--abbrev-ref')) return [null, 'develop\n']
    return [new Error('unexpected'), '']
  })
  const d = createGitDelivery({ execFile, logger: { warn() {} } })
  assert.deepEqual(await d.prepare('/repo', ['bbbbbbb']), { commits: [SHA], repo: { owner: 'ai4e', repo: 'workbench' }, branch: 'develop' })
  assert.ok(calls.every((c) => c.file === 'git' && c.shell === false && c.args[0] === '-C' && c.args[1] === '/repo'))
  await assert.rejects(d.prepare('/repo', ['ccccccc']), /ccccccc 在工作目录里不存在/)
})

test('read：gh api compare 判断已推送，再读 check runs；404 算未推送，其他失败算未知', async () => {
  let compare = [null, 'behind\n']
  const { calls, execFile } = fakeExec((file, args) => {
    if (args[1].includes('/compare/')) return compare
    if (args[1].includes('/check-runs')) return [null, '["success","failure"]']
    return [new Error('unexpected'), '']
  })
  const d = createGitDelivery({ execFile, logger: { warn() {} } })
  const q = { owner: 'ai4e', repo: 'workbench', branch: 'develop', sha: SHA }
  assert.deepEqual(await d.read(q), { sha: SHA, contained: true, checks: 'failure' })
  assert.deepEqual(calls[0].args.slice(0, 2), ['api', `repos/ai4e/workbench/compare/develop...${SHA}`])
  assert.ok(calls.every((c) => c.file === 'gh' && c.shell === false))
  compare = [null, 'ahead\n']
  assert.deepEqual(await d.read(q), { sha: SHA, contained: false, checks: null })
  compare = [new Error('exit 1'), '', 'gh: Not Found (HTTP 404)']
  assert.deepEqual(await d.read(q), { sha: SHA, contained: false, checks: null })
  compare = [new Error('timeout'), '', 'connect ETIMEDOUT']
  assert.deepEqual(await d.read(q), { sha: SHA, contained: null, checks: null })
  const before = calls.length
  assert.deepEqual(await d.read({ ...q, branch: 'bad;rm' }), { sha: SHA, contained: null, checks: null })
  assert.equal(calls.length, before, '参数不合法时不调用 gh')
})
