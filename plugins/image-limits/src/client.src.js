window.__ModuleLoader__.load({
  id: '@dsh-local/image-limits',
  factory(require) {
    /*@@SETTINGS_ICONS@@*/
    const React = require('react');
    const h = React.createElement;
    /*@@WB_CSS@@*/
    /*@@MODULE ../ui-kit/src/wb-settings.js as WbSettings@@*/
    /*@@MODULE ../ui-kit/src/wb-tip.js as WbTipKit@@*/
    const { WbTip } = WbTipKit.createWbTip(React);
    /*@@MODULE ../ui-kit/src/wb-validate.js as WbValidate@@*/
    const NS = 'image-limits';
    const ROUTE = 'api/image-limits';
    const zh = {
      title: '图片长边上限',
      label: '长边上限（像素）',
      hint: '**建议不超过 2000 像素**\n- 对新图片及发送给模型的图片生效\n- 不改写会话中的旧图片',
      save: '保存', undo: '撤销', saving: '保存中…', reset: '恢复默认',
      saved: '已保存并生效：之后入库的图片和发给模型的图片，长边不超过 {n} 像素。',
      live: '当前生效：{n} 像素', notLive: '当前未生效（附件存储不可用），保存的值会在组件重新加载后应用。',
      unavailable: '读取设置失败，请确认组件已启用。', failed: '保存失败，请重试。', retry: '重试',
    };
    const en = {
      title: 'Image long-edge limit',
      label: 'Long-edge limit (px)',
      hint: '**Use 2000 px or less**\n- Applies to new images and model requests\n- Existing conversation images are unchanged',
      save: 'Save', undo: 'Undo', saving: 'Saving…', reset: 'Default',
      saved: 'Saved and applied: stored and requested images have their long edge at most {n} px.',
      live: 'In effect: {n} px', notLive: 'Not in effect (attachment store unavailable); the saved value applies after the component reloads.',
      unavailable: 'Cannot read the settings; make sure the component is enabled.', failed: 'Save failed. Try again.', retry: 'Retry',
    };
    const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? v[k] : ''));
    // The page is the shared wb-settings frame; only local tweaks live under the plugin's own root class.
    const CSS = '.iml-s{width:100%;max-width:680px;min-width:0;container-type:inline-size}.iml-heading{font-weight:600}.iml-s .wb-setting-control>.wb-input{max-width:120px}.iml-s .wb-settings-foot-msg{white-space:normal;line-height:18px;max-height:36px}.iml-status{min-height:36px;margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}.iml-status[data-tone=warn]{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}';

    async function call(options) {
      const r = await fetch(ROUTE, options);
      const body = await r.json().catch(() => ({ ok: false }));
      if (!r.ok || !body.ok) throw new Error(body.message || ('HTTP ' + r.status));
      return body;
    }

    function LimitSettings({ t }) {
      const [st, setSt] = React.useState(null);
      const [value, setValue] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [msg, setMsg] = React.useState('');
      const pending = React.useRef(null);
      const [attempt, setAttempt] = React.useState(0);
      const [tone, setTone] = React.useState('');
      const say = (text, kind) => { setMsg(text); setTone(kind || ''); };
      React.useEffect(() => {
        const request = new AbortController(); pending.current = request;
        let gone = false;
        call({ method: 'GET', signal: request.signal }).then((s) => { if (!gone) { setSt(s); setValue(String(s.maxDimension)); } }).catch(() => { if (!gone) say(t('unavailable'), 'error'); });
        return () => { gone = true; pending.current?.abort(); };
      }, [t, attempt]);
      async function save(n) {
        if (busy || !st || !/^\d+$/.test(String(n)) || Number(n) < st.min || Number(n) > st.max || Number(n) === st.maxDimension) return;
        pending.current?.abort(); const request = new AbortController(); pending.current = request;
        setBusy(true); say('');
        try {
          const s = await call({ method: 'POST', signal: request.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ maxDimension: Number(n) }) });
          if (request.signal.aborted) return;
          setSt(s); setValue(String(s.maxDimension)); say(s.live ? fill(t('saved'), { n: s.maxDimension }) : t('notLive'));
        } catch (_) { if (!request.signal.aborted) say(t('failed'), 'error'); }
        finally { if (!request.signal.aborted) setBusy(false); }
      }
      // Whole pixels within the range the Host reports (lib/limits.js MIN_MAX–MAX_MAX); checked on every input, shown under the field.
      const text = value.trim();
      let err = null;
      if (st) {
        err = WbValidate.validateField(text, { type: 'integer', required: true, min: st.min, max: st.max });
        if (!err && !/^\d+$/.test(text)) err = { code: 'integer', params: {} };
      }
      const dirty = Boolean(st) && (Boolean(err) || Number(text) !== st.maxDimension);
      const loadFailed = !st && Boolean(msg);
      const lang = t('save') === 'Save' ? 'en' : 'zh';
      // Every slot below is always rendered (empty or disabled), so loading, errors and retries do not move anything.
      return h('div', { className: 'iml-s', 'data-image-limits-settings': true },
        h('style', null, WB_CSS + WbSettings.WB_SETTINGS_CSS + CSS),
        h('form', { className: 'wb-settings', noValidate: true, 'aria-busy': busy, onSubmit: (e) => { e.preventDefault(); if (st && !err && dirty && !busy) save(text); } },
          h('div', { className: 'wb-settings-head' }, h('span', { className: 'iml-heading' }, t('title')),
            loadFailed ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => { say(''); setAttempt(n => n + 1); } }, t('retry')) : null),
          h('div', { className: 'wb-settings-body' },
            h('section', { className: 'wb-setting-group' },
              h('div', { className: 'wb-setting-row', 'data-invalid': String(Boolean(err)) },
                h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'iml-max' }, t('label')),
                  h(WbTip, { text: t('hint') })),
                h('div', { className: 'wb-setting-control' },
                  h('input', { className: 'wb-input', id: 'iml-max', type: 'text', inputMode: 'numeric', autoComplete: 'off', value, disabled: !st || busy, 'aria-invalid': err ? 'true' : undefined, 'aria-describedby': 'iml-max-err',
                    onChange: (e) => { say(''); setValue(e.target.value); }, onBlur: (e) => { if (e.target.value !== e.target.value.trim()) setValue(e.target.value.trim()); } }),
                  h('span', { id: 'iml-max-err', className: 'wb-setting-err', role: 'status' }, WbValidate.validateMessage(err, lang))),
                h('div', { className: 'wb-setting-side' }))),
            h('p', { className: 'iml-status', 'data-tone': 'warn' }, st && !st.live ? t('notLive') : '')),
          h('div', { className: 'wb-settings-foot', 'data-dirty': String(dirty) },
            h('span', { className: 'wb-settings-foot-msg', role: 'status', 'aria-live': 'polite', 'data-tone': tone || undefined, title: msg || undefined }, msg),
            h('button', { type: 'button', className: 'wb-btn', disabled: !st || busy || !dirty, onClick: () => { say(''); setValue(String(st.maxDimension)); } }, t('undo')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: !st || busy || !dirty || Boolean(err) }, busy ? t('saving') : t('save')))));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'image-limits: dictionaries');
        const t = ctx.locale.bind(NS);
        const Settings = ({ view, ...props }) => (view === 'summary' ? null : h(LimitSettings, props));
        SettingsIcons.registerSettingsIcon(ctx, '@dsh-local/image-limits', function SettingsIcon({ size = 20 } = {}) { return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('rect', { x: 3, y: 3, width: 18, height: 18, rx: 3 }), h('circle', { cx: 8, cy: 8, r: 1.5 }), h('path', { d: 'm3 16 5-5 5 5 3-3 5 5M8 23h8' })); });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: '@dsh-local/image-limits', order: 170, locale: NS,
          label: () => t('title'), inject: () => ({ t }),
        }, Settings));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: 'image-limits', locale: NS, inject: () => ({ t }),
        }, Settings));
        for (const key of ['@dsh-local/workbench#image-limits', '@dsh-local/image-limits#image-limits']) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config', key, locale: NS, inject: () => ({ t }),
          }, Settings));
        }
      },
    };
  },
});
