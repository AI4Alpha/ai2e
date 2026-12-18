import test from 'node:test'
import assert from 'node:assert/strict'
import { defineReviewRemote } from '../lib/host/remote-core.js'
import { RiskSettings } from '../lib/risk-settings.js'
import { descriptor } from '../contract.js'
import { TOOL_NAMES } from '../lib/host/tools.js'
import { makeFixture, readyModels } from './helpers.js'
class Base { constructor(ctx) { this.ctx = ctx } }
test('risk Remote permits only owner writes, rejects AI/in-process, and does not register agent setter', async t => {
  const fx = await makeFixture(t)
  const Cls = defineReviewRemote({ Base, Remote: () => () => {}, modelSettings: readyModels(), riskSettings: new RiskSettings({ root: fx.root }), registry: () => fx.registry })
  const ctx = { typert: { register() {} }, invocation: { peer: { principal: { kind: 'owner' } } } }
  const remote = new Cls(ctx, { root: fx.root })
  const first = await remote.getRiskPolicy({})
  assert.equal(first.ok, true)
  assert.equal(first.value.threshold, 'high')
  const result = await remote.setRiskPolicy({ threshold: 'critical', expectedRevision: first.value.revision })
  assert.equal(result.ok, true)
  assert.equal(result.value.threshold, 'critical')
  assert.equal((await remote.setRiskPolicy({ threshold: 'low', expectedRevision: first.value.revision })).error.code, 'CONFLICT')
  for (const principal of ['guest', 'agent', null]) {
    ctx.invocation = principal ? { peer: { principal: { kind: principal } } } : undefined
    assert.equal((await remote.setRiskPolicy({ threshold: 'low', expectedRevision: result.value.revision })).error.code, 'FORBIDDEN')
  }
  const board = await remote.localService()
  await assert.rejects(board.setRiskPolicy({ kind: 'ai', sessionId: 's-alpha' }, { threshold: 'low', expectedRevision: result.value.revision }), { code: 'FORBIDDEN' })
  assert.equal(TOOL_NAMES.some(name => /risk.*policy|set.*risk/i.test(name)), false)
})
test('strict risk Remote codec rejects extra fields, unsupported threshold, invalid concurrency and missing CAS', () => {
  const parse = value => descriptor('setRiskPolicy').parameters[0].codec.create().parse(value)
  const expectedRevision = 'a'.repeat(64)
  for (const value of [{ threshold: 'normal', expectedRevision }, { threshold: 'low' }, { threshold: 'high', expectedRevision, secret: 'x' }, { modelConcurrency: 0, expectedRevision }]) assert.throws(() => parse(value))
  assert.deepEqual(parse({ modelConcurrency: 3, expectedRevision }), { modelConcurrency: 3, expectedRevision })
})
