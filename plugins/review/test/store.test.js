// 存储：独占创建与 ID 碰撞检测、串行原子更新、按工作区分目录、损坏文件隔离。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ReviewStore, defaultRoot, workspaceSegment } from '../lib/store.js'
import { createReview, normalizeSubmission } from '../lib/model.js'
import { COMMIT, rejects } from './helpers.js'

async function tmp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'review-store-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}
const build = (workspaceId) => (id) => createReview({ id, workspaceId, submission: normalizeSubmission(COMMIT), source: { kind: 'ai', sessionId: 's' }, now: new Date(Date.UTC(2026, 10, 20)) })

test('默认根目录在 DSH_HOME 或 ~/.dsh 下的 review/，不是源码目录', () => {
  assert.equal(defaultRoot({ DSH_HOME: '/data/dsh' }), '/data/dsh/review')
  assert.match(defaultRoot({}), /\.dsh\/review$/)
  assert.match(defaultRoot({ DSH_HOME: 'relative' }), /\.dsh\/review$/)
})

test('工作区目录名：普通 id 原样，危险 id 变成哈希，永不逃出根目录', () => {
  assert.equal(workspaceSegment('ws-1'), 'ws-1')
  for (const bad of ['../x', 'a/b', '.hidden', '..', 'a..b', 'a b', '']) {
    if (bad === '') { assert.throws(() => workspaceSegment(bad), (e) => e.code === 'INVALID'); continue }
    assert.match(workspaceSegment(bad), /^x-[0-9a-f]{32}$/, bad)
  }
  assert.notEqual(workspaceSegment('a/b'), workspaceSegment('a/c'))
})

test('创建：文件落在 <root>/<工作区>/<id>.json；ID 碰撞时重新生成', async (t) => {
  const root = await tmp(t)
  const ids = ['aaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']
  const store = new ReviewStore({ root, generateId: () => ids.shift() })
  const first = await store.create('ws-1', build('ws-1'))
  const second = await store.create('ws-1', build('ws-1'))
  assert.deepEqual([first.id, second.id], ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'], '碰撞后换新的 id')
  assert.deepEqual((await readdir(join(root, 'ws-1'))).sort(), ['aaaaaaaaaaaaaaaa.json', 'bbbbbbbbbbbbbbbb.json'])
  const other = new ReviewStore({ root })
  await other.create('ws-2', build('ws-2'))
  assert.equal((await readdir(join(root, 'ws-2'))).length, 1)
  assert.equal((await other.list('ws-1')).length, 2)
  assert.equal((await other.list('ws-none')).length, 0)
  const stuck = new ReviewStore({ root, generateId: () => 'aaaaaaaaaaaaaaaa' })
  await rejects(stuck.create('ws-1', build('ws-1')), 'INTERNAL')
  await rejects(new ReviewStore({ root, generateId: () => 'BAD' }).create('ws-1', build('ws-1')), 'INTERNAL')
})

test('读取：不存在、id 格式错误、被别的工作区引用、损坏的文件', async (t) => {
  const root = await tmp(t)
  const store = new ReviewStore({ root })
  const review = await store.create('ws-1', build('ws-1'))
  assert.equal((await store.get('ws-1', review.id)).title, 'fix: login')
  await rejects(store.get('ws-1', 'zzzzzzzzzzzzzzzz'), 'NOT_FOUND')
  await rejects(store.get('ws-1', '../etc/passwd'), 'INVALID')
  await rejects(store.get('ws-2', review.id), 'NOT_FOUND')
  await writeFile(join(root, 'ws-1', 'cccccccccccccccc.json'), '{not json')
  await writeFile(join(root, 'ws-1', 'dddddddddddddddd.json'), JSON.stringify({ format: 'other' }))
  await rejects(store.get('ws-1', 'cccccccccccccccc'), 'INTERNAL')
  assert.deepEqual((await store.list('ws-1')).map((r) => r.id), [review.id], '损坏的文件不进入列表')
})

test('更新：同一审核单的并发修改严格串行；mutate 抛错不写入；不留临时文件', async (t) => {
  const root = await tmp(t)
  const store = new ReviewStore({ root })
  const review = await store.create('ws-1', build('ws-1'))
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.update('ws-1', review.id, async (current) => {
    await new Promise((r) => setTimeout(r, Math.random() * 3))
    return { ...current, counter: (current.counter ?? 0) + 1 }
  })))
  assert.equal((await store.get('ws-1', review.id)).counter, 20)
  await rejects(store.update('ws-1', review.id, () => { throw Object.assign(new Error('x'), { code: 'CONFLICT' }) }), 'CONFLICT')
  assert.equal((await store.get('ws-1', review.id)).counter, 20)
  assert.equal((await readdir(join(root, 'ws-1'))).some((name) => name.includes('.tmp-')), false)
  assert.match(await readFile(join(root, 'ws-1', review.id + '.json'), 'utf8'), /\n$/)
})
