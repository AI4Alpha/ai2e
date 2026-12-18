import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

export const WORKTREE_SETTINGS = '/api/workbench-patches/worktree-naming';
const EMPTY = Object.freeze({ provider: '', model: '', level: '', followGlobal: false });
const KEYS = Object.keys(EMPTY);
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,191}$/.test(value);
function normalize(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !KEYS.includes(key))) return;
  const { provider = '', model = '', level = '', followGlobal = false } = value;
  if (typeof followGlobal !== 'boolean') return;
  if (['provider', 'model', 'level'].some(key => value[key] !== undefined && value[key] !== '' && !validId(value[key]))) return;
  if (Boolean(provider) !== Boolean(model) || (level && !model)) return;
  // Following the Workbench default model owns the whole route: no explicit provider/model/level alongside it.
  if (followGlobal && (provider || model || level)) return;
  return { provider, model, level, followGlobal };
}

export function settingsFile(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh');
  return join(home, 'workbench-patches', 'worktree-naming.json');
}
export function readNamingSettings(file = settingsFile()) {
  try { return normalize(JSON.parse(readFileSync(file, 'utf8'))) ?? EMPTY; }
  catch { return EMPTY; }
}
function writeNamingSettings(file, settings) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify(settings) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, file);
  } finally {
    try { unlinkSync(temp); } catch {}
  }
}
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const options = items => (items ?? []).filter(item => validId(item.id)).map(({ id, name }) => ({ id, name }));

// Only owner Peers reach exact Fetch routes on both supported Hosts. No
// client-supplied principal, remote argument, profile write, or credential I/O.
export function worktreeSettingsRoute({ getLlm, available, runtime = () => 'ready', file = settingsFile(), getGlobalModel = () => null }) {
  // The Workbench default route (provider/model/level) or null; only ids, never credentials.
  const globalModel = () => {
    try {
      const route = getGlobalModel();
      return route && validId(route.provider) && validId(route.model) ? { provider: route.provider, model: route.model, level: validId(route.reasoningEffort) ? route.reasoningEffort : '' } : null;
    } catch { return null; }
  };
  const unavailable = () => json({ error: 'component-unavailable' }, 503);
  const fail = (error, status = 503) => json({ error }, status);
  const listTextModels = async (llm, provider) => (await llm.listModels(provider)).filter(item => item.inputModalities?.includes('text') !== false);
  const readLevels = async (llm, provider, model, signal) => {
    const info = await llm.resolveModelInfo(provider, model, AbortSignal.any([signal, AbortSignal.timeout(3500)]));
    return options(info.reasoning?.efforts);
  };
  return { path: WORKTREE_SETTINGS, methods: ['GET', 'POST'], requestBody: 'buffered', async fetch(request) {
    if (!available()) return unavailable();
    if (request.method === 'GET') {
      const query = new URL(request.url).searchParams;
      const provider = query.get('provider'), model = query.get('model');
      const llm = getLlm();
      let providers = [], catalog = 'ready';
      if (typeof llm?.listProviders !== 'function' || typeof llm?.listModels !== 'function') catalog = 'llm-unavailable';
      else try { providers = options(llm.listProviders()); } catch { catalog = 'providers-failed'; }
      if (!provider && model === null) return json({ settings: readNamingSettings(file), providers, catalog, runtime: runtime(), globalModel: globalModel() });
      if (catalog !== 'ready') return fail(catalog);
      if (!providers.some(item => item.id === provider) || (model !== null && !validId(model))) return fail('invalid-route', 400);
      if (model === null) {
        try { return json({ models: options(await listTextModels(llm, provider)) }); }
        catch { return fail('models-failed'); }
      }
      try { return json({ levels: await readLevels(llm, provider, model, request.signal) }); }
      catch { return fail('levels-failed'); }
    }
    if (request.method !== 'POST') return fail('method', 405);
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail('invalid-settings', 400);
    let settings;
    try { settings = normalize(JSON.parse(await request.text())); } catch {}
    if (!settings) return fail('invalid-settings', 400);
    // Reset remains available when an existing provider is gone or the catalog is offline.
    if (settings.provider && !settings.followGlobal) {
      const llm = getLlm();
      if (typeof llm?.listProviders !== 'function' || typeof llm?.listModels !== 'function') return fail('llm-unavailable');
      try {
        if (!llm.listProviders().some(item => item.id === settings.provider)) return fail('invalid-route', 400);
      } catch { return fail('providers-failed'); }
      try {
        const models = await listTextModels(llm, settings.provider);
        if (!models.some(item => item.id === settings.model)) return fail('invalid-route', 400);
      } catch { return fail('models-failed'); }
      if (settings.level) try {
        const levels = await readLevels(llm, settings.provider, settings.model, request.signal);
        if (!levels.some(item => item.id === settings.level)) return fail('invalid-level', 400);
      } catch { return fail('levels-failed'); }
    }
    if (request.signal.aborted || !available()) return unavailable();
    try { writeNamingSettings(file, settings); }
    catch { return fail('storage-failed', 500); }
    return json({ settings, runtime: runtime(), globalModel: globalModel() });
  } };
}
