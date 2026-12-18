    // 右上固定「设置 → 刷新」：只有图标，真实动作、aria-label、disabled 与 aria-busy 都保留；刷新不转图标。
    function PlusIcon() {
      return WbIcons.wbIcon(h, 'plus', { attrs: { 'data-icon': 'plus' } });
    }

    /** 右上角「+」：添加 Issue / 添加工作区。 */
    const ActionMenu = ActionMenuKit.createWbActionMenu(React);
    function AddMenu({ t, onSelect }) {
      const items = [{ key: 'issue', label: t('add.issue'), onSelect: () => onSelect('issue') }, { key: 'workspace', label: t('add.workspace'), onSelect: () => onSelect('workspace') }];
      return h(ActionMenu, { label: t('add.open'), items, renderTrigger: props => h('button', { ...props, className: 'wb-icon-btn wb-btn-lg', title: t('add.open') }, h(PlusIcon)) });
    }

    /** 模态对话框：Esc 关闭（下拉打开时先关下拉）、Tab 在框内循环、关闭后焦点回到触发处。 */
    function Dialog({ t, title, onClose, busy, children }) {
      const ref = useRef(null);
      const titleId = useStableId('lna-dlg-');
      const closeState = useRef({ busy, onClose });
      closeState.current = { busy, onClose };
      useEffect(() => {
        const previous = document.activeElement;
        const focusables = () => Array.from(ref.current ? ref.current.querySelectorAll('input,textarea,button,[role=combobox],[tabindex]:not([tabindex="-1"])') : []).filter((el) => !el.disabled);
        const first = focusables().find((el) => el.tagName !== 'BUTTON' || el.getAttribute('aria-label') !== t('dialog.close'));
        if (first) first.focus();
        const onKey = (e) => {
          if (e.key === 'Escape' && !e.defaultPrevented && !closeState.current.busy) {
            if (ref.current && ref.current.querySelector('[role=listbox]')) return;
            e.stopPropagation();
            closeState.current.onClose();
            return;
          }
          if (e.key !== 'Tab') return;
          const list = focusables();
          if (list.length === 0) return;
          const index = list.indexOf(document.activeElement);
          if (e.shiftKey && index <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
          else if (!e.shiftKey && index === list.length - 1) { e.preventDefault(); list[0].focus(); }
        };
        document.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('keydown', onKey); if (previous && previous.focus) previous.focus(); };
      }, []);
      return h('div', { className: 'lna-scrim', onMouseDown: (e) => { if (e.target === e.currentTarget && !busy) onClose(); } },
        h('div', { className: 'lna-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, ref },
          h('div', { className: 'lna-dialog-head' },
            h('h2', { className: 'lna-dialog-title', id: titleId }, title),
            h('button', { type: 'button', className: 'wb-icon-btn', title: t('dialog.close'), 'aria-label': t('dialog.close'), disabled: Boolean(busy), onClick: onClose }, h(XIcon))),
          children));
    }

    function Field({ label, children }) {
      return h('div', { className: 'lna-dlg-field' }, h('span', { className: 'lna-dlg-label' }, label), children);
    }

    /** 团队与项目目录读取状态：加载中 / 失败可重试；就绪时返回 null。 */
    function MetaGate({ s, t, actions }) {
      if (s.createMeta) return null;
      if (s.createMetaError) {
        return h('div', { className: 'lna-form-note lna-error', role: 'alert' }, t('create.loadFailed') + '：' + s.createMetaError + ' ',
          h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => actions.loadCreateMeta(true) }, t('create.retry')));
      }
      return h('div', { className: 'lna-form-note lna-muted' }, t('create.loading'));
    }

    function AddIssueDialog({ s, t, actions, onClose }) {
      const meta = s.createMeta;
      const [form, setForm] = useState({ teamId: '', projectId: '', title: '', description: '', labelIds: [], newLabels: [], labelText: '' });
      const [done, setDone] = useState(null);
      const busy = s.busy === 'createIssue' || s.busy === 'addWorkspace';
      useEffect(() => { actions.loadCreateMeta(true); actions.clearCreateError(); }, []);
      // 目录就绪后：只有一个团队时自动选中；项目默认选第一个已绑定工作区的
      useEffect(() => {
        if (!meta) return;
        setForm((f) => ({
          ...f,
          teamId: f.teamId || (meta.teams.length === 1 ? meta.teams[0].id : ''),
          projectId: f.projectId || (meta.projects.find((p) => p.bound) || {}).id || '',
        }));
      }, [meta]);
      const owner = s.data.owner && s.data.owner.user ? (s.data.owner.user.displayName || s.data.owner.user.name) : '';
      const teams = meta ? meta.teams : [];
      const labelState = VM.labelsForTeam(teams, form.teamId, form.labelIds);
      const problem = VM.issueFormProblem(form);
      const set = (patch) => setForm((f) => ({ ...f, ...patch }));
      const project = meta ? meta.projects.find((p) => p.id === form.projectId) : null;
      const autoPath = project && !project.bound ? VM.suggestWorkspacePath(project.name) : '';
      const addLabel = () => {
        const name = form.labelText.trim();
        if (name === '') return;
        const taken = [...labelState.labels.map((l) => l.name), ...form.newLabels].some((n) => n.toLowerCase() === name.toLowerCase());
        setForm((f) => ({ ...f, labelText: '', newLabels: taken ? f.newLabels : [...f.newLabels, name] }));
      };
      const submit = async (e) => {
        e.preventDefault();
        if (problem || busy) return;
        // 项目没有本地工作区：先创建同名目录并绑定（失败时不创建 issue）
        if (autoPath) {
          const bound = await actions.addWorkspace({ projectId: form.projectId, path: autoPath });
          if (!bound || !bound.ok) return;
        }
        const pending = form.labelText.trim();
        const newLabels = pending !== '' && !form.newLabels.some((n) => n.toLowerCase() === pending.toLowerCase()) ? [...form.newLabels, pending] : form.newLabels;
        const r = await actions.createIssue({ teamId: form.teamId, projectId: form.projectId, title: form.title.trim(), description: form.description, labelIds: labelState.selected, newLabels });
        if (r && r.ok) setDone(r.issue);
      };
      if (done) {
        return h(Dialog, { t, title: t('add.issue'), onClose },
          h('div', { className: 'lna-dlg-form' },
            h('div', { className: 'lna-form-note' }, t('create.done', { id: done.identifier || done.id }), done.url ? h('span', null, ' · ', h('a', { className: 'lna-link', href: done.url, target: '_blank', rel: 'noreferrer' }, t('create.open'))) : null),
            h('div', { className: 'lna-dialog-foot' }, h('button', { type: 'button', className: 'wb-btn wb-btn-primary', onClick: onClose }, t('dialog.close')))));
      }
      return h(Dialog, { t, title: t('add.issue'), onClose, busy },
        h('form', { className: 'lna-dlg-form', onSubmit: submit },
          h(MetaGate, { s, t, actions }),
          meta ? h(React.Fragment, null,
            h(Field, { label: t('create.team') }, h(Select, { t, options: teams.map((x) => ({ value: x.id, label: x.name, sub: x.key })), value: form.teamId || null, onChange: (v) => set({ teamId: v }), label: t('create.team'), placeholder: t('create.select.team'), minWidth: 280 })),
            h(Field, { label: t('create.project') }, h(Select, { t, options: meta.projects.map((x) => ({ value: x.id, label: x.name, tag: x.bound ? null : t('create.noWorkspace') })), value: form.projectId || null, onChange: (v) => set({ projectId: v }), label: t('create.project'), placeholder: t('create.select.project'), minWidth: 280 })),
            h(Field, { label: t('create.title') }, h('input', { className: 'wb-input', value: form.title, maxLength: 300, onChange: (e) => set({ title: e.target.value }), 'aria-label': t('create.title') })),
            h(Field, { label: t('create.description') }, h('textarea', { className: 'wb-input lna-textarea', value: form.description, rows: 3, onChange: (e) => set({ description: e.target.value }), 'aria-label': t('create.description') })),
            h(Field, { label: t('create.labels') },
              labelState.labels.length > 0 ? h(Select, { t, multi: true, options: labelState.labels.map((l) => ({ value: l.id, label: l.name, color: l.color || '' })), value: labelState.selected, onChange: (v) => set({ labelIds: v }), label: t('create.labels'), placeholder: t('create.select.labels'), minWidth: 280 }) : null,
              h('div', { className: 'lna-dlg-newlabel' },
                h('input', { className: 'wb-input', value: form.labelText, maxLength: 50, placeholder: t('create.newLabel'), 'aria-label': t('create.newLabel'), onChange: (e) => set({ labelText: e.target.value }), onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addLabel(); } } }),
                h('button', { type: 'button', className: 'wb-btn', disabled: form.labelText.trim() === '', onClick: addLabel }, t('create.newLabelAdd'))),
              form.newLabels.length > 0 ? h('div', { className: 'lna-dlg-chips' }, form.newLabels.map((name) => h('span', { key: name, className: 'wb-tag' }, name,
                h('button', { type: 'button', className: 'lna-dlg-chip-x', title: t('create.newLabelRemove', { name }), 'aria-label': t('create.newLabelRemove', { name }), onClick: () => set({ newLabels: form.newLabels.filter((n) => n !== name) }) }, h(XIcon))))) : null)) : null,
          meta && autoPath ? h('div', { className: 'lna-form-note lna-muted' }, t('create.autoWorkspace', { path: autoPath })) : null,
          meta && owner ? h('div', { className: 'lna-form-note lna-muted' }, t('create.assign', { owner })) : null,
          h('div', { className: 'lna-form-note lna-error', role: 'alert' }, s.errors.create || (problem && form.title !== '' ? t('create.problem.' + problem) : '')),
          h('div', { className: 'lna-dialog-foot' },
            h('button', { type: 'button', className: 'wb-btn', disabled: busy, onClick: onClose }, t('form.cancel')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: !meta || Boolean(problem) || busy, title: problem ? t('create.problem.' + problem) : undefined }, busy ? t('create.submitting') : t('create.submit')))));
    }

    function AddWorkspaceDialog({ s, t, actions, onClose }) {
      const meta = s.createMeta;
      const workspaces = Array.isArray(s.data.workspaces) ? s.data.workspaces : null;
      const [form, setForm] = useState({ projectId: '', newName: '', teamId: '', wsMode: workspaces ? 'open' : 'new', path: '', pathTouched: false });
      const [done, setDone] = useState(null);
      const busy = s.busy === 'addWorkspace';
      useEffect(() => { actions.loadCreateMeta(true); actions.clearCreateError(); }, []);
      useEffect(() => {
        if (meta && meta.teams.length === 1) setForm((f) => (f.teamId ? f : { ...f, teamId: meta.teams[0].id }));
      }, [meta]);
      const projects = meta ? meta.projects : [];
      const set = (patch) => setForm((f) => {
        const next = { ...f, ...patch };
        // 新建目录且路径没手改过：随新项目名给出默认路径
        if ('projectId' in patch && !next.pathTouched) {
          // 项目还没有本地工作区（新建或未绑定）：默认新建同名目录
          const chosen = projects.find((p) => p.id === next.projectId);
          if (next.projectId === NEW_VALUE || (chosen && !chosen.bound)) { next.wsMode = 'new'; next.path = VM.suggestWorkspacePath(next.projectId === NEW_VALUE ? next.newName : chosen.name); }
        } else if (next.wsMode === 'new' && !next.pathTouched && ('newName' in patch || 'wsMode' in patch)) next.path = VM.suggestWorkspacePath(next.newName);
        return next;
      });
      const plan = VM.workspacePlan({
        projects,
        openPaths: workspaces ? workspaces.map((w) => w.path) : null,
        project: { id: form.projectId, newName: form.newName, teamId: form.teamId },
        workspace: { mode: form.wsMode, path: form.path },
      });
      const submit = async (e) => {
        e.preventDefault();
        if (!plan.ok || busy) return;
        const body = { path: form.path.trim() };
        if (plan.project.id) body.projectId = plan.project.id;
        else body.newProject = { name: plan.project.name, teamId: form.teamId };
        const r = await actions.addWorkspace(body);
        if (r && r.ok) setDone(r);
      };
      if (done) {
        const notes = [done.project.created ? t('ws.done.project') : null, done.directoryCreated ? t('ws.done.directory') : null, done.workspaceRegistered ? t('ws.done.registered') : null].filter(Boolean);
        return h(Dialog, { t, title: t('add.workspace'), onClose },
          h('div', { className: 'lna-dlg-form' },
            h('div', { className: 'lna-form-note' }, t('ws.done', { name: done.project.name })),
            notes.length > 0 ? h('ul', { className: 'lna-plan' }, notes.map((n) => h('li', { key: n }, n))) : null,
            h('div', { className: 'lna-dialog-foot' }, h('button', { type: 'button', className: 'wb-btn wb-btn-primary', onClick: onClose }, t('dialog.close')))));
      }
      const projectOptions = [{ value: NEW_VALUE, label: t('ws.newProject') }, ...projects.map((x) => ({ value: x.id, label: x.name, tag: x.bound ? t('ws.bound') : null, disabled: x.bound }))];
      const workspaceOptions = workspaces ? [...workspaceSelectOptions(t, workspaces, null), { value: NEW_VALUE, label: t('ws.newWorkspace') }] : null;
      const newProject = form.projectId === NEW_VALUE;
      const sameName = newProject && plan.project.id && !plan.project.create;
      const stepText = (step) => t('ws.plan.' + step.key, step);
      return h(Dialog, { t, title: t('add.workspace'), onClose, busy },
        h('form', { className: 'lna-dlg-form', onSubmit: submit },
          h(MetaGate, { s, t, actions }),
          meta ? h(React.Fragment, null,
            h(Field, { label: t('ws.project') }, h(Select, { t, options: projectOptions, value: form.projectId || null, onChange: (v) => set({ projectId: v }), label: t('ws.project'), placeholder: t('create.select.project'), minWidth: 280 })),
            newProject ? h(Field, { label: t('ws.projectName') }, h('input', { className: 'wb-input', value: form.newName, maxLength: 100, onChange: (e) => set({ newName: e.target.value }), 'aria-label': t('ws.projectName') })) : null,
            newProject && !sameName && meta.teams.length !== 1 ? h(Field, { label: t('ws.team') }, h(Select, { t, options: meta.teams.map((x) => ({ value: x.id, label: x.name, sub: x.key })), value: form.teamId || null, onChange: (v) => set({ teamId: v }), label: t('ws.team'), placeholder: t('create.select.team'), minWidth: 280 })) : null,
            workspaceOptions ? h(Field, { label: t('ws.workspace') }, h(Select, { t, options: workspaceOptions, value: form.wsMode === 'new' ? NEW_VALUE : form.path || null, onChange: (v) => (v === NEW_VALUE ? set({ wsMode: 'new', path: '', pathTouched: false }) : setForm((f) => ({ ...f, wsMode: 'open', path: v, pathTouched: false }))), label: t('ws.workspace'), placeholder: t('select.workspace'), minWidth: 360 })) : null,
            form.wsMode === 'new' ? h(Field, { label: t('ws.path') }, h('input', { className: 'wb-input lna-path', value: form.path, spellCheck: false, placeholder: t('projects.cwdPlaceholder'), onChange: (e) => setForm((f) => ({ ...f, path: e.target.value, pathTouched: true })), 'aria-label': t('ws.path') })) : null,
            plan.ok ? h('ul', { className: 'lna-plan' }, plan.steps.map((step) => h('li', { key: step.key }, stepText(step)))) : plan.problem === 'bound' ? h('div', { className: 'lna-form-note lna-muted' }, t('ws.problem.bound')) : null) : null,
          h('div', { className: 'lna-form-note lna-error', role: 'alert' }, s.errors.create || ''),
          h('div', { className: 'lna-dialog-foot' },
            h('button', { type: 'button', className: 'wb-btn', disabled: busy, onClick: onClose }, t('form.cancel')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: !meta || !plan.ok || busy }, busy ? t('ws.submitting') : t('ws.submit')))));
    }

    function RefreshGlyph() {
      return WbIcons.wbIcon(h, 'refresh', { attrs: { 'data-icon': 'refresh' } });
    }

    function HeaderActions({ s, t, actions, onSettings, onAdd }) {
      const poll = VM.pollView(s.data, Date.now());
      const busy = useDelayedFlag(Boolean(s.refreshing));
      return h('div', { className: 'lna-header-actions' },
        onAdd ? h(AddMenu, { t, onSelect: onAdd }) : null,
        h('button', { type: 'button', className: 'wb-icon-btn wb-btn-lg', title: t('settings.open'), 'aria-label': t('settings.open'), onClick: onSettings }, h(SettingsIcon)),
        h('button', {
          type: 'button', className: 'wb-icon-btn wb-btn-lg', disabled: !poll.canRefresh || Boolean(s.refreshing),
          title: s.data && !poll.canRefresh && poll.mode !== 'backoff' ? t('poll.refreshDisabled') : t('poll.refresh'),
          'aria-label': t('poll.refresh'), 'aria-busy': busy,
          onClick: actions.refresh,
        }, h(RefreshGlyph)));
    }

    function Blocker({ s, t, onGo }) {
      const block = VM.taskBlocker(s.data);
      const noProjects = s.data && !(s.data.projects || []).some((p) => p.cwd);
      if (!block && !noProjects) return null;
      return h('div', { className: 'lna-alert', 'data-tone': block ? 'error' : 'warn', role: 'note' },
        h('div', { className: 'lna-alert-head' }, h(WarnIcon), h('span', null, t(block ? block.key : 'block.projects')),
          h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => onGo() }, t('block.go'))));
    }

    const PREF_TABS = ['connections', 'projects', 'models', 'flow'];
    const NO_EDIT = { key: '', value: null };

    /**
     * 原生配置页（DSH 设置、插件详情、Workbench 组件设置共用）：头部页签固定，内容区唯一滚动，底部保存条常驻。
     * 四个页签的面板都保持挂载（只切换 hidden），切换页签不丢草稿和正在填写的表单。
     * 凭据、项目目录、模型是各自的即时操作；状态流转与自动合并是草稿，统一由底部保存条保存或撤销。
     */
    function SettingsForm({ store, actions, tBound }) {
      const t = useT(tBound);
      const s = useSyncExternalStore(store.subscribe, store.get, store.get);
      useEffect(() => actions.watch(), [actions]);
      const [tab, setTab] = useState('connections');
      const [mergeEdit, setMergeEdit] = useState(NO_EDIT);
      const [tagIssue, setTagIssue] = useState(null);
      const [teamId, setTeamId] = useState(null);
      const [flowEdit, setFlowEdit] = useState(NO_EDIT);
      useEffect(() => { if (s.focusProject) setTab('projects'); }, [s.focusProject]);
      const ready = Boolean(s.data);
      const setup = VM.needsSetup(s.data);
      const merge = mergeDraftOf(ready && s.workflow ? s.workflow.merge : null, mergeEdit);
      const flow = workflowDraftOf(ready ? s.workflow : null, teamId, flowEdit);
      const mergeDirty = Boolean(merge && merge.dirty);
      useEffect(() => { actions.setDirty('merge', mergeDirty); }, [mergeDirty]);
      useEffect(() => { actions.setDirty('workflow', flow.dirty); }, [flow.dirty]);
      const mergeBlocked = mergeDirty && Boolean(VM.mergeProblem(merge.cur) || tagIssue || WbValidate.validateField(merge.cur.method, MERGE_METHOD_RULE));
      const dirty = mergeDirty || flow.dirty;
      const saveError = s.errors.merge || s.errors.workflow || '';
      const discard = () => { setMergeEdit(NO_EDIT); setTagIssue(null); setFlowEdit(NO_EDIT); };
      const save = async () => {
        if (mergeDirty) {
          await actions.saveMerge({ autoMerge: merge.cur.autoMerge, method: merge.cur.method, baseBranches: merge.cur.branches });
          if (store.get().errors.merge) return;
        }
        if (flow.dirty) await actions.saveWorkflow(flow.team.id, flow.current);
      };
      const panel = (id, children) => h('div', { key: id, className: 'lna-prefs-panel', 'data-tab': id, hidden: tab !== id }, children);
      return h('div', { className: 'lna-prefs' },
        h('style', null, STYLE),
        h('div', { className: 'wb-settings' },
          h('div', { className: 'wb-settings-head' },
            h(WbTabs, { items: PREF_TABS.map((id) => ({ id, label: t('prefs.tab.' + id) })), value: tab, onChange: setTab, label: t('tab.settings'), idPrefix: 'lna-prefs' }),
            h(Notice, { s, t, privateDetails: true })),
          h('div', { className: 'wb-settings-body', id: 'lna-prefs-panel', role: 'tabpanel', 'aria-labelledby': 'lna-prefs-tab-' + tab },
            ready ? [
              panel('connections', h('section', { className: 'wb-setting-group', 'aria-label': t('section.connections') },
                h('h3', { className: 'wb-setting-title' }, h('span', { className: 'lna-prefs-name' }, t('section.connections'))),
                h(AppRow, { s, t, actions, autoFocus: setup && s.data.auth && s.data.auth.status === 'unconfigured' }),
                h(OwnerRow, { s, t, actions, autoFocus: setup && !(s.data.auth && s.data.auth.status === 'unconfigured') }))),
              panel('projects', h(ProjectsSection, { s, t, actions })),
              panel('models', h(ModelsSection, { s, t, actions })),
              panel('flow', [
                h(WorkflowSection, { key: 'workflow', s, t, actions, draft: flow, onTeam: setTeamId, onDraft: setFlowEdit }),
                h(MergeSection, { key: 'merge', s, t, actions, draft: merge, tagIssue, onEdit: setMergeEdit, onTagIssue: setTagIssue }),
              ]),
            ] : null),
          h('div', { className: 'wb-settings-foot', 'data-dirty': dirty ? 'true' : 'false' },
            h('span', { className: 'wb-settings-foot-msg', role: 'status', 'data-tone': saveError ? 'error' : undefined, title: saveError || undefined }, saveError || (dirty ? t('common.unsaved') : '')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', disabled: !dirty || Boolean(s.busy), onClick: discard }, t('common.discard')),
            h(SaveButton, { t, busy: s.busy === 'setMerge' || s.busy === 'setWorkflow', disabled: Boolean(s.busy) || !dirty || mergeBlocked, onClick: save }))));
    }

    function SettingsIcon() {
      return WbIcons.wbIcon(h, 'settings', { attrs: { 'data-icon': 'settings-gear' } });
    }

    function FeatureTabs({ tab, onChange, t }) {
      const tabs = ['issues', 'weekly'];
      const choose = (event, key) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const index = tabs.indexOf(key);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
        onChange(tabs[next]);
        const list = event.currentTarget.parentElement;
        const button = list && list.querySelector('[id="lna-feature-' + tabs[next] + '"]');
        if (button) button.focus();
      };
      return h('div', { className: 'wb-tabs lna-feature-tabs', role: 'tablist', 'aria-label': t('feature.tabs') },
        tabs.map((key) => h('button', { key, id: 'lna-feature-' + key, type: 'button', className: 'wb-tab', role: 'tab', 'aria-selected': tab === key, 'aria-controls': 'lna-feature-panel-' + key, tabIndex: tab === key ? 0 : -1, onClick: () => onChange(key), onKeyDown: (event) => choose(event, key) }, t('feature.' + key))));
    }