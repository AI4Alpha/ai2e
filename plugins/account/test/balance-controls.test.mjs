import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { WB_CSS } from '../../ui-kit/src/wb-css.js'
import { buildClient } from '../scripts/build.mjs'
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
test('shipped bundle is the current build and inlines shared wb controls without runtime dependencies', async () => {
  assert.equal(source, await buildClient())
  assert.ok(source.includes(JSON.stringify(WB_CSS)))
  assert.doesNotMatch(source, /\/\*@@|https?:\/\/[^'"\s]*\.(?:css|woff2?)\b/)
})
