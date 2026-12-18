// 初审、扫描描述和处理对话分别选择自定义模型，或显式跟随 Workbench 全局默认模型。
// 每项选提供商、模型、思考等级（共用的 ModelRouteField）；选好模型即保存，并预选该模型自己的默认等级。
// ModelSettingsForm 是插件设置页（plugins.row.config / workbench.component.settings）里的表单：ui-kit 的 wb-settings 骨架，页签「策略 / 模型」，
// 所有控件即时保存（没有文本或数字输入，所以没有底部保存条）；说明收进 wb-tip，状态行与重试按钮始终渲染、不挤动布局。
// SetupGate 是页面正常标题与工具栏下方的非阻断模型配置提示。
const React = require('react');
const ui = require('./ui');

const h = React.createElement;
const { useState } = React;
const { ModelRouteField, WbTabs, WbTip } = require('./wb');
const { Button, useLoad, useAction, useRefreshOnFocus } = ui;

const SLOTS = ['reviewer', 'describer', 'session', 'gate'];
const { RISK_LEVELS } = require('./risk-view');

function Tip({ text, tone, side, className, visible }) {
  if (visible === false) return h('span', { className: 'wb-tip' + (className ? ' ' + className : ''), 'aria-hidden': true, 'data-visible': 'false' });
  return h('span', { className: 'rvw-tip-slot' + (className ? ' ' + className : ''), 'data-visible': visible === undefined ? undefined : String(visible) }, h(WbTip, { text, tone, side }));
}

// Fixed-height status line under a group: the text slot and the retry button are always rendered, so loading, errors and retry never move the layout.
function StatusLine({ t, className, tone, text, onRetry }) {
  const retry = Boolean(onRetry);
  return h('div', { className: 'rvw-models-status' + (className ? ' ' + className : ''), 'data-tone': tone },
    h('span', { className: 'rvw-models-status-text', role: 'status', 'aria-live': 'polite', title: text || undefined }, text || ''),
    h(Button, { kind: 'quiet', className: 'wb-btn-sm rvw-models-retry', 'data-visible': String(retry), disabled: !retry, tabIndex: retry ? 0 : -1, 'aria-hidden': retry ? undefined : true, onClick: onRetry || undefined }, t('retry')));
}

function Saved({ t, on }) {
  return h('span', { className: 'rvw-model-saved', 'aria-live': 'polite' }, on ? t('m.saved') : '');
}

// The policy rows of the settings form: threshold and model concurrency, each saved as soon as it is picked.
function RiskPolicyField({ api, t }) {
  const [state, setState] = useState({ view: null, busy: false, error: null, saved: false });
  const lifecycle = React.useRef({ alive: false, sequence: 0, writing: false });
  const reload = React.useCallback(async () => {
    const life = lifecycle.current;
    if (!life.alive || life.writing) return;
    const sequence = ++life.sequence;
    let result;
    try { result = await api.getRiskPolicy({}); } catch { result = { ok: false, error: { code: 'UNAVAILABLE' } }; }
    if (!life.alive || sequence !== life.sequence) return;
    setState(previous => ({ ...previous, view: result.ok ? result.value : previous.view, error: result.ok ? null : result.error, saved: false }));
  }, [api]);
  React.useEffect(() => {
    const life = lifecycle.current; life.alive = true; reload();
    return () => { life.alive = false; life.sequence++; };
  }, [reload]);
  useRefreshOnFocus(reload);
  const save = async patch => {
    const life = lifecycle.current;
    if (!life.alive || life.writing || !state.view || state.view.blocked || state.view.writable !== true) return;
    life.writing = true; const sequence = ++life.sequence;
    setState(previous => ({ ...previous, busy: true, saved: false, error: null }));
    let result;
    try { result = await api.setRiskPolicy({ ...patch, expectedRevision: state.view.revision }); } catch { result = { ok: false, error: { code: 'UNAVAILABLE' } }; }
    life.writing = false;
    if (!life.alive || sequence !== life.sequence) return;
    setState(previous => ({ ...previous, busy: false, view: result.ok ? result.value : previous.view, error: result.ok ? null : result.error, saved: result.ok ? Object.keys(patch)[0] : false }));
  };
  const view = state.view;
  const locked = !view || view.blocked || view.writable !== true || state.busy;
  const status = state.error ? { tone: 'error', text: ui.errorText(t, state.error), onRetry: reload }
    : view?.blocked ? { tone: 'error', text: t('policy.blocked') }
      : view?.writable === false ? { text: t('policy.ownerOnly') }
        : view && view.gateConfigured === false ? { tone: 'warn', text: t('policy.noGate') } : {};
  return h(React.Fragment, null,
    h('section', { className: 'wb-setting-group rvw-risk-settings', 'aria-label': t('policy.threshold') },
      h('div', { className: 'wb-setting-row', 'data-field': 'threshold' },
        h('div', { className: 'wb-setting-label' }, t('policy.threshold'), h(Tip, { text: t('policy.explain') + '\n\n**' + t('policy.levels') + '**\n' + RISK_LEVELS.map(level => '- ' + t('risk.' + level) + '：' + t('policy.' + level)).join('\n') })),
        h('div', { className: 'wb-setting-control' },
          h(ui.Select, { value: view?.threshold || '', disabled: locked,
            'aria-label': t('policy.threshold'), options: [{ value: '', label: t('policy.unavailable'), disabled: true }].concat(RISK_LEVELS.map(value => ({ value, label: h('span', { className: 'rvw-risk rvw-risk-' + value }, t('risk.' + value)) }))), onValue: threshold => save({ threshold }) })),
        h('div', { className: 'wb-setting-side' }, h(Saved, { t, on: state.saved === 'threshold' }))),
      h('div', { className: 'wb-setting-row', 'data-field': 'modelConcurrency' },
        h('div', { className: 'wb-setting-label' }, t('policy.concurrency')),
        h('div', { className: 'wb-setting-control' },
          h(ui.Select, { value: view?.modelConcurrency || '', disabled: locked,
            'aria-label': t('policy.concurrency'), options: [{ value: '', label: t('policy.unavailable'), disabled: true }].concat(Array.from({ length: 16 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))),
            onValue: value => save({ modelConcurrency: Number(value) }) })),
        h('div', { className: 'wb-setting-side' }, h(Saved, { t, on: state.saved === 'modelConcurrency' }))),
      ),
    h(StatusLine, { t, className: 'rvw-risk-feedback', ...status }));
}

function ModelRow({ t, slot, catalog, saved, optional, missing, followGlobal, busy, onPick, marker }) {
  const labels = { slot: t('m.' + slot), provider: t('m.provider'), model: t('m.model'), level: t('m.level'), levelDefault: t('m.levelDefault'), levelNone: t('m.levelNone'), gone: t('m.gone') };
  return h('div', { className: 'wb-setting-row rvw-model-row', 'data-slot': slot, 'data-missing': missing ? 'true' : 'false' },
    h('div', { className: 'wb-setting-label' },
      h('span', { className: 'rvw-model-label' }, t('m.' + slot)),
      h(Tip, { text: t('m.' + slot + '.hint') })),
    h('div', { className: 'wb-setting-control' },
      h(ModelRouteField, { catalog, value: saved, busy, labels, followGlobal, onChange: (route) => onPick(slot, route) })),
    h('div', { className: 'wb-setting-side' },
      marker ? h(Saved, { t, on: true }) : missing && !saved ? h('span', { className: 'rvw-model-unset' }, t('m.unset')) : h(Saved, { t, on: false })));
}

const TABS = ['policy', 'models'];

function ModelSettingsForm({ api, tBound, STYLES }) {
  const t = React.useCallback((key, params) => ui.fill(tBound(key), params), [tBound]);
  const loaded = useLoad(() => api.getModels({}), [api]);
  useRefreshOnFocus(loaded.reload);
  const action = useAction();
  const [marker, setMarker] = useState(null);
  const [tab, setTab] = useState(TABS[0]);
  const alive = React.useRef(false);
  React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const view = loaded.value || { settings: {}, providers: [], optional: ['gate'], missing: [], catalogAvailable: false };
  const followGlobal = view && Object.hasOwn(view, 'globalRoute') ? {
    route: view.globalRoute,
    unavailable: view.globalAvailable === false,
    labels: { follow: t('m.followGlobal'), unavailable: t('m.globalUnavailable') },
  } : undefined;
  const save = async (slot, route) => {
    setMarker(null);
    const outcome = await action.run(() => api.setModels({ settings: { [slot]: route } }));
    if (alive.current && outcome.ok) {
      setMarker(slot);
      loaded.reload();
    }
  };
  const status = loaded.error ? { tone: 'error', text: ui.errorText(t, loaded.error), onRetry: loaded.reload }
    : action.error ? { tone: 'error', text: ui.errorText(t, action.error) }
      : loaded.value && view.catalogAvailable === false ? { tone: 'warn', text: t('m.noCatalog') }
        : view.catalogAvailable && view.providers.length === 0 ? { tone: 'warn', text: t('m.noProviders') }
          : loaded.value && (view.missing || []).length ? { tone: 'error', text: t('m.incomplete', { list: view.missing.map(slot => t('m.' + slot)).join('、') }) } : {};
  const missing = loaded.value ? (view.missing || []).length : 0;
  return h('div', { className: 'rvw-models' },
    STYLES ? h('style', null, STYLES) : null,
    h('div', { className: 'wb-settings' },
      h('div', { className: 'wb-settings-head' },
        h(WbTabs, { items: TABS.map((id) => ({ id, label: t('settings.tab.' + id), badge: id === 'models' && missing ? String(missing) : undefined })), value: tab, onChange: setTab, label: t('settings.summary'), idPrefix: 'rvw-settings' })),
      h('div', { className: 'wb-settings-body', id: 'rvw-settings-panel', role: 'tabpanel', 'aria-labelledby': 'rvw-settings-tab-' + tab },
        h('div', { className: 'rvw-models-panel', 'data-panel': 'policy', hidden: tab !== 'policy' },
          h(RiskPolicyField, { api, t })),
        h('div', { className: 'rvw-models-panel', 'data-panel': 'models', hidden: tab !== 'models' },
          h('section', { className: 'wb-setting-group', 'aria-label': t('settings.tab.models') },
            SLOTS.map((slot) => h(ModelRow, {
              key: slot, t, slot, catalog: { ok: view.catalogAvailable !== false, providers: view.providers }, saved: view.settings[slot],
              missing: (view.missing || []).includes(slot), followGlobal,
              busy: action.busy || !loaded.value, onPick: save, marker: marker === slot,
            }))),
          h(StatusLine, { t, className: 'rvw-model-feedback', ...status })))));
}

/** 缺少模型不替代页面：紧凑展示缺少项，沿用宿主设置导航及失败时的手动路径。 */
function SetupGate({ t, missing, globalUnavailable, onOpen }) {
  const [failed, setFailed] = useState(false);
  return h('div', { className: 'rvw-setup', role: 'region', 'aria-label': t('m.gateTitle') },
    h('span', { className: 'rvw-setup-title' }, t('m.gateTitle')),
    h('ul', { className: 'rvw-setup-list' }, missing.map((slot) => h('li', { key: slot }, t('m.' + slot)))),
    globalUnavailable ? h('p', { className: 'rvw-setup-explanation', role: 'status' }, t('m.globalUnavailable')) : null,
    h(Button, { kind: 'quiet', onClick: () => setFailed(onOpen() === false) }, t('m.gateOpen')),
    failed ? h('p', { className: 'rvw-muted', role: 'status' }, t('m.gateManual')) : null);
}

module.exports = { ModelSettingsForm, RiskPolicyField, SetupGate, SLOTS, RISK_LEVELS };
