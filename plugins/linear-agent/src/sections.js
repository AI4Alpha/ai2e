    function CredentialForm({ t, fields, busy, onSubmit, onCancel, autoFocus }) {
      const [values, setValues] = useState({});
      const [touched, setTouched] = useState({});
      const lang = uiLang(t);
      const rules = {};
      for (const f of fields) rules[f.name] = { type: 'text', required: true };
      const errors = WbValidate.validateAll(values, rules);
      const ready = Object.keys(errors).length === 0;
      const touch = (name) => setTouched((cur) => (cur[name] ? cur : { ...cur, [name]: true }));
      return h('form', {
        className: 'lna-form', 'data-single': fields.length === 1 ? 'true' : undefined,
        onSubmit: async (e) => {
          e.preventDefault();
          if (!ready) return;
          if (await onSubmit(values)) { setValues({}); setTouched({}); }
        },
      },
      fields.map((f, i) => {
        const message = touched[f.name] ? WbValidate.validateMessage(errors[f.name], lang) : '';
        return h('label', { key: f.name, className: 'wb-field' }, h('span', { className: 'wb-field-label' }, f.label),
          h('input', {
            className: 'wb-input', type: f.secret ? 'password' : 'text', value: values[f.name] || '', autoFocus: Boolean(autoFocus && i === 0), autoComplete: f.secret ? 'new-password' : 'off', spellCheck: false,
            'aria-invalid': message ? 'true' : undefined,
            onChange: (e) => { setValues({ ...values, [f.name]: e.target.value }); touch(f.name); },
            onBlur: () => touch(f.name),
          }),
          h('span', { className: 'wb-setting-err' }, message));
      }),
      h('div', { className: 'lna-conn-actions' },
        h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: busy || !ready }, t('form.save')),
        onCancel ? h('button', { type: 'button', className: 'wb-btn', onClick: onCancel }, t('form.cancel')) : null));
    }

    const DIAG_STEPS = ['create', 'cleanup'];
    const DIAG_TONE = { passed: 'ok', failed: 'error', running: 'muted', untested: 'muted' };

    /** 连接诊断（A4A-2280）：点击前列出步骤并确认；运行时不可关闭；结果逐步显示，残留的临时 issue 给出编号和链接。 */
    function DiagnosticDialog({ s, t, actions, onClose }) {
      const meta = s.createMeta;
      const [teamId, setTeamId] = useState('');
      const busy = s.busy === 'diagnose';
      const report = s.diagnostic || null;
      useEffect(() => { actions.clearDiagnostic(); actions.loadCreateMeta(false); return actions.stopDiagnosticPolling; }, []);
      const teams = meta ? meta.teams : [];
      const chosen = teamId || (teams.length === 1 ? teams[0].id : '');
      const owner = s.data.owner && s.data.owner.user ? (s.data.owner.user.displayName || s.data.owner.user.name) : '';
      const residual = report && report.cleanup && report.cleanup.residual && report.issue ? report.issue : null;
      return h(Dialog, { t, title: t('diag.title'), onClose, busy },
        h('div', { className: 'lna-dlg-form' },
          !report ? h(React.Fragment, null,
            h(MetaGate, { s, t, actions }),
            h('ol', { className: 'lna-diag-plan' }, DIAG_STEPS.map((k) => h('li', { key: k }, t('diag.plan.' + k)))),
            meta && teams.length > 1 ? h(Field, { label: t('create.team') }, h(Select, { t, options: teams.map((x) => ({ value: x.id, label: x.name, sub: x.key })), value: chosen || null, onChange: setTeamId, label: t('create.team'), placeholder: t('create.select.team') })) : null,
            owner ? h('div', { className: 'lna-form-note lna-muted' }, t('diag.assign', { owner })) : null)
            : h('div', { className: 'lna-diag-rows' }, DIAG_STEPS.map((k) => {
              const st = report.steps[k];
              return h('div', { key: k, className: 'lna-diag-row' },
                h(StateLabel, { tone: DIAG_TONE[st.status], running: st.status === 'running' }, t('diag.step.' + k)),
                h('span', { className: 'lna-diag-status' }, t('diag.status.' + st.status)),
                st.message ? h('div', { className: 'lna-diag-msg' }, st.message) : null);
            })),
          residual ? h('div', { className: 'lna-form-note lna-error', role: 'alert' }, t('diag.residual', { id: residual.identifier || residual.id }), residual.url ? h('span', null, ' · ', h('a', { className: 'lna-link', href: residual.url, target: '_blank', rel: 'noreferrer' }, t('create.open'))) : null) : null,
          h('div', { className: 'lna-form-note lna-error', role: 'alert' }, s.errors.diagnose || ''),
          h('div', { className: 'lna-dialog-foot' },
            h('button', { type: 'button', className: 'wb-btn', disabled: busy, onClick: onClose }, t('dialog.close')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-primary', disabled: busy || !meta || !chosen, onClick: () => actions.diagnose(chosen) }, busy ? t('diag.running') : report ? t('diag.rerun') : t('diag.start')))));
    }

    function AppRow({ s, t, actions, autoFocus }) {
      const view = VM.authView(s.data.auth);
      const [editing, setEditing] = useState(false);
      const [diagOpen, setDiagOpen] = useState(false);
      const ownerOk = Boolean(s.data.owner && s.data.owner.status === 'configured');
      const showForm = view.showForm || editing;
      return h('div', { className: 'wb-setting-row', 'data-row': 'app', 'data-invalid': s.errors.auth ? 'true' : 'false' },
        h('div', { className: 'wb-setting-label' }, t('auth.row'), h(Tip, { text: t('auth.hint') })),
        h('div', { className: 'wb-setting-control' },
          h('div', { className: 'lna-conn-main' },
            h(StateLabel, { tone: view.tone, title: t(view.labelKey) }, view.status === 'authorized' && view.appName ? view.appName : t(view.labelKey)),
            view.clientIdTail ? h('span', { className: 'lna-meta' }, t('auth.clientId', { tail: view.clientIdTail })) : null,
            view.status === 'authorized' && view.renewAt ? h('span', { className: 'lna-meta', title: VM.formatTime(view.expiresAt) || undefined }, t('auth.renew', { time: VM.formatTime(view.renewAt) })) : null,
            view.status === 'unauthorized' && view.reason ? h('span', { className: 'lna-meta lna-error' }, t('auth.paused', { reason: view.reason })) : null),
          showForm ? h(CredentialForm, {
            t, busy: Boolean(s.busy), autoFocus: autoFocus || editing,
            fields: [{ name: 'clientId', label: t('form.clientId') }, { name: 'clientSecret', label: t('form.secret'), secret: true }],
            onSubmit: async (v) => { const ok = await actions.configure(v.clientId || '', v.clientSecret || ''); if (ok) setEditing(false); return ok; },
            onCancel: editing && !view.showForm ? () => setEditing(false) : null,
          }) : null,
          h('span', { className: 'wb-setting-err', role: 'alert' }, s.errors.auth || '')),
        h('div', { className: 'wb-setting-side' },
          view.canResume ? h('button', { type: 'button', className: 'wb-btn', disabled: Boolean(s.busy), onClick: actions.resumeAuth }, t('auth.resume')) : null,
          view.status !== 'unconfigured' ? h(Menu, { t, items: [
            view.status === 'authorized' && ownerOk ? { key: 'diagnose', label: t('diag.run'), onSelect: () => setDiagOpen(true) } : null,
            !showForm ? { key: 'change', label: t('auth.change'), onSelect: () => setEditing(true) } : null,
            { key: 'remove', label: t('auth.remove'), danger: true, onSelect: actions.clear },
          ] }) : null),
        diagOpen ? h(DiagnosticDialog, { s, t, actions, onClose: () => setDiagOpen(false) }) : null);
    }

    function OwnerRow({ s, t, actions, autoFocus }) {
      const view = VM.ownerView(s.data.owner);
      const [editing, setEditing] = useState(false);
      const showForm = view.showForm || editing;
      return h('div', { className: 'wb-setting-row', 'data-row': 'owner', 'data-invalid': s.errors.owner ? 'true' : 'false' },
        h('div', { className: 'wb-setting-label' }, t('owner.row'), h(Tip, { text: t('owner.hint') })),
        h('div', { className: 'wb-setting-control' },
          h('div', { className: 'lna-conn-main' },
            h(StateLabel, { tone: view.tone }, view.status === 'configured' && view.name ? view.name : t(view.labelKey)),
            view.email ? h('span', { className: 'lna-meta' }, view.email) : null,
            view.status === 'invalid' && view.reason ? h('span', { className: 'lna-meta lna-error' }, view.reason) : null),
          showForm ? h(CredentialForm, {
            t, busy: Boolean(s.busy), autoFocus: autoFocus || editing,
            fields: [{ name: 'apiKey', label: t('form.apiKey'), secret: true }],
            onSubmit: async (v) => { const ok = await actions.setOwner(v.apiKey || ''); if (ok) setEditing(false); return ok; },
            onCancel: editing && !view.showForm ? () => setEditing(false) : null,
          }) : null,
          h('span', { className: 'wb-setting-err', role: 'alert' }, s.errors.owner || '')),
        h('div', { className: 'wb-setting-side' },
          view.status !== 'unconfigured' ? h(Menu, { t, items: [
            !showForm ? { key: 'change', label: t('owner.change'), onSelect: () => setEditing(true) } : null,
            { key: 'remove', label: t('owner.remove'), danger: true, onSelect: actions.clearOwner },
          ] }) : null));
    }

    function ProjectEditRow({ t, s, initial, colSpan, onSave, onCancel }) {
      const catalog = s.workflow && Array.isArray(s.workflow.projects) ? s.workflow.projects : null;
      const workspaces = Array.isArray(s.data.workspaces) ? s.data.workspaces : null;
      const [key, setKey] = useState(initial.projectId || initial.key || '');
      const [cwd, setCwd] = useState(initial.cwd || '');
      const projectOpts = catalog ? VM.projectOptions(catalog, s.data.projects, initial.projectId || initial.key).map((p) => ({ value: p.id, label: p.name })) : null;
      if (projectOpts && key && !projectOpts.some((p) => p.value === key)) projectOpts.push({ value: key, label: initial.name || key });
      return h('tr', { 'data-editing': 'true' },
        h('td', { colSpan, className: 'lna-cell-ctrl' },
          h('form', { className: 'lna-edit', onSubmit: (e) => { e.preventDefault(); onSave(key.trim(), cwd.trim()); } },
            // Linear 项目：从 Linear 项目列表选择（按 id 保存）；列表不可用时手填
            projectOpts
              ? h(Select, { t, options: projectOpts, value: key || null, onChange: setKey, label: t('projects.key'), placeholder: t('select.project'), autoFocus: !initial.key })
              : h('input', { className: 'wb-input', 'aria-label': t('projects.key'), placeholder: t('projects.keyPlaceholder'), value: key, autoFocus: !initial.key, onChange: (e) => setKey(e.target.value) }),
            // 本机工作目录：从 DSH 已打开的工作区选择；拿不到工作区列表时手填
            workspaces
              ? h(Select, { t, options: workspaceSelectOptions(t, workspaces, initial.cwd), value: cwd || null, onChange: setCwd, label: t('projects.cwd'), placeholder: t('select.workspace'), minWidth: 360, autoFocus: Boolean(initial.key) })
              : h('input', { className: 'wb-input lna-path', 'aria-label': t('projects.cwd'), placeholder: t('projects.cwdPlaceholder'), value: cwd, autoFocus: Boolean(initial.key), spellCheck: false, onChange: (e) => setCwd(e.target.value) }),
            h('div', { className: 'lna-conn-actions' },
              h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: Boolean(s.busy) || key.trim() === '' || cwd.trim() === '' }, t('projects.save')),
              h('button', { type: 'button', className: 'wb-btn', onClick: onCancel }, t('form.cancel'))))));
    }

    function ProjectsSection({ s, t, actions }) {
      const issues = s.data.issues || [];
      const workspaces = Array.isArray(s.data.workspaces) ? s.data.workspaces : null;
      const rows = VM.projectRows(s.data.projects, issues, workspaces);
      const showWaiting = rows.some((r) => r.waiting.length > 0);
      const colSpan = showWaiting ? 4 : 3;
      const [editing, setEditing] = useState(null);
      const [removing, setRemoving] = useState(null);
      useEffect(() => {
        if (!s.focusProject) return;
        setEditing(rows.some((r) => r.key === s.focusProject) ? s.focusProject : '+');
        actions.focusProject(null);
      }, [s.focusProject]);
      const save = async (row, key, cwd) => {
        const ok = await actions.setProject(key, cwd, row && row.key !== key ? row.key : undefined);
        if (ok) setEditing(null);
      };
      const adding = editing === '+';
      return h('section', { className: 'wb-setting-group', 'aria-label': t('section.projects') },
        h('h3', { className: 'wb-setting-title' },
          h('span', { className: 'lna-prefs-name' }, t('section.projects'), rows.length === 0 ? h(Tip, { text: t('projects.empty'), tone: 'warn' }) : null),
          h('span', { className: 'lna-prefs-actions' }, h('button', { type: 'button', className: 'wb-btn', disabled: adding, onClick: () => setEditing('+') }, t('projects.add')))),
        rows.length === 0 && !adding
          ? null
          : h('div', { className: 'lna-prefs-table' }, h('table', { className: 'wb-table lna-tbl' },
            h('thead', null, h('tr', null, h('th', { style: { width: '24%' } }, t('projects.key')), h('th', null, t('projects.cwd')), showWaiting ? h('th', { className: 'lna-opt', style: { width: 160 } }, t('projects.waiting')) : null, h('th', { style: { width: 144 } }))),
            h('tbody', null,
              rows.map((row) => editing === row.key
                ? h(ProjectEditRow, { key: row.key, t, s, colSpan, initial: row, onSave: (k, c) => save(row, k, c), onCancel: () => setEditing(null) })
                : h('tr', { key: row.key },
                  h('td', { title: row.projectId ? row.name + ' (' + row.projectId + ')' : row.name }, row.name),
                  h('td', { title: row.cwd || undefined, className: row.cwd ? undefined : 'lna-cell-ctrl' }, row.cwd
                    ? h('span', { className: 'lna-cwd' }, h('span', { className: 'lna-path' }, row.cwdLabel || row.cwd), row.open === false ? h('span', { className: 'wb-tag', title: t('projects.notOpenTitle') }, t('projects.notOpen')) : null)
                    : workspaces
                      ? h('span', { className: 'lna-cwd' }, h(Select, { t, options: workspaceSelectOptions(t, workspaces, null), value: null, warn: true, onChange: (path) => actions.setProject(row.key, path), label: t('projects.cwd') + ' · ' + row.name, placeholder: t('select.workspace'), minWidth: 360, disabled: Boolean(s.busy) }))
                      : h(StateLabel, { tone: 'warn' }, t('projects.missing'))),
                  showWaiting ? h('td', { className: 'lna-num lna-muted lna-opt', title: row.waiting.join(', ') || undefined }, row.waiting.join(', ')) : null,
                  h('td', null, h('div', { className: 'lna-cell-actions' },
                    row.fromConfig ? h('span', { className: 'wb-tag', title: t('projects.fromConfigTitle') }, t('projects.fromConfig')) : null,
                    h(IconButton, { tip: t('projects.edit'), 'aria-label': t('projects.edit') + ' · ' + row.name, onClick: () => setEditing(row.key) }, h(EditIcon)),
                    row.cwd ? h(IconButton, { className: 'lna-icon-danger', tip: t('weekly.removeWorkspace'), 'aria-label': t('weekly.removeWorkspace') + ' · ' + row.name, 'aria-haspopup': 'dialog', disabled: Boolean(s.busy), onClick: () => setRemoving(row) }, h(TrashIcon)) : null)))),
              adding ? h(ProjectEditRow, { key: '+', t, s, colSpan, initial: {}, onSave: (k, c) => save(null, k, c), onCancel: () => setEditing(null) }) : null))),
        removing ? h(RemoveWorkspaceDialog, { t, row: removing, onClose: () => setRemoving(null), onConfirm: () => { const key = removing.key; setRemoving(null); actions.setProject(key, ''); } }) : null,
        h('div', { className: 'lna-msg lna-error', role: 'status' }, s.errors.project || ''));
    }

    function SaveButton({ t, busy, disabled, onClick }) {
      const saving = useDelayedFlag(Boolean(busy));
      return h('button', { type: 'button', className: 'wb-btn wb-btn-primary', disabled: disabled || Boolean(busy), onClick }, saving ? t('common.saving') : t('wf.save'));
    }

    const MERGE_METHODS = ['squash', 'merge', 'rebase'];
    const MERGE_METHOD_RULE = { type: 'enum', required: true, options: MERGE_METHODS };

    /** 自动合并的草稿：跟随服务端配置，配置变化时丢弃旧草稿。 */
    function mergeDraftOf(merge, edit) {
      if (!merge) return null;
      const baseKey = JSON.stringify(merge);
      const base = { autoMerge: merge.autoMerge, method: merge.method, branches: merge.baseBranches.slice() };
      const cur = edit.key === baseKey && edit.value ? edit.value : base;
      return { baseKey, cur, dirty: JSON.stringify(cur) !== JSON.stringify(base) };
    }

    /** 自动合并：三项按 Host 规则一起校验，随底部保存条保存。 */
    function MergeSection({ s, t, actions, draft, tagIssue, onEdit, onTagIssue }) {
      const merge = s.workflow && s.workflow.merge;
      if (!merge || !draft) return null;
      const cur = draft.cur;
      const set = (patch) => onEdit({ key: draft.baseKey, value: { ...cur, ...patch } });
      const problem = VM.mergeProblem(cur);
      const methodMessage = WbValidate.validateMessage(WbValidate.validateField(cur.method, MERGE_METHOD_RULE), uiLang(t));
      const branchMessage = tagIssue || (problem ? t(problem) : '');
      const branchInvalid = cur.autoMerge && (Boolean(problem) || Boolean(tagIssue));
      return h('section', { className: 'wb-setting-group', 'aria-label': t('section.merge') },
        h('h3', { className: 'wb-setting-title' },
          h('span', { className: 'lna-prefs-name' }, t('section.merge')),
          h('span', { className: 'lna-prefs-actions' },
            merge.custom ? h(ConfirmButton, { label: t('merge.reset'), confirmLabel: t('confirm.reset'), disabled: Boolean(s.busy), onConfirm: () => actions.saveMerge(null) }) : null)),
        h('div', { className: 'wb-setting-row', 'data-field': 'autoMerge' },
          h('div', { className: 'wb-setting-label' }, t('merge.auto')),
          h('div', { className: 'wb-setting-control' }, h(Switch, { bare: true, checked: cur.autoMerge, label: t('merge.auto'), onChange: (v) => set({ autoMerge: v }) }))),
        h('div', { className: 'wb-setting-row', 'data-field': 'method', 'data-invalid': methodMessage ? 'true' : 'false' },
          h('div', { className: 'wb-setting-label' }, t('merge.method')),
          h('div', { className: 'wb-setting-control' },
            h(Segmented, { label: t('merge.method'), value: cur.method, disabled: !cur.autoMerge, onChange: (m) => set({ method: m }), options: MERGE_METHODS.map((m) => ({ value: m, label: t('merge.' + m) })) }),
            h('span', { className: 'wb-setting-err', role: 'status' }, methodMessage))),
        h('div', { className: 'wb-setting-row', 'data-field': 'branches', 'data-invalid': branchInvalid ? 'true' : 'false' },
          h('div', { className: 'wb-setting-label' }, t('merge.branches')),
          h('div', { className: 'wb-setting-control' },
            h(TagInput, { t, value: cur.branches, disabled: !cur.autoMerge, invalid: branchInvalid, label: t('merge.branches'), placeholder: t('merge.branchesPlaceholder'), onChange: (list) => set({ branches: list }), onIssue: onTagIssue }),
            h('span', { className: 'wb-setting-err', role: 'status' }, branchMessage))));
    }

    function globalModelUnavailable(models, catalog) {
      const route = models?.globalRoute;
      return !route || (catalog ? !ModelRoute.checkRoute(catalog, route).ok : models?.catalog?.ok === false);
    }

    /** 模型：显式跟随 Workbench 默认模型，或单独选择路线；周报未设置时仍沿用 Issue。选择即保存。 */
    function ModelsSection({ s, t, actions }) {
      const models = s.data.models;
      if (!models) return null;
      const catalog = s.modelsView ? s.modelsView.catalog : null;
      const busy = s.busy === 'setModels';
      const globalRoute = models.globalRoute ?? null;
      const followGlobal = {
        route: globalRoute,
        unavailable: globalModelUnavailable(models, catalog),
        labels: { follow: t('models.followGlobal'), unavailable: t('models.globalUnavailable') },
      };
      const labels = { provider: t('models.provider'), model: t('models.model'), level: t('models.level'), levelDefault: t('models.levelDefault'), levelNone: t('models.levelNone'), gone: t('models.gone') };
      const message = s.errors.models || (catalog && catalog.ok === false ? t('models.noCatalog') : '');
      return h('section', { className: 'wb-setting-group', 'aria-label': t('section.models') },
        h('h3', { className: 'wb-setting-title' }, h('span', { className: 'lna-prefs-name' }, t('section.models'))),
        VM.modelRows(models).map((row) =>
          h('div', { key: row.slot, className: 'wb-setting-row', 'data-slot': row.slot },
            h('div', { className: 'wb-setting-label' }, t('models.' + row.slot)),
            h('div', { className: 'wb-setting-control' }, h(ModelRouteField, {
              catalog, value: row.route, busy, followGlobal, labels: { ...labels, slot: t('models.' + row.slot) },
              onChange: (route) => actions.saveModels({ [row.slot]: route }),
            })),
            h('div', { className: 'wb-setting-side' },
              !row.route && row.required ? h(StateLabel, { tone: 'warn' }, t('models.unset')) : null,
              row.inherits ? h('span', { className: 'lna-meta' }, t('models.sameAsIssue')) : null,
              null))),
        h('div', { className: 'lna-msg' + (message ? ' lna-error' : ''), role: 'status' }, message));
    }

    /** 周报业务执行，不渲染调度表单或本机路径。表框与任务页相同：表头 32、行 44、每页 20 条。 */
    function WeeklyRuns({ s, t, actions, openSession }) {
      const weekly = s.data.weekly;
      const all = weekly && weekly.projects || [];
      const models = s.data.models;
      const choice = models?.weekly ?? models?.issue;
      const globalBlocked = ModelRoute.isGlobalModelChoice(choice) && globalModelUnavailable(models, s.modelsView?.catalog);
      const [page, setPage] = useState(1);
      const [removing, setRemoving] = useState(null);
      const paging = VM.paginate(all, page);
      useEffect(() => { if (paging.page !== page) setPage(paging.page); }, [paging.page, page]);
      const rows = paging.items;
      return h('section', { className: 'lna-section' },
        h('div', { className: 'lna-section-head' }, h('h2', { className: 'lna-h2 lna-count-summary' }, VM.itemCount(all.length, 'project'))),
        rows.length === 0 ? null : h('div', { className: 'wb-table-wrap lna-tbl-wrap' }, h('table', { className: 'wb-table lna-tbl lna-data' },
          h('thead', null, h('tr', null,
            h('th', { style: { width: '18%' } }, t('weekly.col.project')),
            // The path cell may shrink to nothing (it truncates), so the column needs its own share of the width.
            h('th', { className: 'lna-opt', style: { width: '34%' } }, t('weekly.col.workspace')),
            h('th', { style: { width: 220 } }, t('col.stage')),
            h('th', { className: 'lna-opt', style: { width: 132 } }, t('col.changed')),
            h('th', { className: 'lna-right', style: { width: 160 } }, t('weekly.col.actions')))),
          h('tbody', null, rows.map((row) => {
            const view = VM.weeklyRowView(row, weekly.nextAt);
            const detail = view.detail && view.detail.key === 'weekly.detail.next' ? t(view.detail.key, { time: view.detail.time }) : null;
            const existingUrl = view.detail && view.detail.key === 'weekly.detail.view' ? view.detail.url : null;
            const running = s.weeklyRun === row.key || row.status === 'running';
            const last = VM.formatTime(row.lastPublishedAt);
            const lastNode = last ? (row.lastUpdateUrl ? h('a', { className: 'lna-link', style: { fontWeight: 400 }, href: row.lastUpdateUrl, target: '_blank', rel: 'noreferrer', title: t('weekly.viewUpdate') }, last) : last) : t('poll.never');
            const auto = row.enabled !== false;
            return h('tr', { key: row.key },
              h('td', { title: row.name }, row.name, h('span', { className: 'lna-sub lna-narrow lna-num' }, last || t('poll.never'))),
              h('td', { className: 'lna-opt', title: row.cwd || undefined }, h('span', { className: 'lna-cwd' }, h('span', { className: 'lna-path' }, row.cwdLabel || row.cwd))),
              h('td', { title: detail || undefined }, h(StateLabel, { tone: view.tone }, t(view.labelKey)), detail ? h('span', { className: 'lna-sub' + (view.tone === 'error' ? ' lna-error' : ''), title: detail }, detail) : null,
                existingUrl ? h('a', { className: 'lna-sub lna-link', style: { fontWeight: 400 }, href: existingUrl, target: '_blank', rel: 'noreferrer' }, t('weekly.viewUpdate')) : null),
              h('td', { className: 'lna-muted lna-num lna-opt', title: VM.formatDateTime(row.lastPublishedAt) || undefined }, lastNode),
              h('td', null, h('div', { className: 'lna-cell-actions' },
                row.status === 'drafting' && row.sessionId && openSession ? h(IconButton, { tip: t('weekly.open'), 'aria-label': t('weekly.open'), onClick: () => openSession(row.sessionId) }, svg(16, [h('path', { key: 'a', d: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z' })])) : null,
                h(IconButton, { className: auto ? 'lna-icon-on' : '', 'aria-pressed': auto, tip: t(auto ? 'weekly.autoOn' : 'weekly.autoOff'), 'aria-label': t('weekly.switch', { name: row.name }), disabled: Boolean(s.busy), onClick: () => actions.setWeeklyProject(row.key, !auto) },
                  svg(16, [h('circle', { key: 'c', cx: 8, cy: 8.5, r: 5.5 }), h('path', { key: 'h', d: 'M8 5.5V8.5l2 1.5' }), auto ? null : h('path', { key: 'x', d: 'M2.5 2.5l11 11' })])),
                h(IconButton, { tip: t('weekly.runTitle'), 'aria-label': t('weekly.run') + ' · ' + row.name, 'aria-busy': running, disabled: Boolean(s.weeklyRun) || running, onClick: () => actions.weeklyRun(row.key) },
                  svg(16, [h('path', { key: 'p', d: 'M5 3.5l7 4.5-7 4.5z' })])),
                h(IconButton, { className: 'lna-icon-danger', tip: t('weekly.removeWorkspace'), 'aria-label': t('weekly.removeWorkspace') + ' · ' + row.name, 'aria-haspopup': 'dialog', disabled: Boolean(s.busy), onClick: () => setRemoving(row) }, h(TrashIcon)))));
          })))),
        h(Pager, { t, paging, onChange: setPage }),
        removing ? h(RemoveWorkspaceDialog, { t, row: removing, onClose: () => setRemoving(null), onConfirm: () => { const key = removing.key; setRemoving(null); actions.setProject(key, ''); } }) : null,
        h('div', { className: 'lna-msg lna-error', role: 'status' }, (globalBlocked || s.errors.weeklyRun === 'global-model-unavailable') ? t('models.globalUnavailable') : s.errors.weeklyRun ? t('weekly.status.failed') : s.errors.weeklyProject || ''));
    }

    const WF_EVENTS = ['start', 'completedNoPr', 'completedWithPr', 'prReady', 'prMerged', 'prNeedsChanges', 'needsHuman', 'ownerFeedback'];
    const WF_LISTS = ['activeStates', 'pausedStates', 'terminalStates'];

    /** 状态流转的草稿：跟随团队与服务端配置，两者变化时丢弃旧草稿；离开原生配置页时由 React 卸载丢弃。 */
    function workflowDraftOf(data, teamId, edit) {
      const teams = (data && data.teams) || [];
      const team = teams.find((x) => x.id === teamId) || teams[0] || null;
      const base = team ? VM.workflowDraft(team) : null;
      const baseKey = base ? JSON.stringify(base) + team.id : '';
      const current = edit.key === baseKey && edit.value ? edit.value : base;
      return { teams, team, baseKey, current, dirty: Boolean(base && current && JSON.stringify(current) !== JSON.stringify(base)) };
    }

    /** 状态流转：一个团队的整组映射是一份草稿，随底部保存条保存。 */
    function WorkflowSection({ s, t, actions, draft, onTeam, onDraft }) {
      const data = s.workflow;
      const { teams, team, current } = draft;
      const setDraft = (value) => onDraft({ key: draft.baseKey, value });
      const problemsOf = (field) => (team ? team.problems.filter((p) => p.field === field) : []);
      const listProblems = (key) => (team ? team[key].filter((r) => r.status !== 'ok').map((r) => ({ key: r.name || '?', label: t(r.status === 'missing' ? 'wf.missing' : 'wf.unresolved', { name: r.name || '?' }), title: t('wf.blocked') })) : []);
      const options = team ? stateSelectOptions(t, team.states) : [];
      const empty = current ? WF_EVENTS.filter((event) => !current.transitions[event]).length : 0;
      const loadError = data && data.error ? t('error.load', { message: data.error.message }) : null;
      const message = loadError || (empty > 0 ? t('wf.needsChoice', { n: empty }) : '');
      return h('section', { className: 'wb-setting-group', 'aria-label': t('section.workflow') },
        h('h3', { className: 'wb-setting-title' },
          h('span', { className: 'lna-prefs-name' }, teams.length > 0 && team ? (team.name || team.key) : t('section.workflow')),
          h('span', { className: 'lna-prefs-actions' },
            teams.length > 1 ? h(Segmented, { label: t('wf.team'), value: team ? team.id : null, onChange: onTeam, options: teams.map((x) => ({ value: x.id, label: x.key || x.name, title: x.name })) }) : null,
            h('button', { type: 'button', className: 'wb-icon-btn', disabled: Boolean(s.busy) || s.workflowLoading, 'aria-busy': Boolean(s.workflowLoading) || undefined, title: t('wf.refresh'), 'aria-label': t('wf.refresh'), onClick: () => actions.loadWorkflow(true) }, h(RefreshGlyph)),
            team && team.custom ? h(ConfirmButton, { label: t('wf.reset'), confirmLabel: t('confirm.reset'), disabled: Boolean(s.busy), onConfirm: () => actions.resetWorkflow(team.id) }) : null)),
        team && current ? WF_EVENTS.map((event) => {
          const id = current.transitions[event] || null;
          const probs = id ? [] : problemsOf('transitions.' + event);
          return h('div', { key: event, className: 'wb-setting-row', 'data-event': event, 'data-invalid': id ? 'false' : 'true' },
            h('div', { className: 'wb-setting-label' }, t('wf.event.' + event)),
            h('div', { className: 'wb-setting-control' }, h(Select, {
              t, options, value: id, label: t('wf.event.' + event), placeholder: t('select.state'), invalid: !id,
              fallback: probs.length > 0 ? h('span', { className: 'lna-sel-text lna-error', title: t('wf.blocked') }, t(probs[0].status === 'missing' ? 'wf.missing' : 'wf.unresolved', { name: probs[0].name || '?' })) : null,
              onChange: (v) => setDraft({ ...current, transitions: { ...current.transitions, [event]: v } }),
            })));
        }) : null,
        team && current ? WF_LISTS.map((key) => h('div', { key, className: 'wb-setting-row', 'data-list': key },
          h('div', { className: 'wb-setting-label' }, t('wf.list.' + key)),
          h('div', { className: 'wb-setting-control' }, h(Select, {
            t, options, value: current[key], multi: true, label: t('wf.list.' + key), placeholder: t('wf.none'), problems: listProblems(key),
            onChange: (ids) => setDraft({ ...current, [key]: ids }),
          })))) : null,
        h('div', { className: 'lna-msg' + (message ? ' lna-error' : ''), role: 'status' }, message || (team && team.problems.some((p) => p.event) ? t('wf.blocked') : '')));
    }

    /**
     * 任务页唯一的缺项告警：一行文字 + 一个精确的修复动作（为第一个缺工作区的项目选择工作区）；不占用列表位置，
     * 其余项目修好后依次出现。缺 Linear 项目的 issue 只在 Linear 里能修，只给出文字说明。工作区选择统一在原生插件设置。
     */
    function MissingBanner({ s, t, onGo }) {
      const alert = VM.missingAlert(s.data.projects, s.data.issues);
      if (!alert) return null;
      const idsText = (list) => list.ids.join(', ') + (list.total > list.ids.length ? t('missing.more', { n: list.total }) : '');
      const parts = [];
      if (alert.workspace) parts.push(t('missing.workspace', { name: alert.workspace.name, ids: idsText(alert.workspace) }) + (alert.workspace.moreProjects > 0 ? t('missing.moreProjects', { n: alert.workspace.moreProjects }) : ''));
      if (alert.noProject) parts.push(t('missing.noProjectOne', { ids: idsText(alert.noProject) }));
      const message = alert.ready ? t('missing.allReady') : parts.join('；');
      const target = alert.workspace;
      return h('div', { className: 'lna-alert', 'data-tone': alert.ready ? 'info' : 'warn', role: 'region', 'aria-label': t('missing.label') },
        h('div', { className: 'lna-alert-head' }, h(WarnIcon), h('span', { title: message }, message),
          target ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', title: t('missing.chooseFor', { name: target.name }), 'aria-label': t('missing.chooseFor', { name: target.name }), onClick: () => onGo(target.key) }, t('missing.choose')) : null));
    }

    /** 分页：共 N 个、上一页 / 页码 / 下一页；只有一页时不显示。 */
    function Pager({ t, paging, onChange }) {
      if (paging.pageCount <= 1) return null;
      const go = (n) => onChange(Math.min(Math.max(1, n), paging.pageCount));
      return h('nav', { className: 'lna-pager', 'aria-label': t('pager.label') },
        h('span', { className: 'lna-pager-total' }, t('pager.total', { n: paging.total })),
        h('button', { type: 'button', className: 'wb-btn wb-btn-ghost wb-btn-sm', disabled: paging.page <= 1, onClick: () => go(paging.page - 1) }, t('pager.prev')),
        VM.pageButtons(paging.page, paging.pageCount).map((n, i) => (n === 'gap'
          ? h('span', { key: 'gap' + i, className: 'lna-pager-gap', 'aria-hidden': true }, '…')
          : h('button', { key: n, type: 'button', className: 'wb-btn wb-btn-ghost wb-btn-sm lna-pager-num', 'aria-current': n === paging.page ? 'page' : undefined, 'aria-label': t('pager.page', { n }), onClick: () => go(n) }, String(n)))),
        h('button', { type: 'button', className: 'wb-btn wb-btn-ghost wb-btn-sm', disabled: paging.page >= paging.pageCount, onClick: () => go(paging.page + 1) }, t('pager.next')));
    }

    function IssuesSection({ s, t, openSession, now, store }) {
      // 筛选、排序和「阶段」列用同一份工作区就绪投影；切换不重新请求。
      const visible = VM.visibleIssues(s.data.issues, now, s.data.hideDoneAfterMs).map((issue) =>
        issue.phase === 'waiting-project' ? { ...issue, projectReady: VM.projectReady(issue, s.data.projects) } : issue);
      // 筛选与页码放在插件级 store：切到周报或打开原会话再返回时保持
      const filter = s.issueFilter || 'all';
      const page = s.issuePage || 1;
      const setFilter = (value) => store.set({ issueFilter: value });
      const setPage = (n) => store.set({ issuePage: n });
      const matching = filter === 'attention' ? visible.filter(VM.isAttention) : visible;
      const paging = VM.paginate(VM.sortIssues(matching), page);
      const changeFilter = (next) => {
        if (next === filter) return;
        setFilter(next);
        setPage(1);
      };
      // 数据刷新后保持当前页；页码越界时回到最后一页
      useEffect(() => { if (paging.page !== page) setPage(paging.page); }, [paging.page, page]);
      const issues = paging.items;
      return h('section', { className: 'lna-section' },
        h('div', { className: 'lna-section-head' },
          h('h2', { className: 'lna-h2 lna-count-summary' }, filter === 'all'
            ? VM.itemCount(visible.length, 'issue') : t('issue.filter.count', { n: matching.length, total: visible.length })),
          h(Segmented, { label: t('issue.filter.label'), value: filter, onChange: changeFilter, large: true,
            options: ['all', 'attention'].map((value) => ({ value, label: t('issue.filter.' + value) })) })),
        issues.length === 0 ? null : h('div', { className: 'wb-table-wrap lna-tbl-wrap' }, h('table', { className: 'wb-table lna-tbl lna-data' },
          // 列宽写在表头（table-layout:fixed 取第一行）；窄容器隐藏项目与最近变化两列，改放进标题下的小字
          h('thead', null, h('tr', null,
            h('th', { style: { width: 96 } }, t('col.issue')), h('th', null, t('col.title')), h('th', { style: { width: 216 } }, t('col.stage')),
            h('th', { className: 'lna-opt', style: { width: 140 } }, t('col.project')), h('th', { className: 'lna-opt', style: { width: 112 } }, t('col.changed')),
            h('th', { className: 'lna-right', style: { width: 112 } }, t('col.session')))),
          h('tbody', null, issues.map((issue) => {
            const work = VM.workView(issue);
            const attention = VM.isAttention(issue);
            const detail = issue.error ? null : work.detail ? t(work.detail.key, { n: work.detail.n, name: work.detail.name }) : null;
            const stage = [issue.stateName, detail].filter(Boolean).join(' · ');
            const canOpen = Boolean(issue.sessionId && openSession);
            const warnBadge = work.kind === 'needs-dir' || work.kind === 'no-project';
            const change = VM.changeView(issue);
            const changed = timeText(t, VM.relativeTime(change.at, now));
            const changedTitle = [VM.formatDateTime(change.at), change.deliveredAt ? t('issue.delivered', { time: VM.formatTime(change.deliveredAt) }) : null].filter(Boolean).join('\n');
            const narrow = [issue.projectName, changed].filter(Boolean).join(' · ');
            return h('tr', { key: issue.issueId, 'data-dim': VM.isOthers(issue) ? 'true' : undefined, 'data-attention': attention ? 'true' : undefined, 'data-tone': attention ? work.tone : undefined },
              h('td', null, issue.url ? h('a', { className: 'lna-link', href: issue.url, target: '_blank', rel: 'noreferrer', title: t('issue.openLinear') }, issue.identifier) : issue.identifier),
              // 标题点击保留为鼠标捷径（键盘走「对话」列的按钮），不再重复占一个 Tab 停靠点
              h('td', { title: issue.title },
                canOpen ? h('button', { type: 'button', className: 'lna-title', tabIndex: -1, title: t('issue.openSession'), onClick: () => openSession(issue.sessionId) }, issue.title)
                  : issue.url ? h('a', { className: 'lna-title', tabIndex: -1, href: issue.url, target: '_blank', rel: 'noreferrer', title: t('issue.openLinear') }, issue.title) : issue.title,
                issue.error ? h('span', { className: 'lna-sub lna-error', title: t('work.error') }, t('work.error')) : narrow ? h('span', { className: 'lna-sub lna-narrow', title: narrow }, narrow) : null),
              h('td', { title: stage || undefined }, attention
                ? h(Badge, { tone: work.tone, title: warnBadge ? t(work.labelKey + '.title') : undefined }, t(work.labelKey))
                : h(StateLabel, { tone: work.tone }, t(work.labelKey)), stage ? h('span', { className: 'lna-sub', title: stage }, stage) : null),
              h('td', { className: 'lna-muted lna-opt', title: issue.projectName || undefined }, issue.projectName || ''),
              h('td', { className: 'lna-muted lna-num lna-opt', title: changedTitle || undefined }, changed),
              h('td', null, h('div', { className: 'lna-cell-actions' }, canOpen
                ? h('button', { type: 'button', className: 'wb-btn wb-btn-ghost wb-btn-sm', title: t('issue.openSession'), 'aria-label': t('issue.openSessionFor', { id: issue.identifier }), onClick: () => openSession(issue.sessionId) }, t('issue.openSession'))
                : null)));
          })))),
        h(Pager, { t, paging, onChange: setPage }));
    }

    /** 提示文字（错误、截断、导航失败）：设置页与任务页共用；错误保留已有列表，只改状态槽文字。 */
    function noticeNode(s, t, privateDetails) {
      const poll = VM.pollView(s.data, Date.now());
      if (!privateDetails && (s.loadError || s.errors.refresh || (poll.error && poll.mode === 'normal'))) return { error: true, node: h('span', { className: 'lna-error', title: t('error.task') }, t('error.task')) };
      if (s.loadError) return { error: true, node: h('span', { className: 'lna-error' }, t('error.load', { message: s.loadError === 'timeout' ? t('error.timeout') : s.loadError })) };
      if (s.errors.refresh) return { error: true, node: h('span', { className: 'lna-error' }, s.errors.refresh) };
      if (s.data && poll.error && poll.mode === 'normal') return { error: true, node: h('span', { className: 'lna-error' }, t('poll.error', { message: poll.error.message })) };
      if (s.data && poll.truncated) return { error: false, node: h('span', { className: 'lna-muted' }, t('poll.truncated')) };
      if (s.navigation) return { error: false, node: h('span', { className: 'lna-muted' }, s.navigation) };
      return { error: false, node: null };
    }

    function Notice({ s, t, privateDetails = false }) {
      return h('div', { className: 'lna-notice', role: 'status' }, noticeNode(s, t, privateDetails).node);
    }

    /**
     * 页头下固定 20 高的状态槽：提示（live region）+ 获取状态（退避恢复时间、未授权、已关闭）+ 数据时效。
     * 刷新与失败只改文字不改高度；失败时列表保留旧数据，时效写成「以下为 {time} 的数据」。无倒计时。
     */
    function StatusLine({ s, t }) {
      const poll = VM.pollView(s.data, Date.now());
      const notice = noticeNode(s, t, false);
      let tail = '';
      if (s.data) {
        if (poll.mode === 'disabled') tail = t('poll.disabled');
        else if (poll.mode === 'unauthorized') tail = t('poll.unauthorized');
        else if (poll.mode === 'no-owner') tail = t('poll.noOwner');
        else if (poll.mode === 'backoff') tail = t(poll.backoff.reason === 'rate-limited' ? 'poll.rateLimited' : 'poll.rateLow', { time: poll.backoff.until });
      }
      const fresh = VM.freshness(poll, notice.error);
      const updated = s.data ? (fresh.stale ? t('poll.stale', { time: fresh.time }) : t('poll.last', { time: fresh.time || t('poll.never') })) : '';
      return h('div', { className: 'lna-status' },
        h('div', { className: 'lna-notice', role: 'status' }, notice.node),
        tail ? h('span', { className: 'lna-poll', 'data-mode': poll.mode, title: tail }, tail) : null,
        updated ? h('span', { className: 'lna-poll lna-updated', 'data-stale': fresh.stale ? 'true' : undefined, title: updated }, updated) : null);
    }