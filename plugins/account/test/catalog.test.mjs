import test from 'node:test'
import assert from 'node:assert/strict'
import { CODEX_MANIFEST_URL, enrichModel, enrichModels, fetchCodexWindows, findCatalogModel, loadCodexWindows, parseCodexManifest, reasoningEffortsOf, resetCatalogCache, resetCodexWindowsCache } from '../lib/model-catalog.js'

const OPUS_55 = { id: 'claude-opus-5-5', api: 'anthropic-messages', reasoning: true, input: ['text', 'image'], contextWindow: 1000000, maxTokens: 128000,
  thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
  compat: { supportsMidConvoEffort: true, forceAdaptiveThinking: true, supportsTemperature: false, supportsStrictTools: true, allowedFallbackModels: [] } }
const FABLE_5 = { id: 'claude-fable-5', api: 'anthropic-messages', reasoning: true, input: ['text', 'image'], thinkingLevelMap: { off: null, xhigh: 'xhigh', max: 'max' }, compat: { forceAdaptiveThinking: true } }
const GPT_54 = { id: 'gpt-5.4', api: 'openai-responses', reasoning: true, input: ['text', 'image'], thinkingLevelMap: { off: 'none', minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: null }, compat: { supportsStrictMode: true, supportsToolSearch: true } }

test('reasoning levels keep only spelled levels', () => {
  assert.deepEqual(reasoningEffortsOf(OPUS_55), { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' })
  assert.deepEqual(reasoningEffortsOf(GPT_54), { off: 'none', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' })
  assert.deepEqual(reasoningEffortsOf({ reasoning: true }), { low: 'low', medium: 'medium', high: 'high' })
  assert.equal(reasoningEffortsOf({ reasoning: false }), false)
})

test('anthropic models get offered compat switches, including supportsTemperature', () => {
  assert.deepEqual(enrichModel({ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }, OPUS_55, 'anthropic-messages', 'anthropic'), {
    id: 'claude-opus-5-5', name: 'Claude Opus 5.5', contextWindow: 1000000, maxTokens: 128000, input: ['text', 'image'],
    reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
    compat: { supportsTemperature: false, forceAdaptiveThinking: true, supportsStrictTools: true },
  })
})

test('compat is not copied across protocols; reasoning levels are', () => {
  const out = enrichModel({ id: 'gpt-5.4', name: 'GPT-5.4' }, GPT_54, 'openai-completions', 'openai')
  assert.equal(out.compat, undefined)
  assert.deepEqual(out.reasoningEfforts, { off: 'none', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' })
})

test('family fallback and unknown Claude models', () => {
  const table = new Map([[OPUS_55.id, OPUS_55], [FABLE_5.id, FABLE_5]])
  assert.equal(findCatalogModel(table, 'claude-fable-5-2'), FABLE_5)
  assert.equal(findCatalogModel(new Map([['gpt-5', GPT_54]]), 'gpt-5-mini'), undefined, 'short ids never fall back')
  const dated = new Map([['gpt-5.4', GPT_54], ['claude-opus-5', OPUS_55]])
  assert.equal(findCatalogModel(dated, 'gpt-5.4-2026-03-05'), GPT_54, 'release-date suffix is ignored')
  assert.equal(findCatalogModel(dated, 'claude-mythos-5-2'), OPUS_55, 'unknown Claude family maps to Opus of that generation')
  assert.equal(findCatalogModel(dated, 'claude-mythos-preview'), undefined)
  assert.deepEqual(enrichModel({ id: 'claude-mythos-5-2', name: 'x' }, undefined, 'anthropic-messages', 'anthropic'), { id: 'claude-mythos-5-2', name: 'x', compat: { supportsTemperature: false } })
  assert.deepEqual(enrichModel({ id: 'other', name: 'o' }, undefined, 'openai-completions', 'openai'), { id: 'other', name: 'o' })
})

test('a catalog that fails to load leaves models unchanged', async () => {
  resetCatalogCache()
  const models = [{ id: 'gpt-x', name: 'gpt-x' }]
  assert.deepEqual(await enrichModels(models, 'openai', 'openai-completions', async () => { throw new Error('no catalog') }), models.map(model => ({ ...model, contextWindow: 600000 })))
  resetCatalogCache()
  assert.deepEqual(await enrichModels([{ id: 'claude-opus-5-5', name: 'O' }], 'anthropic', 'anthropic-messages', async () => ({ getBuiltinModels: p => p === 'anthropic' ? [OPUS_55] : [] })),
    [{ id: 'claude-opus-5-5', name: 'O', contextWindow: 600000, maxTokens: 128000, input: ['text', 'image'], reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' }, compat: { supportsTemperature: false, forceAdaptiveThinking: true, supportsStrictTools: true } }])
  resetCatalogCache()
})

test('Codex manifest parsing keeps positive integer windows by slug', () => {
  const windows = parseCodexManifest({ models: [
    { slug: 'gpt-6.1-sol', context_window: 500000, max_context_window: 872000 },
    { slug: 'gpt-6-sol', context_window: 272000 },
    { slug: 'gpt-6-sol', context_window: 1 },
    { slug: 'no-window' }, { slug: 'zero', context_window: 0 }, { slug: 'float', context_window: 1.5 }, { slug: '', context_window: 9 }, null,
  ] })
  assert.deepEqual([...windows], [['gpt-6.1-sol', 500000], ['gpt-6-sol', 272000]])
  assert.equal(parseCodexManifest({ data: [] }).size, 0)
  assert.equal(parseCodexManifest(null).size, 0)
})

test('Codex manifest fetch resolves undefined on HTTP, JSON, empty and network failures', async () => {
  const reply = (body, status = 200) => async url => { assert.equal(url, CODEX_MANIFEST_URL); return new Response(body, { status }) }
  assert.deepEqual([...await fetchCodexWindows(reply(JSON.stringify({ models: [{ slug: 'gpt-6-sol', context_window: 272000 }] })))], [['gpt-6-sol', 272000]])
  assert.equal(await fetchCodexWindows(reply('{}', 404)), undefined)
  assert.equal(await fetchCodexWindows(reply('not json')), undefined)
  assert.equal(await fetchCodexWindows(reply(JSON.stringify({ models: [] }))), undefined)
  assert.equal(await fetchCodexWindows(async () => { throw new Error('offline') }), undefined)
})

test('Codex windows are cached after success and retried after failure', async () => {
  resetCodexWindowsCache()
  let calls = 0
  assert.equal(await loadCodexWindows(async () => { calls++; return undefined }), undefined)
  const windows = new Map([['gpt-6-sol', 272000]])
  assert.equal(await loadCodexWindows(async () => { calls++; return windows }), windows)
  assert.equal(await loadCodexWindows(async () => { calls++; return undefined }), windows)
  assert.equal(calls, 2)
  resetCodexWindowsCache()
})

test('Codex windows override the catalog window for OpenAI groups only', async () => {
  resetCatalogCache()
  const GPT_61_SOL = { ...GPT_54, id: 'gpt-6.1-sol', contextWindow: 272000, maxTokens: 128000 }
  const load = async () => ({ getBuiltinModels: p => p === 'openai' ? [GPT_61_SOL] : p === 'anthropic' ? [OPUS_55] : [] })
  const windows = new Map([['gpt-6.1-sol', 500000], ['gpt-6.2-sol', 500000], ['claude-opus-5-5', 1]])
  const out = await enrichModels([{ id: 'gpt-6.1-sol', name: 'S' }, { id: 'gpt-6.2-sol', name: 'T' }, { id: 'gpt-5.4-2026-03-05', name: 'D' }], 'openai', 'openai-completions', load, windows)
  assert.equal(out[0].contextWindow, 600000, 'local user policy wins over upstream figures')
  assert.equal(out[0].maxTokens, 128000, 'other catalog facts are kept')
  assert.deepEqual(out[1], { id: 'gpt-6.2-sol', name: 'T', contextWindow: 600000 }, 'manifest covers models the catalog lacks')
  assert.equal(out.length, 2, 'a model outside the Codex manifest is not offered on a ChatGPT-backed Codex group')
  const unknown = await enrichModels([{ id: 'gpt-5.4', name: 'X' }], 'openai', 'openai-completions', load, windows)
  assert.deepEqual(unknown.map(model => model.id), ['gpt-5.4'], 'when nothing would remain the list is kept')
  const offline = await enrichModels([{ id: 'gpt-5.4', name: 'X' }, { id: 'gpt-6.1-sol', name: 'S' }], 'openai', 'openai-completions', load, undefined)
  assert.deepEqual(offline.map(model => model.id), ['gpt-5.4', 'gpt-6.1-sol'], 'without the manifest nothing is filtered')
  const claude = await enrichModels([{ id: 'claude-opus-5-5', name: 'O' }], 'anthropic', 'anthropic-messages', load, windows)
  assert.equal(claude[0].contextWindow, 600000, 'non-OpenAI groups ignore the manifest')
  resetCatalogCache()
})

test('local chat policy excludes catalog nonchat and exact image/review identities', async () => {
  resetCatalogCache()
  const models = [{ id: 'gpt-image-1', contextWindow: 4096 }, { id: 'review', contextWindow: 8192 }, { id: 'custom', type: 'classifier', contextWindow: 512 }, { id: 'custom-image', output: ['image'], contextWindow: 256 }, { id: 'vision-chat', input: ['text', 'image'] }]
  const out = await enrichModels(models, 'openai', 'openai-completions', async () => undefined)
  assert.deepEqual(out.slice(0, 4), models.slice(0, 4))
  assert.equal(out[4].contextWindow, 600000)
  assert.equal(reasoningEffortsOf(GPT_54).max, undefined)
  // Image-generation ids without a catalog marker keep their own window; an id that only mentions images elsewhere stays chat.
  const named = [{ id: 'gemini-2.5-flash-image', contextWindow: 32768 }, { id: 'gemini-3-pro-image-preview' }, { id: 'codex-auto-review' }, { id: 'gemini-2.5-flash' }, { id: 'imagen-chat' }, { id: 'reviewer-chat' }]
  const enriched = await enrichModels(named, 'antigravity', 'anthropic-messages', async () => undefined)
  assert.deepEqual(enriched.slice(0, 3), named.slice(0, 3))
  assert.deepEqual(enriched.slice(3).map(model => model.contextWindow), [600000, 600000, 600000])
  // A stored route that already got the old 60M override from an older version loses it on the next refresh.
  const stored = await enrichModels([{ id: 'gemini-2.5-flash-image', contextWindow: 60000000 }, { id: 'review', contextWindow: 60000000 }, { id: 'gpt-image-1', contextWindow: 4096 }], 'antigravity', 'anthropic-messages', async () => undefined)
  assert.deepEqual(stored, [{ id: 'gemini-2.5-flash-image' }, { id: 'review' }, { id: 'gpt-image-1', contextWindow: 4096 }])
  resetCatalogCache()
})

test('a chat route stored with the old 60M override is refreshed to 600K; any other window is kept', async () => {
  resetCatalogCache()
  const out = await enrichModels([{ id: 'model-a', contextWindow: 60000000 }, { id: 'model-b', contextWindow: 272000 }, { id: 'model-c', contextWindow: 600000 }, { id: 'model-d' }], 'anthropic', 'anthropic-messages', async () => undefined)
  assert.deepEqual(out.map(model => model.contextWindow), [600000, 272000, 600000, 600000])
  resetCatalogCache()
})
