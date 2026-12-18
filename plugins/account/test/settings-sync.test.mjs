import test from 'node:test'
import assert from 'node:assert/strict'
import { AccountSession } from '../lib/session.js'
import { readFileSync } from 'node:fs'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
test('settings post-event coalesces bursts and ignores own writes and disposed callbacks', async () => {
  let calls = 0
  const identity = { status: async () => ({ connected: true }), dispose: async () => {} }
  const ai2e = { status: async () => ({ connected: true }), dispose: async () => {} }
  const routes = { async syncFromServer() { calls++; session.settingsUpdated(); await wait(10) } }
  const session = new AccountSession({ identity, ai2e, routes })
  for (let i = 0; i < 10; i++) session.settingsUpdated()
  await wait(210)
  assert.equal(calls, 1)
  await wait(180)
  assert.equal(calls, 1, 'projection events must not schedule a trailing refresh loop')
  routes.syncing = Promise.resolve()
  session.settingsUpdated()
  routes.syncing = undefined
  routes.adding = Promise.resolve()
  session.settingsUpdated()
  routes.adding = undefined
  await wait(180)
  assert.equal(calls, 1)
  session.settingsUpdated()
  await session.dispose()
  await wait(180)
  assert.equal(calls, 1)
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.ok(source.includes('settings/document-updated'))
  assert.match(source, /namespace !== 'llm-pi-ai'/)
})

test('settings post-event never authorizes a remote refresh when signed out', async () => {
  let calls = 0
  const session = new AccountSession({ identity: { status: async () => ({ connected: false }), dispose: async () => {} }, ai2e: { status: async () => ({ connected: false }), dispose: async () => {} }, routes: { async syncFromServer() { calls++ } } })
  session.settingsUpdated()
  await wait(180)
  assert.equal(calls, 0)
  await session.dispose()
})
