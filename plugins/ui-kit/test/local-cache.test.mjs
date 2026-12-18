import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLocalCache } from '../src/local-cache.js'

function fakeStorage(limit = Infinity) {
  const map = new Map()
  return { map, get length() { return map.size }, key: i => [...map.keys()][i] ?? null, getItem: k => (map.has(k) ? map.get(k) : null), removeItem: k => { map.delete(k) },
    setItem: (k, v) => { if ([...map.values()].join('').length + v.length > limit) throw new Error('quota'); map.set(k, v) } }
}
const make = (extra = {}) => { const clock = { t: 1000 }; const storage = fakeStorage(); const cache = createLocalCache({ namespace: 'x', storage, now: () => clock.t, ttlMs: 100, expireMs: 1000, ...extra }); return { clock, storage, cache } }

test('write then read: value, time, fresh; a second instance reads what the first persisted (page refresh)', () => {
  const { storage, cache, clock } = make()
  assert.equal(cache.read('a'), null)
  assert.deepEqual(cache.write('a', { n: 1 }), { ok: true, persisted: true })
  assert.deepEqual(cache.read('a'), { value: { n: 1 }, at: 1000, stale: false })
  const reopened = createLocalCache({ namespace: 'x', storage, now: () => clock.t, ttlMs: 100, expireMs: 1000 })
  assert.deepEqual(reopened.read('a').value, { n: 1 })
})

test('stale after ttl is still returned and flagged; after expire it is dropped everywhere', () => {
  const { cache, clock, storage } = make()
  cache.write('a', 1)
  clock.t += 500; assert.deepEqual(cache.read('a'), { value: 1, at: 1000, stale: true })
  clock.t += 600; assert.equal(cache.read('a'), null); assert.equal(storage.map.size, 0)
})

test('subscribers hear changes only; an identical rewrite is silent; unsubscribe stops it; a throwing subscriber does not break the writer', () => {
  const { cache } = make(); let calls = 0
  const off = cache.subscribe('a', () => { calls++ }); cache.subscribe('a', () => { throw new Error('boom') })
  cache.write('a', 1); cache.write('a', 1); cache.write('a', 2)
  assert.equal(calls, 2); off(); cache.write('a', 3); assert.equal(calls, 2)
})

test('failures never throw: no storage, quota, oversize, corrupt entry, wrong version, unserializable', () => {
  assert.deepEqual(createLocalCache({ namespace: 'x', storage: null }).write('a', 1), { ok: true, persisted: false, reason: 'no-storage' })
  const quota = createLocalCache({ namespace: 'x', storage: fakeStorage(5) })
  assert.equal(quota.write('a', 'longer than five').reason, 'write-failed'); assert.equal(quota.read('a').value, 'longer than five')
  const big = createLocalCache({ namespace: 'x', storage: fakeStorage(), maxBytes: 10 })
  assert.equal(big.write('a', 'x'.repeat(50)).reason, 'oversize'); assert.ok(big.read('a'))
  const storage = fakeStorage(); storage.map.set('wb-cache:x:v1:bad', '{not json'); storage.map.set('wb-cache:x:v1:old', JSON.stringify({ v: 0, at: 1, value: 1 }))
  const cache = createLocalCache({ namespace: 'x', storage })
  assert.equal(cache.read('bad'), null); assert.equal(cache.read('old'), null)
  const circular = {}; circular.self = circular
  assert.equal(cache.write('c', circular).reason, 'unserializable'); assert.equal(cache.read('c'), null)
})

test('sanitize runs before anything is stored; namespaces and versions are isolated; clear removes only its own keys', () => {
  const storage = fakeStorage()
  const a = createLocalCache({ namespace: 'a', storage, sanitize: (_k, v) => ({ ...v, token: undefined }) })
  const b = createLocalCache({ namespace: 'b', storage }); const a2 = createLocalCache({ namespace: 'a', version: 2, storage })
  a.write('k', { name: 'n', token: 'secret' }); b.write('k', 'other')
  assert.deepEqual(a.read('k').value, { name: 'n' }); assert.ok(![...storage.map.values()].join('').includes('secret'))
  assert.equal(a2.read('k'), null); a.clear(); assert.equal(a.read('k'), null); assert.equal(b.read('k').value, 'other')
})
