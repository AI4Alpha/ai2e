import test from 'node:test'
import assert from 'node:assert/strict'
import { isLinearIssueSession, toolSessionId } from '../lib/host/session-origin.js'
import { apply } from '../index.js'
import { TOOL_NAMES } from '../lib/host/tools.js'

function fixture(origin) {
  const registrations = [], sections = []
  let serviceReads = 0
  const ctx = {
    get: (name) => name === 'linearSessionOrigin' ? origin : undefined,
    review: { localService: async () => { serviceReads++; return {} } },
    tools: { register: (definition, options) => { registrations.push({ definition, options }); return () => {} } },
    effect: (fn) => fn(),
    inject: (names, callback) => {
      if (names.includes('systemPrompt')) callback({ effect: (fn) => fn(), systemPrompt: { section: (value) => { sections.push(value); return () => {} } } })
    },
  }
  apply(ctx)
  return { registrations, sections, reads: () => serviceReads }
}

test('origin lookup accepts only strict true and preserves ordinary behavior on missing/error', async () => {
  for (const value of [false, undefined, null, 1, 'true', {}, []]) {
    assert.equal(await isLinearIssueSession({ get: () => ({ ownsSession: async () => value }) }, 's'), false)
  }
  assert.equal(await isLinearIssueSession({ get: () => ({ ownsSession: async () => true }) }, 's'), true)
  assert.equal(await isLinearIssueSession({}, 's'), false)
  assert.equal(await isLinearIssueSession({ get() { throw Error('unavailable') } }, 's'), false)
  assert.equal(await isLinearIssueSession({ linearSessionOrigin: { ownsSession: async () => { throw Error('read') } } }, 's'), false)
  let reads = 0
  const ctx = { get: () => ({ ownsSession: async () => { reads++; return true } }) }
  for (const id of [undefined, null, '', ' ', 42]) assert.equal(await isLinearIssueSession(ctx, id), false)
  assert.equal(reads, 0)
  assert.equal(toolSessionId({ agent: { id: 'agent-other', session: { id: 's' } } }), 's')
  assert.equal(toolSessionId({ agent: { id: 'agent-only' } }), undefined)
  assert.equal(toolSessionId({ sessionId: 's', agent: { title: 'Linear A4A-2281' } }), undefined)
})

test('all review tools use public registration when and deny execution before service work', async () => {
  const { registrations, reads } = fixture({ ownsSession: async (id) => id === 'linear' })
  await Promise.resolve()
  const before = reads()
  assert.deepEqual(registrations.map(({ definition }) => definition.name), [...TOOL_NAMES])
  for (const { definition, options } of registrations) {
    assert.equal(await options.when({ agent: { id: 'different-agent', session: { id: 'linear' } } }), false)
    assert.equal(await options.when({ agent: { id: 'ordinary', title: 'Linear issue A4A-2281' } }), true)
    await assert.rejects(definition.execute({}, { agent: { id: 'different-agent', session: { id: 'linear' } } }), { code: 'LINEAR_SESSION_REVIEW_DISABLED' })
  }
  assert.equal(reads(), before)
})

test('execute rechecks provenance rather than trusting earlier admission or cached values', async () => {
  let owned = false, calls = 0
  const { registrations } = fixture({ ownsSession: async () => { calls++; return owned } })
  const { definition, options } = registrations[0]
  assert.equal(await options.when({ agent: { id: 'different-agent', session: { id: 's' } } }), true)
  owned = true
  await assert.rejects(definition.execute({}, { agent: { id: 'different-agent', session: { id: 's' } } }), { code: 'LINEAR_SESSION_REVIEW_DISABLED' })
  owned = false
  assert.equal(await options.when({ agent: { id: 'different-agent', session: { id: 's' } } }), true)
  assert.equal(calls, 3)
})

test('missing and failing origin services leave public when enabled and prompt text synchronous', async () => {
  for (const origin of [undefined, { ownsSession: async () => { throw Error('unavailable') } }]) {
    const { registrations, sections } = fixture(origin)
    for (const { options } of registrations) assert.equal(await options.when({ agent: { id: 'different-agent', session: { id: 's' } } }), true)
    assert.equal(typeof sections[0].text({ agent: { id: 'different-agent', session: { id: 's' } } }), 'string')
  }
})
