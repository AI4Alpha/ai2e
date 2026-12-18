// ModelRouteField: provider / model / level (reasoning effort) pickers for one model slot, shared by Workbench plugins.
// ES module without imports: inline with /*@@MODULE ../ui-kit/src/model-picker.js as ModelPickerKit@@*/ and call
// ModelPickerKit.createModelRouteField(React, WbSelect) once. WbSelect comes from ui-kit/src/wb-select.js; the catalog from model-route.js
// readModelCatalog(). Needs wb-css.js (class wb-model-pick).
//
// props: catalog { ok, providers: [{ id, name, models: [{ id, name, reasoning }] }] }, value { provider, model, reasoningEffort? } | null (the saved route),
//   onChange(route) (called once provider and model are both chosen, and again when the level changes), disabled, busy, size ('lg' for the 32px header tier),
//   labels { provider, model, level, levelDefault, levelNone, gone, slot } (all already translated), className.
// Picking a provider clears the model locally (nothing is saved yet). Picking a model preselects the model's own default level (or leaves
// "levelDefault" when it declares none) and saves. A saved route that is no longer in the catalog stays listed, marked with labels.gone.
export function createModelRouteField(React, WbSelect) {
  const h = React.createElement;
  const { useState, useEffect } = React;

  const label = (item) => (item.name && item.name !== item.id ? item.name : item.id);

  function ModelRouteField({ catalog, value, onChange, disabled, busy, size, labels, className, followGlobal, onDraftChange }) {
    const follows = Boolean(followGlobal && value?.followGlobal === true);
    const saved = (follows ? followGlobal.route : value) || null;
    const [draft, setDraft] = useState(null);
    useEffect(() => { setDraft(null); }, [saved && saved.provider, saved && saved.model, saved && saved.reasoningEffort, follows]);
    const shown = draft || saved || { provider: '', model: '' };
    const providers = (catalog && catalog.providers) || [];
    const lock = Boolean(follows || disabled || busy || !catalog || catalog.ok === false);
    const sizeClass = size === 'lg' ? ' wb-select-lg' : '';
    const providerOptions = providers.map((p) => ({ value: p.id, label: label(p) }));
    if (shown.provider && !providerOptions.some((o) => o.value === shown.provider)) providerOptions.push({ value: shown.provider, label: shown.provider + labels.gone });
    const provider = providers.find((p) => p.id === shown.provider);
    const modelOptions = provider ? provider.models.map((m) => ({ value: m.id, label: label(m) })) : [];
    if (shown.model && !modelOptions.some((o) => o.value === shown.model)) modelOptions.push({ value: shown.model, label: shown.model + labels.gone });
    const info = provider ? provider.models.find((m) => m.id === shown.model) : null;
    const efforts = info && info.reasoning ? info.reasoning.efforts : [];
    const effortOptions = efforts.map((e) => ({ value: e.id, label: e.name, description: e.description }));
    if (shown.reasoningEffort && !efforts.some((e) => e.id === shown.reasoningEffort)) effortOptions.push({ value: shown.reasoningEffort, label: shown.reasoningEffort + labels.gone });
    const modelChosen = Boolean(shown.provider && shown.model);
    const levelPlaceholder = !modelChosen ? labels.level : efforts.length === 0 ? labels.levelNone : labels.levelDefault;
    const slot = labels.slot ? labels.slot + ' · ' : '';
    const pickers = h('div', { className: 'wb-model-pick' + (className ? ' ' + className : ''), 'data-busy': busy ? 'true' : undefined },
      h(WbSelect, {
        'aria-label': slot + labels.provider, className: 'wb-model-pick-provider' + sizeClass, value: shown.provider, disabled: lock, options: providerOptions, placeholder: labels.provider,
        onChange: (next) => { const partial = { provider: next, model: '' }; setDraft(partial); onDraftChange?.(partial); },
      }),
      h(WbSelect, {
        'aria-label': slot + labels.model, className: 'wb-model-pick-model' + sizeClass, value: shown.model, disabled: lock || !shown.provider, options: modelOptions, placeholder: labels.model,
        onChange: (next) => {
          const found = provider && provider.models.find((m) => m.id === next);
          const effort = found && found.reasoning && found.reasoning.defaultEffort ? found.reasoning.defaultEffort : undefined;
          const route = { provider: shown.provider, model: next };
          if (effort) route.reasoningEffort = effort;
          setDraft(route);
          onChange(route);
        },
      }),
      h(WbSelect, {
        'aria-label': slot + labels.level, className: 'wb-model-pick-level' + sizeClass, value: shown.reasoningEffort || '', disabled: lock || !modelChosen || effortOptions.length === 0, options: effortOptions, placeholder: levelPlaceholder,
        onChange: (next) => {
          const route = { provider: shown.provider, model: shown.model, reasoningEffort: next };
          setDraft(route);
          onChange(route);
        },
      }));
    if (!followGlobal) return pickers;
    const english = labels.provider === 'Provider';
    const title = followGlobal.labels?.follow || (english ? 'Follow Workbench default model' : '跟随全局默认模型');
    const unavailable = followGlobal.labels?.unavailable || (english ? 'Set an available default under Plugins → Workbench, or choose a model here.' : '请在「插件 → Workbench」配置可用的默认模型，或在这里单独选择。');
    return h('div', { 'data-wb-model-source': follows ? 'global' : 'custom', style: { minWidth: 0, display: 'grid', gap: 6 } },
      h('div', { className: 'wb-switch-row' }, h('span', null, title),
        h('button', { className: 'wb-switch', type: 'button', role: 'switch', 'aria-checked': follows,
          'aria-label': slot + title, disabled: Boolean(disabled || busy),
          onClick: () => { setDraft(null); onChange(follows ? null : { followGlobal: true }); } })),
      pickers,
      follows && (!saved || followGlobal.unavailable) ? h('span', { role: 'status' }, unavailable) : null);
  }
  return { ModelRouteField };
}
