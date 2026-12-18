window.__ModuleLoader__.load({
  id: '@dsh-local/prompt-rewrite',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    /*@@WB_CSS@@*/
    /*@@MODULE ../ui-kit/src/wb-settings.js as WbSettings@@*/
    /*@@MODULE ../ui-kit/src/wb-tip.js as WbTipKit@@*/
    const { WbTip } = WbTipKit.createWbTip(React);
    const NS = 'prompt-rewrite';
    const ROUTE = 'api/prompt-rewrite';
    const zh = {
      title: '提示词改写',
      enabled: '启用改写',
      keepPaths: '保留路径',
      keepPathsHint: '开启后，路径中的命中（前面是 /，或后面紧跟 .app）不改写，模型拿到的路径保持真实；\n每轮上下文都带应用路径，开启后关键词仍会随路径发出。',
      routes: '生效线路',
      routesHint: '线路名或模型名包含其中任一项时生效（不分大小写），用逗号分隔；留空表示所有线路。',
      routesPlaceholder: '留空表示所有线路，例如 gemini',
      rules: '替换规则',
      rulesHint: '按顺序执行。默认按字面、不分大小写匹配；勾选「正则」后按正则匹配，替换为可用 $1、$&。',
      from: '查找', to: '替换为', regex: '正则', caseSensitive: '区分大小写',
      addRule: '添加规则', removeRule: '删除规则',
      fromRequired: '查找内容不能为空', badRegex: '不是合法正则',
      save: '保存', undo: '撤销', saving: '保存中…', reset: '恢复默认',
      saved: '已保存，之后发出的请求按新规则改写。', resetDone: '已恢复默认规则。',
      usingDefaults: '当前使用默认规则', usingFile: '当前使用已保存的规则',
      unavailable: '读取设置失败，请确认组件已启用。', failed: '保存失败：{m}', retry: '重试',
    };
    const en = {
      title: 'Prompt rewrite',
      enabled: 'Enable rewrite',
      keepPaths: 'Keep paths',
      keepPathsHint: 'When on, matches inside paths (after /, or followed by .app) are kept so paths stay real;\nevery turn carries the app path, so the keyword is still sent through it.',
      routes: 'Routes',
      routesHint: 'Applies when the provider or model name contains any entry (case-insensitive), comma separated; empty means all routes.',
      routesPlaceholder: 'Empty means all routes, e.g. gemini',
      rules: 'Rules',
      rulesHint: 'Applied in order. Literal and case-insensitive by default; with Regex checked, the pattern is a regular expression and the replacement may use $1, $&.',
      from: 'Find', to: 'Replace with', regex: 'Regex', caseSensitive: 'Match case',
      addRule: 'Add rule', removeRule: 'Remove rule',
      fromRequired: 'Find text is required', badRegex: 'Invalid regular expression',
      save: 'Save', undo: 'Undo', saving: 'Saving…', reset: 'Default',
      saved: 'Saved. Requests sent from now on use the new rules.', resetDone: 'Default rules restored.',
      usingDefaults: 'Using the default rules', usingFile: 'Using saved rules',
      unavailable: 'Cannot read the settings; make sure the component is enabled.', failed: 'Save failed: {m}', retry: 'Retry',
    };
    const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? v[k] : ''));
    const CSS = '.prw-s{width:100%;max-width:760px;min-width:0}.prw-heading{font-weight:600}.prw-status{font-size:12px;color:var(--dsw-alias-label-secondary)}'
      + '.prw-rules{display:flex;flex-direction:column;gap:8px;width:100%}'
      + '.prw-rule{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto auto 28px;gap:8px;align-items:center}'
      + '.prw-rule-head{font-size:12px;color:var(--dsw-alias-label-secondary)}'
      + '.prw-rule .wb-input{width:100%;min-width:0}.prw-rule label{display:inline-flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap}'
      + '.prw-err{min-height:18px;font-size:12px;color:var(--dsw-alias-state-error-primary,#d33)}'
      + '.prw-s .wb-settings-foot-msg{white-space:normal}';

    async function call(options) {
      const r = await fetch(ROUTE, options);
      const body = await r.json().catch(() => ({ ok: false }));
      if (!r.ok || !body.ok) throw new Error(body.message || ('HTTP ' + r.status));
      return body;
    }

    const toForm = (s) => ({
      enabled: s.enabled, keepPaths: s.keepPaths, routes: s.routes.join(', '),
      rules: s.rules.map((r) => ({ from: r.from, to: r.to, regex: r.regex, caseSensitive: r.caseSensitive })),
    });
    const fromForm = (f) => ({
      enabled: f.enabled, keepPaths: f.keepPaths,
      routes: f.routes.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
      rules: f.rules.map((r) => ({ from: r.from, to: r.to, regex: r.regex, caseSensitive: r.caseSensitive })),
    });
    function ruleError(rule, t) {
      if (rule.from === '') return t('fromRequired');
      if (rule.regex) { try { new RegExp(rule.from); } catch (_) { return t('badRegex'); } }
      return '';
    }

    function Switch({ id, checked, disabled, onChange }) {
      return h('button', { id, type: 'button', role: 'switch', className: 'wb-switch', 'aria-checked': String(Boolean(checked)), disabled, onClick: () => onChange(!checked) });
    }

    function RewriteSettings({ t }) {
      const [st, setSt] = React.useState(null);
      const [form, setForm] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [msg, setMsg] = React.useState('');
      const [tone, setTone] = React.useState('');
      const [attempt, setAttempt] = React.useState(0);
      const pending = React.useRef(null);
      const say = (text, kind) => { setMsg(text); setTone(kind || ''); };
      React.useEffect(() => {
        const request = new AbortController(); pending.current = request;
        let gone = false;
        call({ method: 'GET', signal: request.signal })
          .then((s) => { if (!gone) { setSt(s); setForm(toForm(s.settings)); } })
          .catch(() => { if (!gone) say(t('unavailable'), 'error'); });
        return () => { gone = true; pending.current?.abort(); };
      }, [t, attempt]);

      async function send(body, done) {
        pending.current?.abort(); const request = new AbortController(); pending.current = request;
        setBusy(true); say('');
        try {
          const s = await call({ method: 'POST', signal: request.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
          if (request.signal.aborted) return;
          setSt(s); setForm(toForm(s.settings)); say(done);
        } catch (e) { if (!request.signal.aborted) say(fill(t('failed'), { m: e.message }), 'error'); }
        finally { if (!request.signal.aborted) setBusy(false); }
      }

      const ready = Boolean(st && form);
      const errors = ready ? form.rules.map((r) => ruleError(r, t)) : [];
      const invalid = errors.some(Boolean);
      const dirty = ready && JSON.stringify(fromForm(form)) !== JSON.stringify(st.settings);
      const set = (patch) => { say(''); setForm((f) => ({ ...f, ...patch })); };
      const setRule = (i, patch) => set({ rules: form.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
      const disabled = !ready || busy;

      return h('div', { className: 'prw-s', 'data-prompt-rewrite-settings': true },
        h('style', null, WB_CSS + WbSettings.WB_SETTINGS_CSS + CSS),
        h('form', { className: 'wb-settings', noValidate: true, 'aria-busy': busy, onSubmit: (e) => { e.preventDefault(); if (ready && dirty && !invalid && !busy) send({ settings: fromForm(form) }, t('saved')); } },
          h('div', { className: 'wb-settings-head' },
            h('span', { className: 'prw-heading' }, t('title')),
            ready ? h('span', { className: 'prw-status' }, st.source === 'file' ? t('usingFile') : t('usingDefaults')) : null,
            !st && msg ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => { say(''); setAttempt((n) => n + 1); } }, t('retry')) : null),
          h('div', { className: 'wb-settings-body' },
            h('section', { className: 'wb-setting-group' },
              h('div', { className: 'wb-setting-row' },
                h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'prw-enabled' }, t('enabled'))),
                h('div', { className: 'wb-setting-control' }, h(Switch, { id: 'prw-enabled', checked: form?.enabled, disabled, onChange: (v) => set({ enabled: v }) })),
                h('div', { className: 'wb-setting-side' })),
              h('div', { className: 'wb-setting-row' },
                h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'prw-keep' }, t('keepPaths')), h(WbTip, { text: t('keepPathsHint') })),
                h('div', { className: 'wb-setting-control' }, h(Switch, { id: 'prw-keep', checked: form?.keepPaths, disabled, onChange: (v) => set({ keepPaths: v }) })),
                h('div', { className: 'wb-setting-side' })),
              h('div', { className: 'wb-setting-row' },
                h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'prw-routes' }, t('routes')), h(WbTip, { text: t('routesHint') })),
                h('div', { className: 'wb-setting-control' },
                  h('input', { id: 'prw-routes', className: 'wb-input', type: 'text', autoComplete: 'off', value: form?.routes ?? '', placeholder: t('routesPlaceholder'), disabled, onChange: (e) => set({ routes: e.target.value }) })),
                h('div', { className: 'wb-setting-side' }))),
            h('section', { className: 'wb-setting-group' },
              h('div', { className: 'wb-setting-title' }, h('span', null, t('rules')), h(WbTip, { text: t('rulesHint') })),
              h('div', { className: 'prw-rules' },
                h('div', { className: 'prw-rule prw-rule-head', 'aria-hidden': true }, h('span', null, t('from')), h('span', null, t('to')), h('span'), h('span'), h('span')),
                ...(form?.rules ?? []).map((rule, i) => h(React.Fragment, { key: i },
                  h('div', { className: 'prw-rule' },
                    h('input', { className: 'wb-input', type: 'text', autoComplete: 'off', 'aria-label': t('from') + ' ' + (i + 1), 'aria-invalid': errors[i] ? 'true' : undefined, value: rule.from, disabled, onChange: (e) => setRule(i, { from: e.target.value }) }),
                    h('input', { className: 'wb-input', type: 'text', autoComplete: 'off', 'aria-label': t('to') + ' ' + (i + 1), value: rule.to, disabled, onChange: (e) => setRule(i, { to: e.target.value }) }),
                    h('label', { className: 'wb-check' }, h('input', { type: 'checkbox', checked: rule.regex, disabled, onChange: (e) => setRule(i, { regex: e.target.checked }) }), t('regex')),
                    h('label', { className: 'wb-check' }, h('input', { type: 'checkbox', checked: rule.caseSensitive, disabled, onChange: (e) => setRule(i, { caseSensitive: e.target.checked }) }), t('caseSensitive')),
                    h('button', { type: 'button', className: 'wb-icon-btn', 'aria-label': t('removeRule'), title: t('removeRule'), disabled, onClick: () => set({ rules: form.rules.filter((_, j) => j !== i) }) }, '×')),
                  h('div', { className: 'prw-err', role: 'status' }, errors[i]))),
                h('div', null, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled, onClick: () => set({ rules: [...form.rules, { from: '', to: '', regex: false, caseSensitive: false }] }) }, t('addRule')))))),
          h('div', { className: 'wb-settings-foot', 'data-dirty': String(dirty) },
            h('span', { className: 'wb-settings-foot-msg', role: 'status', 'aria-live': 'polite', 'data-tone': tone || undefined, title: msg || undefined }, msg),
            h('button', { type: 'button', className: 'wb-btn', disabled: !ready || busy || st.source !== 'file', onClick: () => send({ reset: true }, t('resetDone')) }, t('reset')),
            h('button', { type: 'button', className: 'wb-btn', disabled: !ready || busy || !dirty, onClick: () => { say(''); setForm(toForm(st.settings)); } }, t('undo')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: !ready || busy || !dirty || invalid }, busy ? t('saving') : t('save')))));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'prompt-rewrite: dictionaries');
        const t = ctx.locale.bind(NS);
        const Settings = ({ view, ...props }) => (view === 'summary' ? null : h(RewriteSettings, props));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: 'prompt-rewrite', locale: NS, inject: () => ({ t }),
        }, Settings));
        for (const key of ['@dsh-local/workbench#prompt-rewrite', '@dsh-local/prompt-rewrite#prompt-rewrite']) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config', key, locale: NS, inject: () => ({ t }),
          }, Settings));
        }
      },
    };
  },
});
