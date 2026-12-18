    function createActions(store) {
      let watchers = 0;
      let timer = null;
      let follow = null;
      let inFlight = null;
      let disposed = false;
      let diagnosticTimer = null;
      let diagnosticPolling = false;
      let diagnosticActive = false;
      let diagnosticGeneration = 0;
      const stopDiagnosticPolling = () => { diagnosticGeneration += 1; diagnosticPolling = false; clearTimeout(diagnosticTimer); diagnosticTimer = null; };
      const pollDiagnostic = async () => {
        if (!diagnosticPolling || disposed) return;
        const generation = diagnosticGeneration;
        try {
          const r = await callApi({ op: 'diagnostic.view' });
          if (!diagnosticPolling || disposed || generation !== diagnosticGeneration) return;
          if (r.ok && r.report) store.set({ diagnostic: r.report });
        } catch { /* Progress reads never start a run. */ }
        if (diagnosticPolling && !disposed && generation === diagnosticGeneration) diagnosticTimer = setTimeout(pollDiagnostic, 250);
      };
      const applyState = (r) => {
        if (disposed) return;
        stateCache.write('state', r);
        store.set({ data: r, loadError: null });
        clearTimeout(follow);
        follow = null;
        // Host 报告这一轮还在进行：稍后再读，获取结束后及时回到空闲并显示上次/下次时间
        if (watchers > 0 && VM.pollView(r, Date.now()).running) follow = setTimeout(load, FOLLOW_MS);
      };
      const load = async () => {
        if (inFlight) return inFlight;
        inFlight = (async () => {
          try {
            const r = await callApi({ op: 'state' });
            if (r.ok) applyState(r);
            else store.set({ loadError: (r.error && (r.error.code === 'timeout' ? 'timeout' : r.error.message)) || 'error' });
          } catch (e) {
            store.set({ loadError: e.message || String(e) });
          } finally {
            inFlight = null;
          }
        })();
        return inFlight;
      };
      const setError = (field, message) => store.set((st) => ({ errors: { ...st.errors, [field]: message } }));
      const mutate = async (body, errorField) => {
        store.set((st) => ({ busy: body.op, errors: { ...st.errors, [errorField]: null } }));
        try {
          const r = await callApi(body);
          if (r.ok) {
            store.set({ busy: null });
            applyState(r);
            return true;
          }
          store.set({ busy: null });
          setError(errorField, (r.error && (r.error.code === 'timeout' ? 'timeout' : r.error.message)) || 'error');
          return false;
        } catch (e) {
          store.set({ busy: null });
          setError(errorField, e.message || String(e));
          return false;
        }
      };
      const submitCreate = async (body) => {
        store.set((st) => ({ busy: body.op, errors: { ...st.errors, create: null } }));
        try {
          const r = await callApi(body);
          store.set({ busy: null });
          if (r.ok) {
            if (r.state) applyState(r.state);
            return r;
          }
          setError('create', (r.error && (r.error.code === 'timeout' ? 'timeout' : r.error.message)) || 'error');
          return { ok: false };
        } catch (e) {
          store.set({ busy: null });
          setError('create', e.message || String(e));
          return { ok: false };
        }
      };
      const stopWatching = () => {
        clearInterval(timer);
        clearTimeout(follow);
        timer = null;
        follow = null;
        window.removeEventListener('focus', load);
        document.removeEventListener('visibilitychange', onVisible);
      };
      const onVisible = () => { if (document.visibilityState === 'visible') load(); };
      return {
        load,
        watch() {
          if (disposed) return () => {};
          watchers += 1;
          if (watchers === 1) {
            load();
            // 页面打开时刷新状态与项目目录（低频，不计入轮询预算）
            this.loadWorkflow(true);
            this.loadModels();
            timer = setInterval(load, REFRESH_MS);
            window.addEventListener('focus', load);
            document.addEventListener('visibilitychange', onVisible);
          }
          let active = true;
          return () => {
            if (!active) return;
            active = false;
            watchers = Math.max(0, watchers - 1);
            if (watchers === 0) stopWatching();
          };
        },
        configure: (clientId, clientSecret) => mutate({ op: 'configure', clientId, clientSecret }, 'auth'),
        clear: () => mutate({ op: 'clear' }, 'auth'),
        resumeAuth: () => mutate({ op: 'resumeAuth' }, 'auth'),
        stopDiagnosticPolling,
        clearDiagnostic: () => store.set((st) => ({ diagnostic: null, errors: { ...st.errors, diagnose: null } })),
        // 连接诊断：会在 Linear 创建并清理一个临时 issue；结果只含步骤状态与脱敏信息
        async diagnose(teamId) {
          if (diagnosticActive || disposed) return;
          diagnosticActive = true;
          diagnosticPolling = true;
          diagnosticTimer = setTimeout(pollDiagnostic, 0);
          store.set((st) => ({ busy: 'diagnose', diagnostic: null, errors: { ...st.errors, diagnose: null } }));
          try {
            const r = await callApi({ op: 'diagnose', teamId });
            if (disposed) return;
            store.set({ busy: null });
            if (r.ok) store.set({ diagnostic: r.report });
            else setError('diagnose', (r.error && (r.error.code === 'timeout' ? 'timeout' : r.error.message)) || 'error');
          } catch (e) {
            if (disposed) return;
            store.set({ busy: null });
            setError('diagnose', e.message || String(e));
          } finally {
            diagnosticActive = false;
            stopDiagnosticPolling();
          }
        },
        setOwner: (apiKey) => mutate({ op: 'setOwner', apiKey }, 'owner'),
        clearOwner: () => mutate({ op: 'clearOwner' }, 'owner'),
        setProject: (key, cwd, previousKey) => mutate({ op: 'setProject', key, cwd, previousKey }, 'project'),
        focusProject: (key) => store.set({ focusProject: key }),
        saveWeekly: (settings) => mutate({ op: 'setWeekly', settings }, 'weekly'),
        setWeeklyProject: (project, enabled) => mutate({ op: 'setWeeklyProject', project, enabled }, 'weeklyProject'),
        clearCreateError: () => setError('create', null),
        async loadCreateMeta(refresh) {
          store.set({ createMetaError: null });
          try {
            const r = await callApi({ op: 'createMeta', refresh: refresh === true });
            if (r.ok) store.set({ createMeta: r, createMetaError: null });
            else store.set({ createMetaError: (r.error && r.error.message) || 'error' });
          } catch (e) {
            store.set({ createMetaError: e.message || String(e) });
          }
        },
        // 创建 issue / 添加工作区：成功时结果里带最新状态；失败时错误显示在对话框里（不关闭，保留已填内容）
        createIssue: (input) => submitCreate({ op: 'createIssue', ...input }),
        async addWorkspace(input) {
          const r = await submitCreate({ op: 'addWorkspace', ...input });
          if (r.ok) {
            this.loadCreateMeta(true);
            this.loadWorkflow(false);
          }
          return r;
        },
        saveModels: (models) => mutate({ op: 'setModels', models }, 'models'),
        async loadModels() {
          try {
            const r = await callApi({ op: 'getModels' });
            if (r.ok) store.set((st) => ({ modelsView: r.models, errors: { ...st.errors, models: null } }));
            else setError('models', (r.error && (r.error.code === 'timeout' ? 'timeout' : r.error.message)) || 'error');
          } catch (e) {
            setError('models', e.message || String(e));
          }
        },
        async weeklyRun(project) {
          store.set((st) => ({ weeklyRun: project, errors: { ...st.errors, weeklyRun: null } }));
          try {
            const r = await callApi({ op: 'weeklyRun', project });
            if (r.ok) applyState(r);
            else setError('weeklyRun', (r.error && (['timeout', 'global-model-unavailable'].includes(r.error.code) ? r.error.code : r.error.message)) || 'error');
          } catch (e) {
            setError('weeklyRun', e.message || String(e));
          } finally {
            store.set({ weeklyRun: null });
          }
        },
        setDirty: (field, dirty) => {
          const cur = store.get().dirty || {};
          if (Boolean(cur[field]) !== Boolean(dirty)) store.set({ dirty: { ...cur, [field]: Boolean(dirty) } });
        },
        async loadWorkflow(refresh) {
          store.set({ workflowLoading: true });
          try {
            const r = await callApi({ op: 'workflow', refresh: refresh === true });
            if (r.ok) store.set((st) => ({ workflow: r, errors: { ...st.errors, workflow: null } }));
            else setError('workflow', (r.error && r.error.message) || 'error');
          } catch (e) {
            setError('workflow', e.message || String(e));
          } finally {
            store.set({ workflowLoading: false });
          }
        },
        async saveWorkflow(teamId, workflow) {
          store.set((st) => ({ busy: 'setWorkflow', errors: { ...st.errors, workflow: null } }));
          try {
            const r = await callApi({ op: 'setWorkflow', teamId, workflow });
            if (r.ok) store.set({ workflow: r });
            else setError('workflow', (r.error && r.error.message) || 'error');
            return Boolean(r.ok);
          } finally {
            store.set({ busy: null });
          }
        },
        async saveMerge(merge) {
          store.set((st) => ({ busy: 'setMerge', errors: { ...st.errors, merge: null } }));
          try {
            const r = await callApi({ op: 'setMerge', merge });
            if (r.ok) store.set({ workflow: r });
            else setError('merge', (r.error && r.error.message) || 'error');
          } finally {
            store.set({ busy: null });
          }
        },
        async resetWorkflow(teamId) {
          store.set((st) => ({ busy: 'resetWorkflow', errors: { ...st.errors, workflow: null } }));
          try {
            const r = await callApi({ op: 'resetWorkflow', teamId });
            if (r.ok) store.set({ workflow: r });
            else setError('workflow', (r.error && r.error.message) || 'error');
          } finally {
            store.set({ busy: null });
          }
        },
        async refresh() {
          store.set((st) => ({ refreshing: true, errors: { ...st.errors, refresh: null } }));
          try {
            const r = await callApi({ op: 'refresh' });
            if (r.ok) applyState(r);
            else setError('refresh', (r.error && r.error.message) || 'error');
          } finally {
            store.set({ refreshing: false });
          }
        },
        stop() {
          disposed = true;
          stopDiagnosticPolling();
          watchers = 0;
          stopWatching();
        },
      };
    }