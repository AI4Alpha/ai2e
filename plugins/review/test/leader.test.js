// 领导者选举：用真实的临时目录与可注入的时钟、进程探测，覆盖争夺、续约、崩溃接管、释放与竞争接管。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LOCK_FILE, LeaderLock, isLockStale, parseLock } from '../lib/scan/leader.js'
import { makeDir } from './helpers.js'

const INTERVAL = 600_000
const clock = (start = 1_800_000_000_000) => { const c = { t: start, now: () => c.t, advance(ms) { c.t += ms } }; return c }

function node(dir, id, c, extra = {}) {
  return new LeaderLock({ dir, instanceId: id, intervalMs: INTERVAL, now: c.now, pid: extra.pid ?? 1000 + id.length, host: extra.host ?? 'h1', isPidAlive: extra.isPidAlive ?? (() => true), settleMs: 1, sleep: extra.sleep ?? (() => new Promise((r) => setTimeout(r, 1))) })
}
const readLock = async (dir) => parseLock(await readFile(join(dir, LOCK_FILE), 'utf8'))

test('争夺：两个实例同时抢，只有一个成为领导者，另一个只读', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const a = node(dir, 'a-instance', c)
  const b = node(dir, 'b-instance', c)
  const [ra, rb] = await Promise.all([a.tryAcquire(), b.tryAcquire()])
  assert.equal([ra, rb].filter(Boolean).length, 1)
  assert.equal(a.leader, ra)
  assert.equal(b.leader, rb)
  const lock = await readLock(dir)
  assert.equal(lock.instanceId, ra ? 'a-instance' : 'b-instance')
  assert.deepEqual(Object.keys(lock).sort(), ['format', 'heartbeatAt', 'host', 'instanceId', 'intervalMs', 'pid'])
  assert.deepEqual((await readdir(dir)).filter((n) => n !== LOCK_FILE), [], '临时文件都已清理')
  // 同一个实例再争取一次还是领导者；落败的仍然是跟随者
  assert.equal(await (ra ? a : b).ensure(), true)
  assert.equal(await (ra ? b : a).ensure(), false)
})

test('多个实例同时争夺空目录：恰好一个领导者', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const nodes = Array.from({ length: 8 }, (_v, i) => node(dir, 'node-' + i, c))
  await Promise.all(nodes.map((n) => n.tryAcquire()))
  assert.equal(nodes.filter((n) => n.leader).length, 1)
})

test('心跳续约：每隔间隔的三分之一重写，没到点不重写；跟随者在锁新鲜时不接管', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const a = node(dir, 'leader-a', c)
  const b = node(dir, 'follower-b', c)
  assert.equal(await a.ensure(), true)
  const first = (await readLock(dir)).heartbeatAt
  c.advance(INTERVAL / 3 - 1000)
  assert.equal(await a.ensure(), true)
  assert.equal((await readLock(dir)).heartbeatAt, first, '没到点不重写')
  c.advance(1000)
  assert.equal(await a.ensure(), true)
  const second = (await readLock(dir)).heartbeatAt
  assert.equal(Date.parse(second) - Date.parse(first), INTERVAL / 3)
  // 持续续约时，跟随者永远接管不了（哪怕时间过去很久）
  for (let i = 0; i < 12; i += 1) {
    c.advance(INTERVAL / 3)
    assert.equal(await a.ensure(), true)
    assert.equal(await b.ensure(), false)
  }
  assert.equal(b.leader, false)
})

test('领导者崩溃（同机、进程已不在）：跟随者立即接管，不必等心跳过期', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const alive = new Set([111, 222])
  const isPidAlive = (pid) => alive.has(pid)
  const a = node(dir, 'crashed-a', c, { pid: 111, isPidAlive })
  const b = node(dir, 'survivor-b', c, { pid: 222, isPidAlive })
  await a.ensure()
  assert.equal(await b.ensure(), false, '进程还在：不接管')
  alive.delete(111)
  assert.equal(await b.ensure(), true, '进程不在了：马上接管')
  assert.equal((await readLock(dir)).instanceId, 'survivor-b')
})

test('不同机器或进程仍在：只有心跳超过 3 个间隔才接管', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const a = node(dir, 'remote-a', c, { pid: 111, host: 'other-host' })
  const b = node(dir, 'local-b', c, { pid: 222, host: 'h1', isPidAlive: () => false })
  await a.ensure()
  c.advance(3 * INTERVAL - 1000)
  assert.equal(await b.ensure(), false, '另一台机器的进程无法探测，只看心跳')
  c.advance(2000)
  assert.equal(await b.ensure(), true)
  // 被接管的旧领导者（比如睡眠后醒来）下一次续约时发现不是自己，立即让位
  assert.equal(await a.ensure(), false)
  assert.equal(a.leader, false)
  assert.equal((await readLock(dir)).instanceId, 'local-b')
})

test('正常释放：只删自己的锁；释放后别的实例可以立即获取', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const a = node(dir, 'releasing-a', c)
  const b = node(dir, 'waiting-b', c)
  await a.ensure()
  assert.equal(await b.ensure(), false)
  assert.equal(b.release(), false, '跟随者释放不删别人的锁')
  assert.equal((await readLock(dir)).instanceId, 'releasing-a')
  assert.equal(a.release(), true)
  await assert.rejects(readFile(join(dir, LOCK_FILE)), { code: 'ENOENT' })
  assert.equal(await b.ensure(), true)
  assert.equal(a.release(), false, '已经不是领导者')
  assert.equal((await readLock(dir)).instanceId, 'waiting-b')
})

test('竞争接管（过期的锁，多个实例同时接管）：收敛后只有一个领导者，其余让位', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const old = node(dir, 'dead-old', c, { pid: 1, host: 'gone-host' })
  await old.ensure()
  c.advance(4 * INTERVAL)
  const nodes = Array.from({ length: 6 }, (_v, i) => node(dir, 'contender-' + i, c, { pid: 10 + i }))
  await Promise.all(nodes.map((n) => n.tryAcquire()))
  // 每个自认领导者的实例下一次动手前都对照锁文件：收敛后恰好一个
  await Promise.all(nodes.map((n) => n.ensure()))
  const leaders = nodes.filter((n) => n.leader)
  assert.equal(leaders.length, 1)
  assert.equal((await readLock(dir)).instanceId, leaders[0].instanceId)
  assert.deepEqual((await readdir(dir)).filter((n) => n !== LOCK_FILE), [])
})

test('接管前锁又变了（别人刚续约或刚接管）：放弃接管', async (t) => {
  const dir = await makeDir(t)
  const c = clock()
  const old = node(dir, 'stale-old', c, { pid: 1, host: 'gone-host' })
  await old.ensure()
  c.advance(4 * INTERVAL)
  const racer = node(dir, 'racer', c, { pid: 2 })
  const taker = node(dir, 'taker', c, { pid: 3 })
  // taker 在 racer 判定过期之后、动手之前完成接管：用 racer 的 sleep 钩子无法覆盖这一步，所以直接让 taker 先成功，
  // 再让 racer 面对一把新鲜的锁——它必须让位而不是覆盖。
  assert.equal(await taker.tryAcquire(), true)
  assert.equal(await racer.tryAcquire(), false)
  assert.equal((await readLock(dir)).instanceId, 'taker')
})

test('损坏或空的锁文件：mtime 新鲜时不接管（可能正在写），过期后可接管', async (t) => {
  const dir = await makeDir(t)
  const real = clock(Date.now())
  const a = node(dir, 'corrupt-a', real)
  await writeFile(join(dir, LOCK_FILE), '')
  assert.equal(await a.tryAcquire(), false)
  const old = new Date(Date.now() - 4 * INTERVAL)
  await utimes(join(dir, LOCK_FILE), old, old)
  assert.equal(await a.tryAcquire(), true)
  assert.equal((await readLock(dir)).instanceId, 'corrupt-a')
})

test('isLockStale：纯函数', () => {
  const env = { now: 1_000_000, intervalMs: 100, host: 'h', pid: 1, isPidAlive: () => true }
  const lock = (over = {}) => ({ format: 'workbench-review-leader@1', instanceId: 'x', pid: 2, host: 'h', heartbeatAt: new Date(1_000_000 - 200).toISOString(), intervalMs: 100, ...over })
  assert.equal(isLockStale(lock(), env), false)
  assert.equal(isLockStale(lock({ heartbeatAt: new Date(1_000_000 - 301).toISOString() }), env), true)
  assert.equal(isLockStale(lock({ heartbeatAt: 'nonsense' }), env), true)
  assert.equal(isLockStale(lock(), { ...env, isPidAlive: () => false }), true, '同机进程不在')
  assert.equal(isLockStale(lock({ host: 'other' }), { ...env, isPidAlive: () => false }), false, '别的机器不探测进程')
  assert.equal(isLockStale(lock({ pid: 1 }), { ...env, isPidAlive: () => false }), false, '同一进程里换了实例：看心跳')
  assert.equal(isLockStale(lock({ intervalMs: 1000, heartbeatAt: new Date(1_000_000 - 2000).toISOString() }), env), false, '按持有者自己的间隔计算')
  assert.equal(isLockStale(null, { ...env, mtimeMs: 1_000_000 - 1000 }), true)
  assert.equal(isLockStale(null, { ...env, mtimeMs: 1_000_000 - 10 }), false)
  assert.equal(parseLock('{"a":1}'), null)
  assert.equal(parseLock('nope'), null)
})
