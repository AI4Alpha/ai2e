// Integration smoke against the currently installed Harness public packages.
// ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/smoke-remote.mjs
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const resolve = name => pathToFileURL(require.resolve(name, { paths: [process.env.DSH_INSTALL_DIR] })).href
const { Context } = await import(resolve('@deepseek-ai/cordis'))
const { remoteMethods } = await import(resolve('@deepseek-ai/dsh-typert-protocol'))
let source = await readFile(new URL('../index.js', import.meta.url), 'utf8')
for (const name of ['@deepseek-ai/dsh-typert-protocol', '@deepseek-ai/schemastery']) source = source.replace(`'${name}'`, `'${resolve(name)}'`)
for (const local of ['account.js', 'identity.js', 'session.js', 'models.js', 'oauth.js', 'migrate.js']) source = source.replace(`'./lib/${local}'`, JSON.stringify(new URL(`../lib/${local}`, import.meta.url).href))
const { default: Account } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
const ctx = new Context()
ctx.provide('credentials', { readRecord: async () => undefined, modifyRecord: async () => undefined, deleteRecord: async () => undefined })
const registered = new Set()
const cancelled = new Set()
ctx.provide('authorization', { registerFlow(flow) { registered.add(flow.key); return () => registered.delete(flow.key) }, cancel(key) { cancelled.add(key) } })
const fiber = await ctx.plugin(Account, { baseUrl: 'https://ai2e.ai4a.dev', identity: { issuer: 'https://account.ai4a.dev', clientId: '9add067a62984a0f06c67c9fc438ab46' }, openBrowser: false, timeoutMs: 1000 })
const service = ctx.workbenchAccount
assert.equal(service.typertRemote.namespace, 'workbenchAccount')
const markers = remoteMethods(service)
console.log('Remote markers:', markers.map(marker => marker.method))
assert.deepEqual(markers.map(marker => marker.method).sort(), ['addModelRoutes', 'authorizeAi2e', 'cancel', 'connectionSettings', 'login', 'logout', 'modelGroups', 'profile', 'refresh', 'status', 'updateConnectionSettings'])
assert.deepEqual(await service.status(), { connected: false, inFlight: false, ai2e: { connected: false } })
assert.deepEqual([...registered].sort(), ['account/identity', 'account/ai2e'])
const settings = await service.connectionSettings()
assert.deepEqual({ ...settings, editable: undefined }, { baseUrl: 'https://ai2e.ai4a.dev', issuer: 'https://account.ai4a.dev', clientId: '9add067a62984a0f06c67c9fc438ab46', openBrowser: false, editable: undefined })
assert.equal((await service.updateConnectionSettings('http://example.com', 'https://account.ai4a.dev', 'x', true)).error.code, 'INVALID_URL')
await fiber.dispose()
assert.deepEqual([...cancelled].sort(), ['account/identity', 'account/ai2e'])
assert.equal(registered.size, 0)
assert.equal(service.controller.generation, 1)
assert.equal(service.identity.generation, 1)
console.log('Installed Cordis Service, two authorization flows, Remote decorators and awaited disposal smoke passed')
