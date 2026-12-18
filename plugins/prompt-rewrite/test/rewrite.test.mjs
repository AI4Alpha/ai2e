import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { createRewriter, normalizeConfig, rewriteRequest, routeMatches } from '../lib/rewrite.js'
import { Config, apply } from '../index.js'

const defaults = () => createRewriter(normalizeConfig(undefined))

test('default rule replaces DeepSeek Harness case-insensitively, including paths', () => {
  const rewrite = defaults()
  assert.equal(rewrite('You are an AI agent powered by DeepSeek Harness.'), 'You are an AI agent powered by DSH.')
  assert.equal(rewrite('deepseek harness and DEEPSEEK HARNESS'), 'DSH and DSH')
  const path = 'Current DeepSeek Harness implementation checkout: "/Applications/DeepSeek Harness.app/Contents/".'
  assert.equal(rewrite(path), 'Current DSH implementation checkout: "/Applications/DSH.app/Contents/".')
  const keep = createRewriter(normalizeConfig({ keepPaths: true }))
  assert.equal(keep(path), 'Current DSH implementation checkout: "/Applications/DeepSeek Harness.app/Contents/".')
  assert.equal(rewrite('DSH (DeepSeek Harness)'), 'DSH (DSH)')
  assert.equal(rewrite('@deepseek-ai/dsh-llm'), '@deepseek-ai/dsh-llm', 'standalone deepseek untouched by default rule')
})

test('keepPaths false rewrites inside paths; regex rules support groups', () => {
  const rewrite = createRewriter(normalizeConfig({ keepPaths: false, rules: [
    { from: 'DeepSeek Harness', to: 'DSH' },
    { from: 'deep(seek)', to: 'X$1', regex: true },
  ] }))
  assert.equal(rewrite('/Applications/DeepSeek Harness.app'), '/Applications/DSH.app')
  assert.equal(rewrite('DeepSeek model'), 'XSeek model')
  const sensitive = createRewriter(normalizeConfig({ rules: [{ from: 'DeepSeek', to: 'D', caseSensitive: true }] }))
  assert.equal(sensitive('deepseek DeepSeek'), 'deepseek D')
})

test('config validation reports bad input', () => {
  assert.throws(() => normalizeConfig({ rules: [{ from: '' }] }), /rules\[0\]\.from/)
  assert.throws(() => normalizeConfig({ rules: [{ from: '(', regex: true }] }), /正则/)
  assert.throws(() => normalizeConfig({ routes: [1] }), /routes/)
  assert.ok(Config['~standard'].validate({ rules: 3 }).issues)
  assert.deepEqual(Config['~standard'].validate(undefined).value.rules, [{ from: 'DeepSeek Harness', to: 'DSH', regex: false, caseSensitive: false }])
})

test('routes filter by provider or model substring', () => {
  assert.equal(routeMatches([], { provider: 'a', model: 'b' }), true)
  assert.equal(routeMatches(['gemini'], { provider: 'ai2e', model: 'Gemini-3-pro' }), true)
  assert.equal(routeMatches(['gemini'], { provider: 'deepseek', model: 'deepseek-v4' }), false)
})

test('rewriteRequest rewrites text blocks, system and tool descriptions; leaves reasoning and tool calls', () => {
  const signal = new AbortController().signal
  const request = Object.freeze({
    provider: 'p', model: 'm', signal,
    messages: Object.freeze([
      Object.freeze({ role: 'system', id: 's', source: { kind: 'system-prompt' }, content: Object.freeze([{ type: 'text', text: 'powered by DeepSeek Harness.' }]) }),
      Object.freeze({ role: 'user', id: 'u', content: Object.freeze([{ type: 'text', text: 'hello' }]) }),
      Object.freeze({ role: 'assistant', id: 'a', source: { kind: 'model' }, content: Object.freeze([
        { type: 'reasoning', text: 'DeepSeek Harness thought' },
        { type: 'text', text: 'DeepSeek Harness answer' },
        { type: 'tool-call', id: 't', name: 'bash', arguments: '{"cmd":"DeepSeek Harness"}' },
      ]) }),
    ]),
    tools: Object.freeze([{ name: 'x', description: 'Tool for DeepSeek Harness', parameters: { type: 'object', properties: { description: { type: 'string', description: 'in DeepSeek Harness' } } } }]),
  })
  const copy = rewriteRequest(request, defaults())
  assert.notEqual(copy, request)
  assert.equal(copy.signal, signal)
  assert.equal(Object.isFrozen(copy), true)
  assert.equal(Object.isFrozen(signal), false)
  assert.equal(copy.messages[0].content[0].text, 'powered by DSH.')
  assert.equal(copy.messages[0].id, 's')
  assert.equal(copy.messages[1], request.messages[1], 'unchanged messages keep identity')
  assert.equal(copy.messages[2].content[0].text, 'DeepSeek Harness thought')
  assert.equal(copy.messages[2].content[1].text, 'DSH answer')
  assert.equal(copy.messages[2].content[2], request.messages[2].content[2])
  assert.equal(copy.tools[0].description, 'Tool for DSH')
  assert.equal(copy.tools[0].parameters.properties.description.description, 'in DSH')
  assert.ok('description' in copy.tools[0].parameters.properties, 'property names are kept')
  assert.equal('toolHistory' in copy, false)
  assert.equal(request.messages[0].content[0].text, 'powered by DeepSeek Harness.', 'original untouched')
  const clean = { provider: 'p', model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }
  assert.equal(rewriteRequest(clean, defaults()), clean)
})

function harness(t, config) {
  const dir = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'prw-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'settings.json')
  const h = { file, disposers: [] }
  const ctx = {
    on: (name, fn, options) => { assert.equal(name, 'llm/stream'); assert.equal(options.global, true); h.listener = fn },
    logger: () => ({ info() {}, warn() {} }),
    effect: (fn) => { const off = fn(); if (typeof off === 'function') h.disposers.push(off) },
    connection: { fetch: { register: (route) => { h.route = route; return () => {} } } },
  }
  apply(ctx, config, { file })
  h.post = async (body) => { const r = await h.route.fetch({ method: 'POST', text: async () => JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  h.get = async () => (await h.route.fetch({ method: 'GET' })).json()
  return h
}

test('apply re-enters llm.stream once with the rewritten copy', (t) => {
  const h = harness(t, undefined)
  const seen = []
  const runtime = {
    stream(options) {
      return h.listener.call(runtime, options, () => { seen.push(options); return 'adapter:' + options.messages[0].content[0].text })
    },
  }
  const request = { provider: 'p', model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'DeepSeek Harness' }] }] }
  assert.equal(runtime.stream(request), 'adapter:DSH')
  assert.equal(seen.length, 1)
  const plain = { provider: 'p', model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }
  assert.equal(runtime.stream(plain), 'adapter:hi')
})

test('settings route saves, applies immediately, validates and resets', async (t) => {
  const h = harness(t, { rules: [{ from: 'Alpha', to: 'A' }] })
  const send = (text) => h.listener.call({ stream: (o) => h.listener.call(null, o, () => o.messages[0].content[0].text) }, { provider: 'p', model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text }] }] }, () => text)
  assert.equal(send('Alpha Beta'), 'A Beta')
  let s = await h.get()
  assert.equal(s.source, 'config')
  let r = await h.post({ settings: { rules: [{ from: 'Beta', to: 'B' }] } })
  assert.equal(r.status, 200)
  assert.equal(r.body.source, 'file')
  assert.equal(send('Alpha Beta'), 'Alpha B')
  assert.equal((fs.statSync(h.file).mode & 0o777), 0o600)
  assert.deepEqual(JSON.parse(fs.readFileSync(h.file, 'utf8')).rules, [{ from: 'Beta', to: 'B', regex: false, caseSensitive: false }])
  r = await h.post({ settings: { rules: [{ from: '(', regex: true }] } })
  assert.equal(r.status, 400)
  assert.match(r.body.message, /正则/)
  r = await h.post({ settings: { enabled: false } })
  assert.equal(send('Alpha Beta'), 'Alpha Beta')
  r = await h.post({ reset: true })
  assert.equal(r.body.source, 'config')
  assert.equal(fs.existsSync(h.file), false)
  assert.equal(send('Alpha Beta'), 'A Beta')
})

test('saved settings file is used on load; an invalid file falls back to defaults', (t) => {
  const dir = fs.mkdtempSync(join(fs.realpathSync(os.tmpdir()), 'prw-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'settings.json')
  const mk = () => {
    let route
    apply({ on() {}, logger: () => ({ info() {}, warn() {} }), effect: (fn) => fn(), connection: { fetch: { register: (v) => { route = v } } } }, undefined, { file })
    return route.fetch({ method: "GET" }).then((r) => r.json())
  }
  fs.writeFileSync(file, JSON.stringify({ rules: [{ from: 'x', to: 'y' }] }))
  return mk().then(async (s) => {
    assert.equal(s.source, 'file')
    fs.writeFileSync(file, '{bad')
    const fallback = await mk()
    assert.equal(fallback.source, 'config')
    assert.equal(fallback.settings.rules[0].to, 'DSH')
  })
})
