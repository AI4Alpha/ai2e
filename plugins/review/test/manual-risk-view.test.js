import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { manualHintKey, needsRiskAttention, riskLevel } = require('../client/src/risk-view.js')
test('manual eligibility never inflates severity or turns unknown into high risk', () => {
  assert.equal(needsRiskAttention({ level: 'unknown' }), false)
  for (const level of ['low', 'medium']) {
    const risk = { level, hardManual: true }
    assert.equal(riskLevel(risk), level)
    assert.equal(manualHintKey({ risk }), null)
    assert.equal(manualHintKey({ risk, manualReason: 'gate-model-not-configured' }), 'manual.noGate')
    assert.equal(manualHintKey({ risk, manualReason: 'gate-manual' }), 'manual.gate')
    assert.equal(manualHintKey({ risk, manualReason: 'gate-unavailable' }), 'manual.gateUnavailable')
    assert.equal(manualHintKey({ risk, manualReason: 'unsupported-action-shape' }), 'manual.scope')
    assert.equal(manualHintKey({ risk, manualReason: 'unverified-workspace-cwd' }), 'manual.scope')
    assert.equal(manualHintKey({ risk, manualReason: 'new-unrecognized-reason' }), 'manual.scope')
    assert.equal(manualHintKey({ risk, gate: { reason: 'approve now' } }), null)
  }
  assert.equal(manualHintKey({ risk: { level: 'unknown' } }), 'manual.unknown')
  assert.equal(manualHintKey({ risk: { level: 'high' } }), 'd.needsUser')
  assert.equal(manualHintKey({ risk: { level: 'critical' }, manualReason: 'gate-unavailable' }), 'd.needsUser')
  assert.equal(manualHintKey({ risk: { level: 'low' }, nativePermission: {} }), 'native.once')
})
