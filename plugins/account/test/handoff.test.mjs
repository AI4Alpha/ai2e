import test from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { loopback } from '../lib/oauth.js'
import { AccountSession } from '../lib/session.js'

// Send the browser callback and resolve with the eventual response, without following redirects.
function hit(callback, query) {
  return new Promise((resolve, reject) => {
    request(`${callback.redirectUri}?${query}`, res => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { body += chunk })
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, body }))
    }).on('error', reject).end()
  })
}

test('a held callback redirects the same tab to the next authorization page', async () => {
  const callback = await loopback(new AbortController().signal, { hold: true })
  const response = hit(callback, `state=${callback.state}&code=abc`)
  assert.equal(await callback.code, 'abc')
  assert.equal(callback.holding, true)
  assert.equal(await callback.handoff('https://s2a.example/oauth/mcp/authorize?x=1'), true)
  const result = await response
  assert.equal(result.status, 302)
  assert.equal(result.location, 'https://s2a.example/oauth/mcp/authorize?x=1')
  await callback.close()
})

test('closing or handing off an unsafe URL answers the held tab with the received page', async () => {
  for (const finish of [callback => callback.close(), callback => callback.handoff('javascript:alert(1)').then(() => callback.close())]) {
    const callback = await loopback(new AbortController().signal, { hold: true })
    const response = hit(callback, `state=${callback.state}&code=abc`)
    await callback.code
    await finish(callback)
    const result = await response
    assert.equal(result.status, 200)
    assert.match(result.body, /已收到授权码/)
  }
})

test('without hold the callback answers immediately', async () => {
  const callback = await loopback(new AbortController().signal)
  const result = await hit(callback, `state=${callback.state}&code=abc`)
  assert.equal(result.status, 200)
  assert.equal(callback.holding, false)
  await callback.close()
})

test('the session sends the held sign-in tab to ai2e instead of opening a new tab', async () => {
  const identity = {}, ai2e = { login() {} }
  const opened = []
  const session = new AccountSession({ identity, ai2e, openUrl: url => opened.push(url), handoffMs: 5000 })
  const callback = await loopback(new AbortController().signal, { hold: true })
  const response = hit(callback, `state=${callback.state}&code=abc`)
  await callback.code
  identity.onHandoff(callback)
  session.openBrowser('https://s2a.example/authorize')
  const result = await response
  assert.equal(result.status, 302)
  assert.equal(result.location, 'https://s2a.example/authorize')
  assert.deepEqual(opened, [], 'No extra browser tab is opened')
  // Without a held tab, the next page opens normally.
  session.openBrowser('https://s2a.example/again')
  assert.deepEqual(opened, ['https://s2a.example/again'])
  await session.releaseBrowser()
})

test('a held tab falls back to the received page when no next link arrives in time', async () => {
  const identity = {}
  const session = new AccountSession({ identity, ai2e: { login() {} }, openUrl: () => {}, handoffMs: 50 })
  const callback = await loopback(new AbortController().signal, { hold: true })
  const response = hit(callback, `state=${callback.state}&code=abc`)
  await callback.code
  identity.onHandoff(callback)
  const result = await response
  assert.equal(result.status, 200)
  assert.match(result.body, /已收到授权码/)
  await session.releaseBrowser()
})
