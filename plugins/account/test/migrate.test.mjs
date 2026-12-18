import test from 'node:test'
import assert from 'node:assert/strict'
import { migrateLegacyRecords, LEGACY_RECORDS } from '../lib/migrate.js'
import { IDENTITY_KEY } from '../lib/identity.js'
import { KEY } from '../lib/account.js'
import { KEYS_RECORD } from '../lib/models.js'

function store(initial) {
  const records = new Map(Object.entries(initial))
  return {
    records,
    async readRecord(key) { return records.get(key) },
    async modifyRecord(key, change) { const next = await change(records.get(key)); if (next !== undefined) records.set(key, next); return records.get(key) },
    async deleteRecord(key) { records.delete(key) },
  }
}

test('legacy keys map onto the keys the component uses now', () => {
  assert.deepEqual(LEGACY_RECORDS.map(([, to]) => to), [IDENTITY_KEY, KEY, KEY, KEYS_RECORD])
})

test('the grant stored under account/sub2api before the ai2e rename moves to account/ai2e', async () => {
  const grant = { kind: 'grant', payload: { base: 'https://ai2e' } }
  const s = store({ 'account/sub2api': grant })
  assert.deepEqual(await migrateLegacyRecords(s), ['account/ai2e'])
  assert.deepEqual([...s.records.keys()], ['account/ai2e'])
  assert.equal(s.records.get('account/ai2e'), grant)
})

test('records under the standalone package key names move to account/<id> once', async () => {
  const grant = { kind: 'grant', payload: { issuer: 'https://id', clientId: 'c' } }
  const s = store({ 'ai4a-account/identity': grant, 'dsh-account/sub2api': { kind: 'grant', payload: { base: 'https://s2a' } }, 'ai4a-account/keys': { kind: 'grant', payload: { keys: [70] } } })
  assert.deepEqual(await migrateLegacyRecords(s), ['account/identity', 'account/ai2e', 'account/keys'])
  assert.deepEqual([...s.records.keys()].sort(), ['account/ai2e', 'account/identity', 'account/keys'])
  assert.equal(s.records.get('account/identity'), grant)
  assert.deepEqual(await migrateLegacyRecords(s), [], 'a second run moves nothing')
})

test('an existing record under the new key wins and the legacy copy is discarded', async () => {
  const current = { kind: 'grant', payload: { fresh: true } }
  const s = store({ 'account/identity': current, 'ai4a-account/identity': { kind: 'grant', payload: { stale: true } } })
  assert.deepEqual(await migrateLegacyRecords(s), [])
  assert.equal(s.records.get('account/identity'), current)
  assert.equal(s.records.has('ai4a-account/identity'), false)
})

test('missing credential service is a no-op', async () => {
  assert.deepEqual(await migrateLegacyRecords(undefined), [])
})
