import test from 'node:test'
import assert from 'node:assert/strict'
import { createAi2ePort } from '../lib/ai2e-port.js'
import { createAccountHandler } from '../lib/ai2e-route.js'

test('account updates reach upstream MCP payload and survive a fresh list read', async () => {
  const persisted = { id: 7, name: 'Fixture', status: 'active', quota: 10, quota_used: 3, rate_limit_5h: 1, usage_5h: 0.5, rate_limit_1d: 2, rate_limit_7d: 5 }
  const calls = []
  const mcp = { toolNames: async () => new Set(['user_update_api_key']), tool: async (name, args) => {
    calls.push({ name, args: structuredClone(args) })
    if (name === 'user_update_api_key') { assert.equal(args.id, 7); Object.assign(persisted, args.body); return { ...persisted } }
    if (name === 'user_list_api_keys') return { items: [{ ...persisted }], total: 1 }
    if (name === 'user_get_profile') return { balance: 1 }
    throw new Error('Unexpected fixture tool')
  } }
  const port = createAi2ePort({ requireAi2e: async () => {}, ai2e: { base: 'https://fixture.invalid' }, routes: { withMcp: fn => fn(mcp), rememberedKeys: async () => [], groups: async () => ({ groups: [] }), sync: async () => ({ removed: [], added: [] }) } })
  const handle = createAccountHandler({ port: () => port, siteLinks: async () => ({ payment: 'disabled' }) })
  const body = { status: 'inactive', quota: 25, rate_limit_5h: 3, rate_limit_1d: 6, rate_limit_7d: 18 }
  const updated = await handle('POST', new URL('https://fixture.invalid/'), { action: 'agent.update', id: 7, ...body })
  assert.equal(updated.ok, true)
  assert.equal(updated.updated, true)
  assert.equal(updated.sync.status, 'synced')
  assert.equal(updated.agents[0].status, 'inactive')
  assert.deepEqual(calls.find(c => c.name === 'user_update_api_key').args, { id: 7, body })
  const read = await handle('GET', new URL('https://fixture.invalid/?view=agents'))
  assert.equal(read.ok, true)
  assert.equal(read.agents[0].status, 'inactive')
  assert.deepEqual(read.agents[0].budget, { limit: 25, used: 3 })
  assert.deepEqual(read.agents[0].fiveHour, { limit: 3, used: 0.5 })
  assert.equal(read.agents[0].daily.limit, 6)
  assert.equal(read.agents[0].weekly.limit, 18)
})
