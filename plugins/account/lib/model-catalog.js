// Model metadata for routes this plugin declares. A hand-declared pi-ai route
// does not inherit the installed catalog, so a bare `{ id, name }` model is
// treated as a non-reasoning model with default request options — for Claude
// 4.7+ that sends `temperature`, which the API rejects. The plugin therefore
// copies the installed pi-ai catalog's facts (reasoning levels, input types,
// capacities and the profile-settable compat switches) into each entry.
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { runtimeAnchors } from './runtime.js'

// The thinking levels a profile may name, as pi-ai spells them.
const LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const MODALITIES = ['text', 'image']
// Compat fields a profile may set, per wire protocol (the adapter withholds the rest).
const OFFERED_COMPAT = {
  'anthropic-messages': ['supportsEagerToolInputStreaming', 'supportsLongCacheRetention', 'supportsCacheControlOnTools', 'supportsTemperature', 'forceAdaptiveThinking', 'allowEmptySignature', 'supportsStrictTools'],
  'openai-responses': ['supportsDeveloperRole', 'supportsMaxOutputTokens', 'supportsStrictMode', 'supportsLongCacheRetention'],
  'openai-completions': ['supportsStore', 'supportsDeveloperRole', 'supportsReasoningEffort', 'supportsUsageInStreaming', 'supportsFinishReason', 'maxTokensField', 'requiresToolResultName', 'requiresAssistantAfterToolResult', 'requiresThinkingAsText', 'requiresReasoningContentOnAssistantMessages', 'thinkingFormat', 'supportsThinkingTokenBudget', 'thinkingTokenBudgetField', 'supportsStrictMode', 'cacheControlFormat', 'supportsLongCacheRetention'],
}
// ai2e group platform -> pi-ai catalog provider.
export const CATALOG_PROVIDER = { anthropic: 'anthropic', openai: 'openai', deepseek: 'deepseek', gemini: 'google' }
// Model families recognised by id, for groups whose platform has no catalog or mixes vendors (composite, antigravity).
const FAMILY_PROVIDER = [[/^claude-/, 'anthropic'], [/^(gpt-|o\d|codex-)/, 'openai'], [/^deepseek-/, 'deepseek'], [/^gemini-/, 'google']]
/** The catalog provider of a model: by its id's family, else by the group's platform. */
export function catalogProviderOf(platform, id) {
  return FAMILY_PROVIDER.find(([pattern]) => pattern.test(id))?.[1] ?? CATALOG_PROVIDER[platform]
}

/** Locate pi-ai's built-in provider catalog through the installed llm-pi-ai adapter. */
async function importBuiltinCatalog() {
  // Any module inside the DSH installation can resolve the adapter.
  const anchors = runtimeAnchors()
  for (const anchor of anchors) {
    try {
      const llm = createRequire(anchor).resolve('@deepseek-ai/dsh-llm-pi-ai/package.json')
      // pi-ai's `exports` admit neither require() nor its package.json, so find
      // its directory the way Node would: the nearest node_modules upward.
      let dir, from = path.dirname(llm)
      while (!dir) {
        const candidate = path.join(from, 'node_modules', '@earendil-works', 'pi-ai')
        if (existsSync(path.join(candidate, 'package.json'))) dir = candidate
        else if (path.dirname(from) === from) break
        else from = path.dirname(from)
      }
      if (!dir) continue
      const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
      const entry = pkg.exports?.['./providers/*']
      const target = typeof entry === 'string' ? entry : typeof entry?.import === 'string' ? entry.import : entry?.import?.default ?? entry?.default
      if (typeof target !== 'string') continue
      const mod = await import(pathToFileURL(path.join(dir, target.replace('*', 'all'))).href)
      if (typeof mod.getBuiltinModels === 'function') return mod
    } catch {}
  }
  return undefined
}

let cached
/**
 * Built-in catalog models keyed by catalog provider then model id. Resolves to
 * empty maps when the catalog cannot be loaded, so route creation never fails on it.
 */
export function loadCatalog(load = importBuiltinCatalog) {
  cached ??= load().then(mod => {
    const byProvider = new Map()
    for (const provider of new Set([...Object.values(CATALOG_PROVIDER), 'google'])) {
      let models = []
      try { models = mod?.getAllBuiltinModels?.(provider) ?? mod?.getBuiltinModels(provider) ?? [] } catch {}
      byProvider.set(provider, new Map(models.filter(m => typeof m?.id === 'string').map(m => [m.id, m])))
    }
    return byProvider
  }, () => new Map())
  return cached
}
export function resetCatalogCache() { cached = undefined }

/** The id itself, then shorter ids of the same family (`claude-fable-5-2` → `claude-fable-5`). */
function familyLookup(models, id) {
  if (models.has(id)) return models.get(id)
  const parts = id.split('-')
  for (let n = parts.length - 1; n >= 3; n--) {
    const candidate = models.get(parts.slice(0, n).join('-'))
    if (candidate) return candidate
  }
  return undefined
}
/**
 * Closest catalog entry: exact id, the id without a release-date suffix
 * (`gpt-5.4-2026-03-05` → `gpt-5.4`), the same family at an earlier version,
 * and for an unknown Claude family the Opus model of that generation
 * (`claude-mythos-5-2` → `claude-opus-5`).
 */
export function findCatalogModel(models, id) {
  if (!models) return undefined
  const undated = id.replace(/-(\d{4}-\d{2}-\d{2}|\d{8})$/, '')
  const found = familyLookup(models, id) ?? (undated !== id ? familyLookup(models, undated) : undefined)
  if (found) return found
  const claude = /^claude-[a-z]+-(\d.*)$/.exec(undated)
  return claude ? familyLookup(models, `claude-opus-${claude[1]}`) : undefined
}

// User-requested local configuration override, NOT a claim about upstream capacity.
export const CHAT_CONTEXT_WINDOW = 600000
// Windows earlier versions wrote as the chat override; a refresh replaces them with the current one.
export const LEGACY_CHAT_CONTEXT_WINDOWS = new Set([60000000])
const isOverride = (window) => window === CHAT_CONTEXT_WINDOW || LEGACY_CHAT_CONTEXT_WINDOWS.has(window)
const NON_CHAT_IDS = new Set(['gpt-image-1', 'gpt-image-1-mini', 'gpt-image-1.5', 'gpt-image-2', 'dall-e-2', 'dall-e-3', 'gpt-6-luna', 'review', 'code-review'])
const NON_CHAT_ID_SEGMENT = /(^|[-_.])(image|review)([-_.]|$)/
export function isChatModel(entry, catalogModel) {
  for (const model of [entry, catalogModel]) {
    if (!model) continue
    if (model.type && model.type !== 'chat') return false
    if (model.input?.includes('image-generation')) return false
    if (Array.isArray(model.output) && model.output.some(value => value !== 'text')) return false
    if (['review', 'image-generation', 'embedding', 'classifier'].includes(model.purpose)) return false
  }
  // Image-generation and review models named by an `image` / `review` segment (gemini-2.5-flash-image, codex-auto-review) carry no catalog marker.
  return !NON_CHAT_IDS.has(entry.id) && !NON_CHAT_ID_SEGMENT.test(entry.id)
}
/**
 * Replace an older version's window override without catalog or platform facts: a chat model gets the current
 * override, a model known to be non-chat loses it. Any other window is kept. Returns the input when nothing changes.
 */
export function replaceLegacyWindows(models) {
  if (!models.some(model => LEGACY_CHAT_CONTEXT_WINDOWS.has(model?.contextWindow))) return models
  return models.map(model => {
    if (!LEGACY_CHAT_CONTEXT_WINDOWS.has(model?.contextWindow)) return model
    if (isChatModel(model)) return { ...model, contextWindow: CHAT_CONTEXT_WINDOW }
    const { contextWindow, ...rest } = model
    return rest
  })
}
/** Translate pi-ai's actual per-model thinkingLevelMap, never a universal max. */
export function reasoningEffortsOf(model) {
  if (!model.reasoning) return false
  const map = model.thinkingLevelMap
  // No map on a reasoning model means pi-ai's default ladder.
  if (!map || typeof map !== 'object') return { low: 'low', medium: 'medium', high: 'high' }
  const efforts = {}
  for (const level of LEVELS) if (typeof map[level] === 'string' && map[level]) efforts[level] = map[level]
  return Object.keys(efforts).length ? efforts : false
}

/**
 * Enrich one discovered `{ id, name }` with catalog facts for a route speaking `api`.
 * Compat switches are copied only when the catalog entry speaks the same protocol.
 */
export function enrichModel(entry, catalogModel, api, platform) {
  const out = { ...entry }
  if (catalogModel) {
    if (Number.isInteger(catalogModel.contextWindow) && catalogModel.contextWindow > 0) out.contextWindow = catalogModel.contextWindow
    if (Number.isInteger(catalogModel.maxTokens) && catalogModel.maxTokens > 0) out.maxTokens = catalogModel.maxTokens
    const input = Array.isArray(catalogModel.input) ? catalogModel.input.filter(m => MODALITIES.includes(m)) : []
    if (input.length) out.input = input
    // A value already on the entry (declared or edited by the user) is kept; the catalog only fills a missing one.
    if (!('reasoningEfforts' in entry)) out.reasoningEfforts = reasoningEffortsOf(catalogModel)
    if (catalogModel.api === api && catalogModel.compat && typeof catalogModel.compat === 'object') {
      const compat = {}
      for (const field of OFFERED_COMPAT[api] ?? []) {
        const value = catalogModel.compat[field]
        if (['boolean', 'string'].includes(typeof value)) compat[field] = value
      }
      if (Object.keys(compat).length) out.compat = compat
    }
  } else if (api === 'anthropic-messages' && /^claude-/.test(entry.id)) {
    // Unknown Claude model: at least never send `temperature`, which newer models reject.
    out.compat = { supportsTemperature: false }
  }
  return out
}

// OpenAI (Codex) groups are served by ChatGPT/Codex subscriptions, whose
// context windows differ from the OpenAI API figures in the pi-ai catalog.
// The official Codex client manifest is the source for those windows; its
// `context_window` is the window the Codex client itself uses by default.
export const CODEX_MANIFEST_URL = 'https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json'
const CODEX_MANIFEST_MAX_BYTES = 4 * 1024 * 1024
const CODEX_MANIFEST_TIMEOUT_MS = 10000
const CODEX_MANIFEST_TTL_MS = 60 * 60 * 1000

/** Codex manifest `{ models: [{ slug, context_window }] }` → slug → positive integer window. */
export function parseCodexManifest(body) {
  const windows = new Map()
  for (const entry of Array.isArray(body?.models) ? body.models : []) {
    const slug = typeof entry?.slug === 'string' ? entry.slug.trim() : ''
    if (slug && Number.isInteger(entry.context_window) && entry.context_window > 0 && !windows.has(slug)) windows.set(slug, entry.context_window)
  }
  return windows
}

/** Fetch the official Codex manifest; resolves undefined on any failure so route creation never depends on it. */
export async function fetchCodexWindows(fetcher, signal) {
  try {
    const signals = [AbortSignal.timeout(CODEX_MANIFEST_TIMEOUT_MS), ...(signal ? [signal] : [])]
    const response = await fetcher(CODEX_MANIFEST_URL, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.any(signals) })
    if (!response.ok) return undefined
    const raw = await response.text()
    if (raw.length > CODEX_MANIFEST_MAX_BYTES) return undefined
    const windows = parseCodexManifest(JSON.parse(raw))
    return windows.size ? windows : undefined
  } catch { return undefined }
}

let codexCached
/** The Codex manifest windows, cached for an hour after a successful fetch; failures are retried next time. */
export async function loadCodexWindows(fetch) {
  if (codexCached && Date.now() - codexCached.at < CODEX_MANIFEST_TTL_MS) return codexCached.windows
  const windows = await fetch()
  if (windows) codexCached = { at: Date.now(), windows }
  return windows
}
export function resetCodexWindowsCache() { codexCached = undefined }

/**
 * Enrich a discovered model list for one ai2e platform; falls back to the bare list.
 * `codexWindows` (slug → window) overrides the catalog window for OpenAI (Codex) groups and limits them to manifest models.
 */
export async function enrichModels(models, platform, api, load, codexWindows) {
  const catalog = await loadCatalog(load)
  const windows = platform === 'openai' ? codexWindows : undefined
  // ai2e OpenAI groups are Codex on ChatGPT accounts, which reject models outside the official Codex manifest
  // ("not supported when using Codex with a ChatGPT account"). Offer only manifest models; without the manifest,
  // or when nothing would remain, keep the list as it is.
  const offered = windows?.size ? models.filter(model => windows.has(model.id)) : models
  return (offered.length ? offered : models).map(model => {
    // Mixed-vendor groups (Antigravity: Gemini and Claude; composite) take each model's facts from its own family.
    // Compat is copied only when the catalog entry speaks the route's protocol, so no foreign wire compat leaks in.
    const provider = catalogProviderOf(platform, model.id)
    const catalogModel = findCatalogModel(provider ? catalog.get(provider) : undefined, model.id)
    if (!isChatModel(model, catalogModel)) {
      // Undo our own chat override on a model now known to be non-chat; any other window is the upstream's and stays.
      const out = { ...model }
      if (isOverride(out.contextWindow)) {
        if (Number.isInteger(catalogModel?.contextWindow) && catalogModel.contextWindow > 0) out.contextWindow = catalogModel.contextWindow
        else delete out.contextWindow
      }
      return out
    }
    const out = enrichModel(model, catalogModel, api, platform)
    // An existing window is never rewritten, except an older version's override; a model without one gets the local default.
    if (!Number.isInteger(model.contextWindow) || model.contextWindow <= 0 || LEGACY_CHAT_CONTEXT_WINDOWS.has(model.contextWindow)) out.contextWindow = CHAT_CONTEXT_WINDOW
    else out.contextWindow = model.contextWindow
    return out
  })
}
