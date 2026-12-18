import test from 'node:test'
import assert from 'node:assert/strict'
import { readProfile } from '../lib/oauth.js'

function fetcherFor(toolResult, sse = false) {
  return async (_url, init) => {
    const message = JSON.parse(init.body)
    if (!message.id) return new Response(null, { status: 202 })
    const reply = { jsonrpc: '2.0', id: message.id, result: message.method === 'initialize' ? { protocolVersion: '2025-03-26' } : toolResult }
    return sse ? new Response(`event: message\ndata: ${JSON.stringify(reply)}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : Response.json(reply)
  }
}
const grant = { base: 'https://fixture.invalid', accessToken: 'mock-oauth-only' }
const user = { username: 'Alice', email: 'alice@example.test', balance: 0, password: 'private', identities: { secret: 'private' }, access_token: 'private' }
const envelope = { http_status: 200, result: { code: 0, message: 'success', data: user } }
for (const sse of [false, true]) test(`mainline MCP text HTTP/REST envelope exposes profile only (${sse ? 'SSE' : 'JSON'})`, async () => {
  const result = await readProfile(grant, fetcherFor({ content: [{ type: 'text', text: JSON.stringify(envelope) }] }, sse))
  assert.deepEqual(result, { username: 'Alice', email: 'alice@example.test', balance: 0 })
  assert.equal(JSON.stringify(result).includes('private'), false)
})
test('structured HTTP/REST envelope also unwraps', async () => {
  assert.deepEqual(await readProfile(grant, fetcherFor({ structuredContent: envelope })), { username: 'Alice', email: 'alice@example.test', balance: 0 })
})
test('legacy data envelope and decimal string balance remain supported', async () => {
  assert.deepEqual(await readProfile(grant, fetcherFor({ structuredContent: { data: { nickname: 'Alice', balance: '12.345600' } } })), { nickname: 'Alice', balance: '12.345600' })
})
for (const value of [
  { http_status: 403, result: { code: 403, message: 'private', data: user } },
  { http_status: 200, result: { code: 500, message: 'private', data: user } },
]) test('wrapped management errors do not masquerade as empty success', async () => {
  await assert.rejects(readProfile(grant, fetcherFor({ content: [{ type: 'text', text: JSON.stringify(value) }] })), error => error.code === 'MCP_FAILED' && !error.message.includes('private'))
})
for (const value of [{}, { data: null }, { secret: 'private' }, { balance: Infinity }]) test('unrecognized profile yields a visible sanitized parsing error', async () => {
  await assert.rejects(readProfile(grant, fetcherFor({ structuredContent: value })), { code: 'INVALID_RESPONSE' })
})
