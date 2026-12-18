// The plugin's own conversations require an explicit model choice: a custom route or the Workbench default.
// Without a usable route, 「让 AI 生成…」 and 「重新生成」 are unavailable and say what is missing.
// Slots: diagram = the conversation opened to draw a diagram (lib/session-host.js create). The architecture_diagram_*
// tools run inside the user's own conversation and use that conversation's model, so they have no setting.
// Stored apart from installation-settings.json (which is adopted only on the next Host activation): this file is read on
// every use, so a saved choice applies at once. It holds a route or a follow marker, never a credential.
import { lstatSync, readFileSync, mkdirSync, writeFileSync, renameSync, rmSync, chmodSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createSlotStore, readModelCatalog, checkRoute, isGlobalModelChoice, normalizeRoute, routeKey } from './model-route.js';
import { settingsFile } from './installation-settings.js';

export const MODEL_SLOTS = ['diagram'];
export const SLOT_LABELS = { diagram: '生成架构图的对话' };
export const MODEL_FORMAT = 'architecture-map-models@1';
const MAX_BYTES = 16384;

export function modelSettingsFile(env = process.env) {
  return join(dirname(settingsFile(env)), 'model-settings.json');
}

function coded(code, message) {
  return Object.assign(new Error(message), { code });
}

/** User-facing reason a route cannot be used, pointing to the plugin settings. */
export function blockedMessage(code, route) {
  const where = '请在 DSH 插件 → 架构图 → 配置中选择';
  switch (code) {
    case 'no-route': return '尚未选择生成架构图的模型：' + where + '提供商、模型和思考等级。';
    case 'no-catalog': return '宿主没有可用的模型目录，无法确认所选模型；请检查模型提供商配置，再到插件配置核对生成架构图的模型。';
    case 'model-unavailable': return '所选模型「' + routeKey(route) + '」已不可用：' + where + '其他模型。';
    case 'effort-unsupported': return '所选模型「' + routeKey(route) + '」不再提供思考等级「' + (route && route.reasoningEffort) + '」：' + where + '其他等级。';
    default: return '生成架构图的模型不可用：' + where + '提供商、模型和思考等级。';
  }
}

function globalBlockedMessage() {
  return 'Workbench 全局默认模型未设置或不可用。请在「插件 → Workbench」设置中选择可用的默认模型，或在架构图配置中关闭跟随并单独选择模型。';
}

/** Private file io for createSlotStore: read ignores anything that is not a small regular file; write replaces atomically (file 600, dir 700). */
export function createFileIo(file) {
  return {
    read() {
      try {
        const stat = lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) return null;
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
    write(text) {
      const dir = dirname(file);
      const tmp = file + '.' + randomBytes(8).toString('hex') + '.tmp';
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const stat = lstatSync(dir);
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('unsafe directory');
        chmodSync(dir, 0o700);
        try {
          if (lstatSync(file).isSymbolicLink()) throw new Error('unsafe file');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
        renameSync(tmp, file);
      } catch {
        rmSync(tmp, { force: true });
        throw coded('settings/unavailable', '无法保存模型设置。');
      }
    },
  };
}

/** getLlm() reads the Host catalog service; getGlobalModel() synchronously reads the current Workbench default. */
export function createModelSettings({ file = modelSettingsFile(), store, getLlm, getGlobalModel } = {}) {
  const readGlobalModel = () => {
    try { return normalizeRoute(getGlobalModel?.()); } catch { return null; }
  };
  const slots = store || createSlotStore({
    format: MODEL_FORMAT,
    slots: MODEL_SLOTS,
    io: createFileIo(file),
    getGlobalModel: readGlobalModel,
    invalid: () => coded('settings/invalid', '设置无效：模型设置不正确。'),
  });
  const snapshot = (catalog, choices = slots.read()) => {
    const globalRoute = readGlobalModel();
    return {
      slots: choices,
      missing: slots.missing(),
      catalog,
      globalRoute,
      globalUnavailable: !checkRoute(catalog, globalRoute).ok,
    };
  };
  return {
    store: slots,
    /** The saved choices, read from the file now: { diagram: route | { followGlobal: true } | null }. */
    read: () => slots.read(),
    catalog: () => readModelCatalog(getLlm),
    /** The route a conversation of this slot may run on, or why not. Never falls back to another model. */
    async resolve(slot = 'diagram') {
      const follows = isGlobalModelChoice(slots.read()[slot]);
      const route = slots.pick(slot);
      const checked = route ? checkRoute(await readModelCatalog(getLlm), route) : { ok: false, code: 'no-route' };
      if (!checked.ok) {
        const message = follows ? globalBlockedMessage() : blockedMessage(checked.code, route);
        return { ok: false, code: checked.code, message, ...(route ? { route } : {}) };
      }
      return { ok: true, route: checked.route };
    },
    /** The settings page gets raw choices, current global route and catalog status. */
    async snapshot() {
      return snapshot(await readModelCatalog(getLlm));
    },
    /** An explicit opt-in may be saved before a global model is available. Custom routes still require catalog validation. */
    async save(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).length === 0) throw coded('settings/invalid', '设置无效：模型设置不正确。');
      let catalog = null;
      for (const slot of Object.keys(patch)) {
        if (!MODEL_SLOTS.includes(slot) || patch[slot] === null || isGlobalModelChoice(patch[slot])) continue;
        catalog = catalog || await readModelCatalog(getLlm);
        const checked = checkRoute(catalog, patch[slot]);
        if (!checked.ok) {
          throw coded(checked.code === 'no-route' ? 'settings/invalid' : 'model/' + checked.code, checked.code === 'no-route' ? '设置无效：模型设置不正确。' : blockedMessage(checked.code, patch[slot]));
        }
      }
      const saved = slots.write(patch);
      return snapshot(catalog || await readModelCatalog(getLlm), saved);
    },
  };
}
