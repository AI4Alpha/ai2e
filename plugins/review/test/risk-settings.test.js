import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RiskSettings, RISK_LEVELS } from '../lib/risk-settings.js'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const projection = require('../client/src/risk-view.js')
function fixture(t, initial) { const root = mkdtempSync(join(tmpdir(), 'review-risk-')); t.after(() => rmSync(root, { recursive: true, force: true })); return new RiskSettings({ root, initial }) }

test('default high/concurrency3, config fallback, owner priority and per-read partial CAS', t => {
  const store = fixture(t)
  assert.deepEqual([store.read().threshold, store.read().modelConcurrency, store.read().source], ['high', 3, 'default'])
  const old = store.read()
  const saved = store.write({ modelConcurrency: 5, expectedRevision: old.revision })
  assert.deepEqual([saved.threshold, saved.modelConcurrency, saved.source], ['high', 5, 'owner'])
  const other = new RiskSettings({ root: store.root, initial: { threshold: 'critical' } })
  assert.deepEqual(other.read(), saved)
  assert.throws(() => other.write({ threshold: 'low', expectedRevision: old.revision }), { code: 'CONFLICT' })
  const next = other.write({ threshold: 'medium', expectedRevision: saved.revision })
  assert.equal(next.modelConcurrency, 5)
  assert.deepEqual(store.read(), next)
  assert.equal(statSync(store.file).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(store.root), ['_risk-policy.json'])
  assert.equal(new RiskSettings({ memory: true, initial: { threshold: 'critical' } }).read().threshold, 'critical')
})

test('strict enums, bounds and malformed records fail closed without overwriting original', t => {
  const store = fixture(t)
  const revision = store.read().revision
  for (const patch of [{ threshold: 'normal' }, { threshold: 'HIGH' }, { modelConcurrency: 0 }, { modelConcurrency: 17 }, { modelConcurrency: 1.5 }, { modelConcurrency: '3' }, { secrets: true }]) assert.throws(() => store.write({ ...patch, expectedRevision: revision }), { code: 'INVALID' })
  assert.throws(() => store.write({ threshold: 'low' }), { code: 'INVALID' })
  for (const text of ['{broken', '{"format":"future"}', '{"threshold":"unknown"}']) {
    writeFileSync(store.file, text)
    assert.equal(store.read().blocked, true)
    assert.equal(store.read().threshold, null)
    assert.throws(() => store.write({ threshold: 'high', expectedRevision: store.read().revision }), { code: 'UNAVAILABLE' })
    assert.equal(readFileSync(store.file, 'utf8'), text)
  }
  for (const initial of [{ threshold: 'unknown' }, {}, null, { threshold: 'high', modelConcurrency: 99 }]) assert.equal(new RiskSettings({ memory: true, initial }).read().blocked, true)
})

test('legacy owner record defaults concurrency3; contention refuses without cleanup of foreign lock', t => {
  const store = fixture(t)
  store.write({ threshold: 'critical', expectedRevision: store.read().revision })
  const record = JSON.parse(readFileSync(store.file, 'utf8')); delete record.modelConcurrency
  writeFileSync(store.file, JSON.stringify(record))
  assert.equal(store.read().modelConcurrency, 3)
  writeFileSync(store.file + '.lock', 'foreign')
  assert.throws(() => store.write({ threshold: 'low', expectedRevision: store.read().revision }), { code: 'CONFLICT' })
  assert.equal(readFileSync(store.file + '.lock', 'utf8'), 'foreign')
})

test('client four-level projection and palette are consistent, legacy normal maps low', () => {
  assert.deepEqual(projection.RISK_LEVELS, RISK_LEVELS)
  assert.deepEqual(RISK_LEVELS.map(level => projection.riskLevel({ level })), RISK_LEVELS)
  assert.equal(projection.riskLevel({ level: 'normal' }), 'low')
  assert.equal(projection.riskLevel({ level: 'invalid' }), 'unknown')
  const css = require('../client/src/styles.js')
  for (const level of RISK_LEVELS) { assert.ok(css.includes('.rvw-risk-' + level)); assert.ok(css.includes('[data-popup-risk-tone=' + level + ']')) }
  assert.match(css, /--rvw-risk-high:color-mix/)
})
