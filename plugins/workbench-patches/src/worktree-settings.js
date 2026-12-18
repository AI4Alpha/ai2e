const WorktreeSelect = createWbSelect(React);
const WorktreeTabs = createWbTabs(React);
// The shared wb-settings frame (plugins/ui-kit) draws the page; only tweaks under this plugin's own root live here.
const patchSettingsCss = `
[data-workbench-patches-settings] {max-width:680px;min-width:0;container-type:inline-size}
[data-workbench-patches-settings] .wb-patch-follow {display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-height:28px}
[data-workbench-patches-settings] .wb-patch-notice {min-height:54px}
[data-workbench-patches-settings] .wb-patch-notice[data-tone=info] {color:var(--dsw-alias-label-secondary)}
[data-workbench-patches-settings] .wb-patch-title {display:inline-flex;align-items:center;gap:6px;min-width:0}
.wb-patch-maintenance {display:grid;gap:4px;padding:10px 16px;min-width:0}
.wb-patch-maintenance ul {list-style:none;margin:0;padding-inline-start:12px}
.wb-patch-maintenance li {margin-block:4px}
.wb-patch-maintenance p {margin:0;min-height:20px}
.wb-patch-maintenance pre {margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;font-size:12px}
.wb-patch-badge {font-size:12px;font-weight:400;opacity:.75}
.wb-patch-pick-row{display:block;padding:14px 0 8px}
.wb-patch-pick{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1.4fr) minmax(0,.8fr);gap:8px}
.wb-patch-pick .wb-select-root{width:100%}
.wb-patch-follow-row{font-size:12px;font-weight:400;color:var(--dsw-alias-label-secondary)}
`;
function SettingsPatchIcon({ size = 16 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M8 17V7m0 7a8 8 0 0 1 8-8' }),
    ...[[8,5],[8,19],[18,6]].map(([cx,cy]) => h('circle', { key: cx + ':' + cy, cx, cy, r: 2 })));
}
const namingDefaults = { provider: '', model: '', level: '', followGlobal: false };
const worktreePath = '/api/workbench-patches/worktree-naming';
const namingSet = (item, items) => items.some(({ id }) => id === item);
const isChinese = () => /^zh/i.test(document.documentElement?.lang || '');
const namingCopy = {
  title: ['Worktree 命名模型', 'Worktree naming model'], provider: ['提供方', 'Provider'], model: ['模型', 'Model'], level: ['推理强度', 'Reasoning effort'],
  session: ['跟随当前对话', 'Follow current conversation'], follow: ['跟随全局默认模型', 'Follow Workbench default model'], globalNow: ['当前全局默认：', 'Current default: '],
  'global-unset': ['尚未设置全局默认模型，Worktree 将使用原生名称。请在「插件 → Workbench」设置，或取消勾选并在这里单独选择。', 'No Workbench default model is set, so Worktrees use native names. Set one in Plugins → Workbench, or clear this option and choose a model here.'], lowest: ['最低可用', 'Lowest available'], choose: ['请选择', 'Select'],
  tabNaming: ['命名模型', 'Naming model'], tabMaintenance: ['补丁维护', 'Patch maintenance'], settings: ['Workbench补丁', 'Workbench patches'], undo: ['撤销', 'Undo'],
  save: ['保存', 'Save'], reset: ['恢复默认', 'Restore defaults'], retry: ['重试', 'Retry'], saved: ['已保存', 'Saved'],
  loading: ['正在读取…', 'Loading…'], gone: ['（不可用）', ' (unavailable)'], empty: ['此提供方没有可用的文本模型。', 'This provider has no available text models.'],
  'auth-required': ['会话认证已失效。重新打开已登录的 DSH 页面后再试。', 'Your session expired. Reopen the authenticated DSH page.'],
  forbidden: ['仅主机所有者可修改此设置。请使用所有者会话。', 'Only the Host owner can change this setting. Use the owner session.'],
  'route-missing': ['命名设置尚未加载。请在「插件 → Workbench」启用或重新加载「Workbench 补丁」，然后刷新页面。', 'Naming settings are not loaded. Enable or reload Workbench Patches in Plugins → Workbench, then refresh.'],
  'component-unavailable': ['Workbench 补丁正在重新加载，请稍后重试。', 'Workbench Patches is reloading. Retry shortly.'],
  'llm-unavailable': ['模型服务未就绪；可以恢复默认设置。', 'Model service is unavailable. You can still restore defaults.'],
  'providers-failed': ['未能读取提供方。请重试。', 'Providers could not be loaded. Retry.'],
  'no-providers': ['请先在「设置 → 模型」启用至少一个提供方，然后重试。', 'Enable a provider in Settings → Models, then retry.'],
  'models-failed': ['未能读取此提供方的模型。可更换提供方或重试。', 'Models could not be loaded. Choose another provider or retry.'],
  'levels-failed': ['未能读取推理强度；仍可使用最低可用强度。', 'Reasoning efforts could not be loaded. The lowest effort is still available.'],
  'invalid-route': ['所选提供方或模型已不可用。请重新选择或恢复默认。', 'This provider or model is no longer available. Choose again or restore defaults.'],
  'invalid-level': ['所选强度已不可用。请重新选择。', 'This effort is no longer available. Choose again.'],
  'invalid-settings': ['请先完成提供方与模型选择。', 'Complete the provider and model selection.'],
  'storage-failed': ['设置未写入。请检查本机 Workbench 设置目录的写入权限。', 'Settings were not saved. Check permissions for the local Workbench settings directory.'],
  'request-failed': ['无法连接命名设置。请重试。', 'Naming settings could not be reached. Retry.'],
  'unsupported-host': ['此 DSH 版本暂不支持自动命名；Worktree 仍使用原生名称。', 'This DSH version uses native Worktree names.'],
  'forge-unavailable': ['请在「插件」启用 Forge；启用前不会应用命名设置。', 'Enable Forge in Plugins to apply these naming settings.'],
  'host-starting': ['宿主仍在加载。加载完成后重试。', 'The Host is starting. Retry after it finishes.'],
  unavailable: ['自动命名未能加载。请重新加载 Workbench 补丁。', 'Automatic naming did not load. Reload Workbench Patches.'],
  disabled: ['自动命名已关闭；Worktree 仍使用原生名称。', 'Automatic naming is disabled. Worktrees use native names.'],
};
const namingText = key => namingCopy[key]?.[isChinese() ? 0 : 1] ?? '';

async function requestWorktreeSettings(query, init) {
  const transport = globalThis.__DSH_TRANSPORT__;
  const send = transport?.fetch ? transport.fetch.bind(transport) : globalThis.fetch.bind(globalThis);
  try {
    const response = await send(worktreePath + (query ? '?' + new URLSearchParams(query) : ''), { credentials: 'same-origin', ...init });
    if (response.status === 401) throw new Error('auth-required');
    if (response.status === 403) throw new Error('forbidden');
    if (response.status === 404 || response.status === 405) throw new Error('route-missing');
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error === 'unavailable' ? 'component-unavailable' : data?.error);
    if (!data || (!data.settings && !Array.isArray(data.models) && !Array.isArray(data.levels))) throw new Error('route-missing');
    return data;
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new Error(Object.hasOwn(namingCopy, error?.message) ? error.message : 'request-failed');
  }
}

function useNamingLookup(key, query, valueKey, revision) {
  const [state, update] = React.useState(null);
  React.useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    requestWorktreeSettings(query, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) update({ key, revision, items: data[valueKey] });
    }).catch(error => { if (!controller.signal.aborted) update({ key, revision, items: [], error: error.message }); });
    return () => controller.abort();
  }, [key, revision]);
  return state?.key === key && state?.revision === revision ? state : null;
}

function WorktreeNamingSettings({ head, hidden, extra, panelId, labelledBy }) {
  const [data, setData] = React.useState(null), [draft, setDraft] = React.useState(namingDefaults);
  const [saving, setSaving] = React.useState(false), [status, setStatus] = React.useState('');
  const [refresh, setRefresh] = React.useState(0), [loading, setLoading] = React.useState(false);
  const saveRequest = React.useRef(null);
  const { provider, model, level } = draft;
  const providers = data?.providers ?? [];
  const validProvider = Boolean(provider && namingSet(provider, providers));
  const models = useNamingLookup(validProvider ? provider : '', { provider }, 'models', refresh);
  const validModel = Boolean(model && namingSet(model, models?.items ?? []));
  const levels = useNamingLookup(validModel ? JSON.stringify([provider, model]) : '', { provider, model }, 'levels', refresh);
  React.useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    requestWorktreeSettings(null, { signal: controller.signal }).then(value => {
      if (controller.signal.aborted) return;
      if (refresh === 0 || !data) setDraft({ ...namingDefaults, ...value.settings });
      setData(value);
      setStatus('');
    }).catch(error => { if (!controller.signal.aborted) setStatus(error.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [refresh]);
  React.useEffect(() => () => saveRequest.current?.abort(), []);
  const change = next => { setStatus(''); setDraft(next); };
  const follow = Boolean(draft.followGlobal);
  const dirty = data && (provider !== data.settings.provider || model !== data.settings.model || level !== data.settings.level || follow !== Boolean(data.settings.followGlobal));
  const valid = follow || !provider || validModel && (!level || namingSet(level, levels?.items ?? []));
  async function save(event) {
    event.preventDefault();
    if (saveRequest.current || !valid || !dirty || loading) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    setStatus(''); setSaving(true);
    try {
      const value = await requestWorktreeSettings(null, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft), signal: controller.signal });
      if (!controller.signal.aborted) { setData(prev => ({ ...prev, ...value })); setStatus('saved'); }
    } catch (error) { if (!controller.signal.aborted) setStatus(error.message); }
    finally { saveRequest.current = null; if (!controller.signal.aborted) setSaving(false); }
  }
  const catalogIssue = data && (data.catalog !== 'ready' ? data.catalog : !providers.length ? 'no-providers' : '');
  const stale = (models && model && !validModel) || (!follow && provider && !validProvider && !catalogIssue);
  const globalUnset = follow && data && !data.globalModel ? 'global-unset' : '';
  const notice = status || globalUnset || (follow ? '' : catalogIssue) || models?.error || (stale ? 'invalid-route' : '') || levels?.error ||
    (models?.items.length === 0 ? 'empty' : '') || (data?.runtime === 'ready' ? '' : data?.runtime);
  const canRetry = notice && !['saved', 'invalid-settings', 'invalid-route', 'invalid-level', 'storage-failed', 'unsupported-host', 'disabled', 'empty', 'forbidden', 'auth-required'].includes(notice);
  const controlsLocked = saving || !data;
  const fieldsLocked = controlsLocked || follow;
  const options = (value, items, placeholder, defaults) => {
    const list = items.map(({ id, name }) => ({ value: id, label: name || id }));
    if (defaults) list.unshift({ value: '', label: namingText(placeholder) });
    if (value && !namingSet(value, items)) list.push({ value, label: value + namingText('gone'), disabled: true });
    return list;
  };
  const globalOf = { provider: data?.globalModel?.provider, model: data?.globalModel?.model, level: data?.globalModel?.level };
  const pick = (label, value, items, placeholder, disabled, onChange, defaults = false) => {
    const shown = follow ? (globalOf[label] || '') : value;
    const list = follow ? (shown ? [{ value: shown, label: shown }] : []) : options(value, items, placeholder, defaults);
    return h(WorktreeSelect, { key: label, className: 'wb-patch-pick-' + label, 'aria-label': namingText(label), value: shown, options: list, placeholder: namingText(placeholder), disabled, onChange });
  };
  const noticeTone = !notice || notice === 'saved' || notice === 'empty' || (!status && notice === data?.runtime) ? 'info' : undefined;
  // One form owns the whole frame: the tab head and the save bar never move, the body is the only scroll area, and the
  // notice line, the retry slot and both groups are always rendered so loading, failure and retry shift nothing.
  return h('form', { className: 'wb-settings', 'data-worktree-naming-settings': true, 'aria-label': namingText('title'), noValidate: true, onSubmit: save },
    head,
    h('div', { className: 'wb-settings-body', id: panelId, role: 'tabpanel', 'aria-labelledby': labelledBy },
      h('section', { className: 'wb-setting-group', hidden },
        h('div', { className: 'wb-setting-title' }, h('span', null, namingText('title')),
          h('label', { className: 'wb-switch-row wb-patch-follow-row' }, h('span', null, namingText('follow')),
            h('button', { type: 'button', role: 'switch', className: 'wb-switch', 'aria-checked': follow, 'aria-label': namingText('follow'), 'data-worktree-follow-global': true, disabled: controlsLocked, onClick: () => change(follow ? namingDefaults : { followGlobal: true }) }))),
        h('div', { className: 'wb-setting-row wb-patch-pick-row' },
          h('div', { className: 'wb-patch-pick' },
            pick('provider', provider, providers, 'session', fieldsLocked || !providers.length, value => change({ provider: value, model: '', level: '', followGlobal: false }), true),
            pick('model', model, models?.items ?? [], validProvider && !models ? 'loading' : 'choose', fieldsLocked || !models?.items.length, value => change({ provider, model: value, level: '', followGlobal: false })),
            pick('level', level, levels?.items ?? [], validModel && !levels ? 'loading' : 'lowest', fieldsLocked || !(levels?.items.length || level), value => change({ provider, model, level: value, followGlobal: false }), true)),
          h('span', { role: 'status', className: 'wb-setting-err wb-patch-notice', 'data-tone': noticeTone }, namingText(notice)))),
      extra),
    h('div', { className: 'wb-settings-foot', 'data-dirty': String(Boolean(dirty)) },
      h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', 'data-keep': 'true', disabled: loading || saving, hidden: !canRetry, onClick: () => { setStatus(''); setRefresh(n => n + 1); } }, namingText('retry')),
      h('button', { type: 'button', className: 'wb-btn', disabled: controlsLocked || !dirty, onClick: () => change({ ...namingDefaults, ...data.settings }) }, namingText('undo')),
      h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: saving || loading || !valid || !dirty, 'aria-busy': saving }, namingText('save'))));
}

const PATCH_TABS = ['naming', 'maintenance'];
function PatchSettings() {
  const [status, setStatus] = React.useState(null), [failed, setFailed] = React.useState(false), [tab, setTab] = React.useState(PATCH_TABS[0]);
  React.useEffect(() => {
    const control = new AbortController();
    read(control.signal).then(value => { if (!control.signal.aborted) setStatus(value); })
      .catch(() => { if (!control.signal.aborted) setFailed(true); });
    return () => control.abort();
  }, []);
  const zh = isChinese();
  const head = h('div', { className: 'wb-settings-head' },
    h(WorktreeTabs, { items: PATCH_TABS.map(id => ({ id, label: namingText(id === 'naming' ? 'tabNaming' : 'tabMaintenance') })), value: tab, onChange: setTab, label: namingText('settings'), idPrefix: 'wb-patch-settings' }));
  const maintenance = h('section', { className: 'wb-setting-group', hidden: tab !== 'maintenance' },
    h('div', { className: 'wb-setting-title' }, h('span', { className: 'wb-patch-title' }, namingText('tabMaintenance'),
      zh && status?.supported && status.note ? h('span', { className: 'wb-tip', tabIndex: 0, 'data-tip': status.note, 'aria-label': status.note }, '?') : null)),
    h('div', { className: 'wb-patch-maintenance' },
      h('p', { role: 'status' }, failed ? (zh ? '暂时无法读取补丁状态。' : 'Patch status unavailable.') : status && !status.supported ? (zh ? '当前宿主不使用本地补丁维护。' : 'This Host does not use local patch maintenance.') : ''),
      status?.supported ? h(React.Fragment, null,
        h('ul', null, ...status.patches.map(row => h('li', { key: row.pkg },
          h('details', { className: 'wb-disclosure' }, h('summary', null, row.title, h('span', { className: 'wb-patch-badge' }, zh ? STATES[row.state] || row.state : row.state)),
            row.files ? h('ul', null, ...row.files.map(file => h('li', { key: file.file }, file.file + ' · ' + file.state))) : null)))),
        h('pre', null, status.command + ' --check\n' + status.command + '\n' + status.command + ' --revert')) : null));
  return h('section', { 'data-workbench-patches-settings': true },
    h('style', null, WB_CSS + WB_TABS_CSS + WB_SETTINGS_CSS + patchSettingsCss),
    h(WorktreeNamingSettings, { head, hidden: tab !== 'naming', extra: maintenance, panelId: 'wb-patch-settings-panel', labelledBy: 'wb-patch-settings-tab-' + tab }));
}
