// Model route helpers shared by Workbench plugins: provider / model / level (reasoning effort).
// ES module without imports, so it can be inlined into a client bundle (/*@@MODULE ../ui-kit/src/model-route.js as ModelRoute@@*/)
// and copied byte-for-byte to a plugin's lib/model-route.js for host code (ui-kit/test/model-route.test.mjs requires the copies to match).
// A route is { provider, model, reasoningEffort? }; reasoningEffort is one of the model's own effort ids (llm.listModels(...).reasoning.efforts).
// Nothing here has a default model, and nothing clamps or aliases an effort: a level the model does not offer is an error.

const PROVIDER = /^[^\s/]{1,100}$/;
const MODEL = /^\S{1,200}$/;
const EFFORT = /^[A-Za-z0-9._-]{1,40}$/;

/** { provider, model, reasoningEffort? } normalized; null when it is not a valid route. */
export function normalizeRoute(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const provider = typeof value.provider === 'string' ? value.provider.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  if (!PROVIDER.test(provider) || !MODEL.test(model)) return null;
  const effort = typeof value.reasoningEffort === 'string' ? value.reasoningEffort.trim() : '';
  if (effort && !EFFORT.test(effort)) return null;
  return effort ? { provider, model, reasoningEffort: effort } : { provider, model };
}

export function isGlobalModelChoice(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 1 && Object.hasOwn(value, 'followGlobal') && value.followGlobal === true);
}

/** 'provider/model' (a model id may contain further slashes). */
export function routeKey(route) {
  return route ? route.provider + '/' + route.model : null;
}

/** Split 'provider/model' back into { provider, model }; null when malformed. */
export function parseRouteKey(key) {
  if (typeof key !== 'string') return null;
  const at = key.indexOf('/');
  return at > 0 ? normalizeRoute({ provider: key.slice(0, at), model: key.slice(at + 1) }) : null;
}

/** The selection object agent.model.select() and llm.stream() take. */
export function selectionOf(route) {
  const normalized = normalizeRoute(route);
  if (!normalized) return null;
  return normalized.reasoningEffort ? { provider: normalized.provider, model: normalized.model, reasoningEffort: normalized.reasoningEffort } : { provider: normalized.provider, model: normalized.model };
}

function reasoningOf(info) {
  const efforts = Array.isArray(info?.reasoning?.efforts) ? info.reasoning.efforts : [];
  const list = efforts.filter((e) => e && typeof e.id === 'string' && EFFORT.test(e.id)).map((e) => ({ id: e.id, name: typeof e.name === 'string' && e.name ? e.name : e.id, ...(typeof e.description === 'string' && e.description ? { description: e.description } : {}) }));
  if (list.length === 0) return null;
  const defaultEffort = typeof info.reasoning.defaultEffort === 'string' && list.some((e) => e.id === info.reasoning.defaultEffort) ? info.reasoning.defaultEffort : undefined;
  return { efforts: list, ...(defaultEffort ? { defaultEffort } : {}) };
}

/**
 * Catalog of the providers and models the host llm service has configured, with each model's levels.
 * { ok: true, providers: [{ id, name, models: [{ id, name, reasoning: { efforts: [{ id, name, description? }], defaultEffort? } | null }] }] }
 * or { ok: false, providers: [] } when there is no llm service. A provider whose listing fails is left out.
 *
 * The host's listModels() returns only { provider, id, name, ... }: a model's levels are part of its RESOLVED metadata
 * (llm.resolveModelInfo(provider, model) -> LlmResolvedModelInfo.reasoning), so each model is resolved once, a few at a time.
 * A model that cannot be resolved stays listed without levels. A listing that already carries `reasoning` (older hosts, test doubles)
 * is used as it is when the host has no resolveModelInfo.
 */
const RESOLVE_AT_A_TIME = 8;
const RESOLVE_TIMEOUT_MS = 5000;

async function mapLimited(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

async function resolveReasoning(llm, provider, item) {
  if (typeof llm.resolveModelInfo !== 'function') return reasoningOf(item);
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(RESOLVE_TIMEOUT_MS) : undefined;
    return reasoningOf(await llm.resolveModelInfo(provider, item.id, signal));
  } catch {
    return reasoningOf(item);
  }
}

export async function readModelCatalog(getLlm) {
  let llm;
  try { llm = getLlm?.(); } catch { llm = undefined; }
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return { ok: false, providers: [] };
  let rows = [];
  try { rows = llm.listProviders() ?? []; } catch { return { ok: false, providers: [] }; }
  const providers = [];
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !PROVIDER.test(row.id)) continue;
    try {
      const listed = ((await llm.listModels(row.id)) ?? []).filter((item) => item && typeof item.id === 'string' && MODEL.test(item.id));
      const models = await mapLimited(listed, RESOLVE_AT_A_TIME, async (item) => ({ id: item.id, name: typeof item.name === 'string' && item.name ? item.name : item.id, reasoning: await resolveReasoning(llm, row.id, item) }));
      if (models.length > 0) providers.push({ id: row.id, name: typeof row.name === 'string' && row.name ? row.name : row.id, models });
    } catch {
      // this provider has no catalog: it does not appear
    }
  }
  return { ok: true, providers };
}

/** The catalog entry of a route's model, or null. */
export function findModel(catalog, route) {
  const provider = catalog?.providers?.find((p) => p.id === route?.provider);
  return provider?.models.find((m) => m.id === route?.model) ?? null;
}

/**
 * Whether the host can run this route right now.
 * { ok: true, route } | { ok: false, code: 'no-route' | 'no-catalog' | 'model-unavailable' | 'effort-unsupported', message }
 * A route without reasoningEffort is fine (the model's own default applies); one with it must name a level the model offers.
 */
export function checkRoute(catalog, value) {
  const route = normalizeRoute(value);
  if (!route) return { ok: false, code: 'no-route', message: 'no model is selected' };
  if (!catalog?.ok) return { ok: false, code: 'no-catalog', message: 'the host has no model catalog' };
  const model = findModel(catalog, route);
  if (!model) return { ok: false, code: 'model-unavailable', message: 'model is not available: ' + routeKey(route) };
  if (route.reasoningEffort && !model.reasoning?.efforts.some((e) => e.id === route.reasoningEffort)) {
    return { ok: false, code: 'effort-unsupported', message: 'level "' + route.reasoningEffort + '" is not offered by ' + routeKey(route) };
  }
  return { ok: true, route };
}

/** The level to preselect when a model is picked: its default level, else null (no levels, or no default declared). */
export function defaultEffortOf(catalog, route) {
  return findModel(catalog, route)?.reasoning?.defaultEffort ?? null;
}

/** Select the route on one agent only (agent.model.select; sessionController.selectModel would also change the global default). */
export function applyRoute(agent, value) {
  const selection = selectionOf(value);
  if (!selection) throw new Error('model-route: invalid route');
  agent.model.select(selection);
  return selection;
}

/**
 * Slot settings: named routes (for example reviewer / describer / session) persisted as one JSON document.
 * io is injected so this module stays import-free: { read(): string | null (throws or returns null when absent), write(text): void (atomic, mode 600) }; or memory: initial object (tests).
 * Every read goes to io, so several processes see each other's saves at once. Only provider, model and level are stored, never a credential.
 */
export function createSlotStore({ format, slots, optional = [], io, memory, getGlobalModel, invalid = (message) => new Error(message) }) {
  const optionalSet = new Set(optional);
  const empty = () => Object.fromEntries(slots.map((slot) => [slot, null]));
  const choice = (value) => isGlobalModelChoice(value) ? Object.freeze({ followGlobal: true }) : normalizeRoute(value);
  const resolve = (value) => {
    if (!isGlobalModelChoice(value)) return value ?? null;
    try { return normalizeRoute(getGlobalModel?.()); } catch { return null; }
  };
  let mem = memory ? { ...empty(), ...Object.fromEntries(slots.map((slot) => [slot, choice(memory[slot])])) } : null;
  const read = () => {
    if (mem) return { ...mem };
    let parsed;
    try {
      const text = io?.read();
      parsed = text ? JSON.parse(text) : null;
    } catch {
      return empty();
    }
    if (!parsed || parsed.format !== format) return empty();
    return Object.fromEntries(slots.map((slot) => [slot, choice(parsed[slot])]));
  };
  return {
    slots,
    read,
    pick: (slot) => resolve(read()[slot]),
    route: (slot) => routeKey(resolve(read()[slot])),
    missing() {
      const current = read();
      return slots.filter((slot) => !optionalSet.has(slot) && !resolve(current[slot]));
    },
    ready() {
      return this.missing().length === 0;
    },
    optional: [...optionalSet],
    /** Partial update: slots present in patch are replaced (null clears), the rest stay. Returns the new settings. */
    write(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw invalid('settings must be an object');
      const next = read();
      for (const slot of Object.keys(patch)) {
        if (!slots.includes(slot)) throw invalid('unknown setting: ' + slot);
        if (patch[slot] === null) next[slot] = null;
        else {
          const route = choice(patch[slot]);
          if (!route) throw invalid('invalid model setting: ' + slot);
          next[slot] = route;
        }
      }
      if (mem) { mem = next; return { ...next }; }
      if (!io?.write) throw invalid('there is no place to write settings');
      io.write(JSON.stringify({ format, ...next }, null, 2) + '\n');
      return next;
    },
  };
}
