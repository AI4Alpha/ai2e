// Installation settings are owner-only exact Connection Fetch routes, not AI tools.
// Config has no volatile fields: use a stable private data file, adopted only by the next Host activation.
import { readFileSync, lstatSync, constants, accessSync, mkdirSync, writeFileSync, renameSync, rmSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { expandPortablePath, toPortablePath } from './home-path.js';

export const SETTINGS_ROUTE = '/api/architecture-map/settings';
export const EDITABLE = ["python"];
export function settingsFile(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh');
  return join(home, 'architecture-map', 'installation-settings.json');
}
function invalid() { throw Object.assign(new Error('设置无效：路径可为绝对路径，或相对用户主目录（如 ~/Project/repo）；目标必须存在且可访问。'), { code: 'settings/invalid' }); }
const PATH_KEYS = ['python', 'repoRoot'];
/** Saved values are portable ("~/..." inside home); a value that cannot be a path is kept as it is so it is never silently dropped. */
function portableValues(values, home) {
  const out = {};
  for (const [key, value] of Object.entries(values)) out[key] = typeof value === 'string' && PATH_KEYS.includes(key) ? (toPortablePath(value, home) ?? value) : value;
  return out;
}
/** The absolute paths on this machine for the rest of the plugin to use. */
export function expandSettings(values, home = homedir()) {
  const out = {};
  for (const [key, value] of Object.entries(values)) out[key] = typeof value === 'string' && PATH_KEYS.includes(key) ? (expandPortablePath(value, home) ?? value) : value;
  return out;
}
export function validateSettings(input, home = homedir()) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !EDITABLE.includes(k))) invalid();
  const out = {};
  for (const key of Object.keys(input)) {
    const value = input[key];
    if ((key === 'python' || key === 'repoRoot') && (value === null || value === '')) { out[key] = null; continue; }
    if (typeof value !== 'string' || value.length > 4096 || /[\x00-\x1f\x7f]/.test(value) || value !== value.trim() || value.split(/[\\/]/).includes('..')) invalid();
    // Typed as "~/x", "x" (under home) or absolute; checked on this machine's absolute path, saved in the portable form.
    const absolute = expandPortablePath(value, home);
    const portable = toPortablePath(value, home);
    if (absolute === null || portable === null || !isAbsolute(absolute)) invalid();
    try {
      const s = lstatSync(absolute);
      // Symlink targets may be legitimate interpreters; access resolves them, but destinations must have the right type.
      const target = s.isSymbolicLink() ? statTarget(absolute) : s;
      if (key === 'repoRoot' ? !target.isDirectory() : !target.isFile()) invalid();
      accessSync(absolute, key === 'python' ? constants.X_OK : constants.R_OK);
    } catch { invalid(); }
    out[key] = portable;
  }
  return out;
}
import { statSync as statTarget } from 'node:fs';
/** Saved file -> portable values; an old absolute path under home is read as "~/..." and written that way from then on. */
export function readSettings(file = settingsFile(), home = homedir()) {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 16384) invalid();
    const input = JSON.parse(readFileSync(file, 'utf8'));
    // Do not require old paths to still exist at startup: allow the settings page to repair them.
    if (!input || Array.isArray(input) || typeof input !== 'object' || Object.keys(input).some(k => !EDITABLE.includes(k))) invalid();
    for (const [key, value] of Object.entries(input)) {
      if (value === null && (key === 'python' || key === 'repoRoot')) continue;
      if (typeof value !== 'string' || !PATH_KEYS.includes(key) || value.split(/[\\/]/).includes('..') || toPortablePath(value, home) === null) invalid();
    }
    return portableValues(input, home);
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw Object.assign(new Error('无法读取安装设置，请检查插件数据目录中的设置文件。'), { code: 'settings/unavailable' });
  }
}
export function createInstallationSettings(current, { file = settingsFile(), home = homedir() } = {}) {
  // Both sides are kept in the portable form: the page shows and edits "~/...", and a legacy absolute value equals its "~/..." form.
  const active = portableValues(current, home);
  let saved = portableValues({ ...current, ...readSettings(file, home) }, home);
  const snapshot = () => ({ current: active, saved, readOnly: ["root"], applied: JSON.stringify(active) === JSON.stringify(saved), reloadRequired: JSON.stringify(active) !== JSON.stringify(saved) });
  return {
    snapshot,
    save(input) {
      const values = validateSettings(input, home);
      const next = { ...saved, ...values };
      const data = Object.fromEntries(EDITABLE.filter(k => k in next).map(k => [k, next[k]]));
      const dir = join(file, '..');
      const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp';
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) invalid();
        chmodSync(dir, 0o700);
        try { if (lstatSync(file).isSymbolicLink()) invalid(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
        writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        renameSync(tmp, file);
      } catch {
        rmSync(tmp, { force: true });
        throw Object.assign(new Error('无法保存安装设置。'), { code: 'settings/unavailable' });
      }
      saved = next;
      return { ...snapshot(), applied: false, reloadRequired: true, message: '已保存，尚未应用。请在 DSH 插件详情重新加载组件或重启 DSH；刷新业务页不会应用。原数据不会移动或删除。' };
    },
  };
}
/** model (lib/model-settings.js createModelSettings) adds the ops model-read and model-save to the same owner-authenticated route. */
export async function handleSettingsRequest(settings, request, model) {
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  if ((request.headers.get('content-type') || '').split(';')[0].trim() !== 'application/json') return reply(415, { ok: false, error: { message: '需要 JSON 请求。' } });
  try {
    const text = await request.text();
    if (text.length > 16384) return reply(413, { ok: false, error: { message: '请求过大。' } });
    let body;
    try { body = JSON.parse(text); } catch { invalid(); }
    if (!body || Array.isArray(body) || typeof body !== 'object') invalid();
    if (body.op === 'read' && Object.keys(body).length === 1) return reply(200, { ok: true, ...settings.snapshot() });
    if (body.op === 'save' && Object.keys(body).length === 2 && Object.hasOwn(body, 'values')) return reply(200, { ok: true, ...settings.save(body.values) });
    if (model && body.op === 'model-read' && Object.keys(body).length === 1) return reply(200, { ok: true, ...(await model.snapshot()) });
    if (model && body.op === 'model-save' && Object.keys(body).length === 2 && Object.hasOwn(body, 'slots')) return reply(200, { ok: true, ...(await model.save(body.slots)) });
    invalid();
  } catch (e) { return reply(e.code === 'settings/unavailable' ? 503 : 400, { ok: false, error: { code: e.code || 'settings/invalid', message: e.code ? e.message : '设置无效。' } }); }
}
