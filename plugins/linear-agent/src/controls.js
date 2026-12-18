    /**
     * 选择器（WAI-ARIA combobox + listbox）：单选 / 多选、分组、颜色点、两行选项（名称 + 路径）、超过 7 项可搜索。
     * 键盘：Enter / 空格 / ↑↓ 打开；↑↓ / Home / End 移动；Enter 选中（多选时空格切换且不关闭）；首字母跳转；Esc 关闭并还焦点；Tab 关闭。
     * options: {value, label, sub?, shortSub?, color?, group?, groupLabel?, tag?, disabled?, title?}
     */
    function Listbox(props) {
      const { t, options, value, multi, onChange, placeholder, label, invalid, warn, disabled, variant, buttonText, problems, fallback, minWidth, maxWidth, searchable, autoFocus } = props;
      const [open, setOpen] = useState(false);
      const [query, setQuery] = useState('');
      const [active, setActive] = useState(-1);
      const wrapRef = useRef(null);
      const triggerRef = useRef(null);
      const popRef = useRef(null);
      const probeRef = useRef(null);
      const searchRef = useRef(null);
      const listId = useStableId('lna-lb-');
      const canSearch = searchable !== undefined ? searchable : options.length > 7;
      const shown = canSearch ? VM.filterOptions(options, query) : options;
      const selected = new Set(multi ? value || [] : value ? [value] : []);
      usePlacement(open, triggerRef, popRef, probeRef, minWidth || 240, maxWidth || 480);
      const optId = (i) => listId + '-' + i;

      const openList = () => {
        if (disabled) return;
        setQuery('');
        const idx = options.findIndex((o) => selected.has(o.value) && !o.disabled);
        setActive(idx >= 0 ? idx : VM.moveActive(options, -1, 'Home'));
        setOpen(true);
      };
      const close = (refocus) => {
        setOpen(false);
        setQuery('');
        if (refocus && triggerRef.current) triggerRef.current.focus();
      };
      const choose = (o) => {
        if (!o || o.disabled) return;
        if (multi) {
          const list = value || [];
          onChange(list.includes(o.value) ? list.filter((x) => x !== o.value) : [...list, o.value]);
          return;
        }
        close(true);
        if (o.value !== value) onChange(o.value);
      };
      useEffect(() => {
        if (open && canSearch && searchRef.current) searchRef.current.focus();
      }, [open, canSearch]);
      useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) close(false); };
        document.addEventListener('pointerdown', onDown);
        return () => document.removeEventListener('pointerdown', onDown);
      }, [open]);
      useEffect(() => {
        if (!open || active < 0) return;
        const el = document.getElementById(optId(active));
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
      }, [open, active]);
      useEffect(() => {
        if (autoFocus && triggerRef.current) triggerRef.current.focus();
      }, [autoFocus]);

      const onKey = (e) => {
        if (!open) {
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            openList();
          }
          return;
        }
        const inSearch = e.target === searchRef.current;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        } else if (e.key === 'Tab') {
          close(false);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || ((e.key === 'Home' || e.key === 'End') && !inSearch)) {
          e.preventDefault();
          setActive(VM.moveActive(shown, active, e.key));
        } else if (e.key === 'Enter' || (e.key === ' ' && !inSearch)) {
          e.preventDefault();
          choose(shown[active]);
        } else if (!inSearch && e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
          setActive(VM.typeahead(shown, active, e.key));
        }
      };

      const dot = (o) => (o.color !== undefined ? h('span', { className: 'lna-sdot', style: o.color ? { background: o.color } : undefined }) : null);
      const byValue = new Map(options.map((o) => [o.value, o]));
      let content;
      if (variant === 'button') {
        content = h(React.Fragment, null, h('span', null, buttonText), h(CaretIcon));
      } else {
        const chosen = (multi ? value || [] : value ? [value] : []).map((v) => byValue.get(v)).filter(Boolean);
        const bad = (problems || []).map((p) => h('span', { key: 'p-' + p.key, className: 'wb-tag wb-tag-error', title: p.title || p.label }, h('span', { className: 'lna-tag-text' }, p.label)));
        let inner;
        if (multi) {
          inner = chosen.length + bad.length === 0
            ? h('span', { className: 'lna-sel-placeholder' }, placeholder)
            : [...chosen.map((o) => h('span', { key: o.value, className: 'wb-tag', title: o.label }, dot(o), h('span', { className: 'lna-tag-text' }, o.label))), ...bad];
        } else if (chosen.length > 0) {
          const o = chosen[0];
          inner = h('span', { className: 'lna-sel-one', title: o.sub ? o.label + '\n' + o.sub : o.label }, dot(o), h('span', { className: 'lna-sel-text' }, o.label), o.sub ? h('span', { className: 'lna-sel-sub lna-path' }, o.shortSub || o.sub) : null);
        } else if (fallback) {
          inner = fallback;
        } else {
          inner = bad.length > 0 ? bad : h('span', { className: 'lna-sel-placeholder' }, placeholder);
        }
        content = h(React.Fragment, null, h('span', { className: 'lna-sel-value' }, inner), h(CaretIcon));
      }

      const activeId = open && shown[active] ? optId(active) : undefined;
      const renderOption = (o, i) => {
        const on = selected.has(o.value);
        return h('div', {
          key: String(o.value), id: optId(i), role: 'option', 'aria-selected': on, 'aria-disabled': o.disabled ? 'true' : undefined,
          'data-active': i === active ? 'true' : undefined, className: 'lna-option',
          title: o.title || (o.sub ? o.label + '\n' + o.sub : o.label),
          onMouseMove: () => { if (i !== active && !o.disabled) setActive(i); },
          onClick: () => choose(o),
        },
        multi ? h('span', { className: 'lna-option-box', 'aria-hidden': true }, on ? h(CheckIcon, { size: 10 }) : null) : null,
        dot(o),
        h('span', { className: 'lna-option-body' }, h('span', { className: 'lna-option-label' }, o.label), o.sub ? h('span', { className: 'lna-option-sub lna-path' }, o.shortSub || o.sub) : null),
        o.tag ? h('span', { className: 'wb-tag' }, o.tag) : null,
        !multi && on ? h('span', { className: 'lna-option-check', 'aria-hidden': true }, h(CheckIcon, { size: 14 })) : null);
      };
      const groups = [];
      shown.forEach((o, i) => {
        const g = o.group || '';
        const last = groups[groups.length - 1];
        if (last && last.group === g) last.items.push([o, i]);
        else groups.push({ group: g, label: o.groupLabel || '', items: [[o, i]] });
      });
      const list = shown.length === 0
        ? h('div', { className: 'lna-pop-empty', role: 'presentation' }, query ? t('select.noMatch') : t('select.empty'))
        : groups.map((g) => (g.group
          ? h('div', { key: g.group, role: 'group', 'aria-labelledby': listId + '-g-' + g.group },
            h('div', { className: 'lna-pop-group', id: listId + '-g-' + g.group, role: 'presentation' }, g.label),
            g.items.map(([o, i]) => renderOption(o, i)))
          : h(React.Fragment, { key: '_' }, g.items.map(([o, i]) => renderOption(o, i)))));

      return h('div', { className: 'lna-selwrap', ref: wrapRef, style: variant === 'button' ? { display: 'inline-block' } : undefined },
        h('div', {
          ref: triggerRef, role: 'combobox', tabIndex: disabled ? -1 : 0,
          className: variant === 'button' ? 'wb-btn wb-btn-sm' : 'wb-select lna-sel',
          'data-multi': multi ? 'true' : undefined,
          'aria-haspopup': 'listbox', 'aria-expanded': open, 'aria-controls': open ? listId : undefined, 'aria-label': label,
          'aria-activedescendant': open && !canSearch ? activeId : undefined,
          'aria-disabled': disabled ? 'true' : undefined, 'aria-invalid': invalid ? 'true' : undefined, 'data-invalid': invalid ? 'true' : undefined, 'data-warn': warn && !invalid ? 'true' : undefined,
          onClick: () => (open ? close(false) : openList()), onKeyDown: onKey,
        }, content),
        open ? h(React.Fragment, null,
          h('span', { ref: probeRef, className: 'lna-pop-probe', 'aria-hidden': true }),
          h('div', { ref: popRef, className: 'lna-pop', onMouseDown: (e) => { if (e.target !== searchRef.current) e.preventDefault(); } },
            canSearch ? h('input', {
              ref: searchRef, className: 'lna-pop-search', role: 'combobox', 'aria-expanded': true, 'aria-controls': listId, 'aria-autocomplete': 'list',
              'aria-activedescendant': activeId, 'aria-label': t('select.search'), placeholder: t('select.search'), value: query, spellCheck: false, autoComplete: 'off',
              onChange: (e) => { setQuery(e.target.value); setActive(VM.moveActive(VM.filterOptions(options, e.target.value), -1, 'Home')); },
              onKeyDown: onKey,
            }) : null,
            h('div', { className: 'lna-pop-list', role: 'listbox', id: listId, 'aria-label': label, 'aria-multiselectable': multi ? 'true' : undefined }, list))) : null);
    }

    /**
     * 选择器入口：单选、选项不多（不需要搜索）、没有分组 / 颜色点 / 标签 / 回退文字时用共享的 WbSelect；
     * 多选、可搜索（超过 7 项）、分组、颜色点等 WbSelect 没有的能力走上面的 Listbox（外观用同一套 wb- 类）。
     */
    function Select(props) {
      const { options, multi, variant, problems, fallback, searchable } = props;
      const canSearch = searchable !== undefined ? searchable : options.length > 7;
      const plain = !multi && variant !== 'button' && !canSearch && !fallback && !(problems && problems.length) && options.every((o) => o.color === undefined && !o.group && !o.tag);
      return plain ? h(PlainSelect, props) : h(Listbox, props);
    }

    function PlainSelect({ options, value, onChange, placeholder, label, invalid, warn, disabled, autoFocus }) {
      const ref = useRef(null);
      useEffect(() => {
        const trigger = autoFocus && ref.current ? ref.current.querySelector('[role=combobox]') : null;
        if (trigger) trigger.focus();
      }, [autoFocus]);
      const items = options.map((o) => ({ value: o.value, label: o.label, description: o.shortSub || o.sub, disabled: o.disabled }));
      return h('div', { className: 'lna-selwrap', ref, 'data-invalid': invalid ? 'true' : undefined, 'data-warn': warn && !invalid ? 'true' : undefined },
        h(WbSelect, { className: 'lna-plain', options: items, value, onChange, disabled, placeholder, 'aria-label': label, 'aria-invalid': invalid ? 'true' : undefined }));
    }

    /** 工作区选项：DSH 已打开的工作区，两行（名称 / 路径）；不在已打开工作区里的路径标「未打开」。 */
    function workspaceSelectOptions(t, workspaces, current) {
      return VM.workspaceOptions(workspaces, current || null).map((w) => ({
        value: w.path, label: w.missing ? VM.baseName(w.path) : w.title, sub: w.path, shortSub: VM.shortPath(w.path), tag: w.missing ? t('projects.notOpen') : null,
      }));
    }

    /** 状态选项：Linear 团队状态，按类型分组，颜色点用 Linear 的状态颜色（缺色时按类型取 token）。 */
    const TYPE_COLOR = { triage: 'var(--dsw-alias-state-business-primary)', backlog: 'var(--dsw-alias-state-idle-primary)', unstarted: 'var(--dsw-alias-label-tertiary)', started: 'var(--dsw-alias-state-warn-primary)', completed: 'var(--dsw-alias-state-success-primary)', canceled: 'var(--dsw-alias-label-caption)' };
    function stateSelectOptions(t, states) {
      return VM.stateGroups(states).flatMap((g) => g.states.map((st) => ({ value: st.id, label: st.name, color: st.color || TYPE_COLOR[st.type] || '', group: g.group, groupLabel: t('wf.group.' + g.group) })));
    }

    /** 多选 tag 输入（目标分支）：回车 / 逗号 / 空格 / 失焦 / 粘贴添加，退格删除最后一个，× 删除，去重，按 Host 规则校验。 */
    function TagInput({ t, value, onChange, disabled, invalid, label, placeholder, onIssue }) {
      const [text, setText] = useState('');
      const [flash, setFlash] = useState(null);
      const inputRef = useRef(null);
      useEffect(() => {
        if (!flash) return undefined;
        const id = setTimeout(() => setFlash(null), 600);
        return () => clearTimeout(id);
      }, [flash]);
      const commit = (raw) => {
        const r = VM.addBranches(value, raw);
        if (r.added.length > 0) onChange(r.list);
        setText(r.invalid.join(' '));
        onIssue(r.invalid.length > 0 ? t('merge.badBranch', { names: r.invalid.join('、') }) : null);
        if (r.duplicates.length > 0) setFlash(r.duplicates[0]);
      };
      const onKeyDown = (e) => {
        if (e.key === 'Enter' || e.key === ',' || e.key === '，' || (e.key === ' ' && text.trim() !== '')) {
          e.preventDefault();
          if (text.trim() !== '') commit(text);
        } else if (e.key === 'Backspace' && text === '' && value.length > 0) {
          e.preventDefault();
          onChange(value.slice(0, -1));
          onIssue(null);
        }
      };
      return h('div', {
        className: 'lna-tags', 'data-invalid': invalid ? 'true' : undefined, 'aria-disabled': disabled ? 'true' : undefined,
        onMouseDown: (e) => { if (e.target === e.currentTarget && !disabled) { e.preventDefault(); if (inputRef.current) inputRef.current.focus(); } },
      },
      value.map((b) => h('span', { key: b, className: 'wb-tag lna-tag-mono', 'data-flash': flash === b ? 'true' : undefined, title: b },
        h('span', { className: 'lna-tag-text' }, b),
        disabled ? null : h('button', { type: 'button', className: 'lna-tag-x', 'aria-label': t('merge.removeBranch', { name: b }), title: t('merge.removeBranch', { name: b }), onClick: () => { onChange(value.filter((x) => x !== b)); if (inputRef.current) inputRef.current.focus(); } }, h(XIcon)))),
      h('input', {
        ref: inputRef, className: 'lna-tags-input', value: text, disabled, 'aria-label': label, 'aria-invalid': invalid ? 'true' : undefined,
        placeholder: value.length === 0 ? placeholder : '', spellCheck: false, autoComplete: 'off',
        onChange: (e) => { setText(e.target.value); onIssue(null); },
        onKeyDown,
        onPaste: (e) => {
          const pasted = e.clipboardData ? e.clipboardData.getData('text') : '';
          if (!pasted) return;
          e.preventDefault();
          commit(text + ' ' + pasted);
        },
        onBlur: () => { if (text.trim() !== '') commit(text); },
      }));
    }

    /** 布尔设置项用共享的 wb-switch 开关（ui-kit）；bare 时只渲染开关（标签在字段行里），否则文字在左、开关在右。 */
    function Switch({ checked, onChange, label, disabled, bare }) {
      const button = h('button', { type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': bare ? label : undefined, className: 'wb-switch', disabled, onClick: () => onChange(!checked) });
      return bare ? button : h('label', { className: 'wb-switch-row' }, h('span', null, label), button);
    }

    /** 分段控件（role=radiogroup）：←→ 切换。 */
    function Segmented({ options, value, onChange, label, disabled, large }) {
      const refs = useRef({});
      const onKey = (e) => {
        const n = options.length;
        const i = options.findIndex((o) => o.value === value);
        const j = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (i + 1) % n : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (i + n - 1) % n : null;
        if (j === null) return;
        e.preventDefault();
        onChange(options[j].value);
        const el = refs.current[options[j].value];
        if (el) el.focus();
      };
      return h('div', { className: 'lna-seg' + (large ? ' lna-seg-lg' : ''), role: 'radiogroup', 'aria-label': label, onKeyDown: disabled ? undefined : onKey },
        options.map((o) => h('button', {
          key: o.value, type: 'button', role: 'radio', 'aria-checked': o.value === value, tabIndex: o.value === value ? 0 : -1, disabled,
          ref: (el) => { refs.current[o.value] = el; }, onClick: () => onChange(o.value), title: o.title,
        }, o.label)));
    }

    /** 校验提示的语言跟随界面字典。 */
    const uiLang = (t) => (t('form.cancel') === en['form.cancel'] ? 'en' : 'zh');

    /** 字段说明：悬停 / 聚焦显示的「?」（共享 wb-tip）。 */
    function Tip({ text, tone }) {
      return h(WbTip, { text, tone });
    }