window.__ModuleLoader__.load({
  id: '@dsh-local/environment-transfer',
  factory(require) {
    /*@@SETTINGS_ICONS@@*/
    const React = require('react');
    const h = React.createElement;
    /*@@WB_CSS@@*/
    const NS = 'environment-transfer';
    const API = 'api/environment-transfer/';
    const zh = {
      title: '环境迁移',
      tabExport: '导出', tabImport: '导入',
      loading: '正在读取本机环境…', loadFailed: '读取失败：{m}', retry: '重试', busy: '已有迁移任务在运行，请稍后。',
      plugins: '插件机状态', profile: 'Profile 配置', profileMeta: '{b} 个组合包 · {d} 个依赖 · {s}',
      localPlugins: '本地插件源码', localMeta: '{n} 个插件 · {s}',
      data: '插件数据', all: '全选', none: '全不选',
      workspaces: '工作区与对话', wsSessions: '对话 {n}', wsFiles: '文件 {s}', wsMissing: '目录不存在', wsBroad: '目录范围过大，不能打包文件',
      unassigned: '不属于任何工作区的对话', secretsSkipped: '{n} 个凭据文件不导出',
      excluded: '不导出的内容（{n}）',
      reason: { unreadable: '无法读取', secret: '秘密或凭据', identity: '本机身份', cache: '缓存', runtime: '运行时', telemetry: '遥测', log: '日志', lock: '锁文件', temporary: '临时文件', backup: '备份文件', noise: '系统文件', dependencies: '依赖目录', git: 'Git 数据', symlink: '符号链接', special: '非普通文件', 'too-large': '超过单文件上限', unreadable: '无法读取' },
      privacy: '迁移包会原样包含所选对话、工作区文件和插件数据，可能含私人信息。凭据文件已排除，但无法保证正文中没有敏感内容。',
      privacyAck: '我了解，并会妥善保管迁移包',
      estimate: '预计 {s}（压缩前）', doExport: '导出迁移包', exporting: '正在导出…',
      exported: '已导出 {name}（{s}）', saveTo: '文件位置', download: '下载', recent: '最近的迁移包',
      phase: { profile: '读取 profile', 'local-plugins': '打包本地插件', data: '打包插件数据', workspace: '打包工作区文件', sessions: '读取对话', finish: '写入清单', upload: '上传', extract: '解包校验', rollback: '写回滚包', files: '写入文件', workspaces: '登记工作区', install: '安装依赖' },
      choose: '选择迁移包', pathPlaceholder: '选择迁移包（.tar.gz）', read: '读取', uploading: '正在上传并校验…',
      from: '来源', createdAt: '导出时间', dshVersion: 'DSH 版本',
      rollbackPkg: '这是回滚包：会把 {n} 个文件恢复为导入前的内容。导入时新建的文件和对话不会删除。',
      mode: '方式', unpack: '解包到目录', existing: '使用本机已有源码', dir: '目录',
      depsDiff: '依赖：新增 {a}，移除 {r}，变更 {c}；组合包：新增 {ba}，移除 {br}',
      counts: '新增 {c} · 覆盖 {o} · 相同 {s} · 保留 {k}',
      register: '登记', target: '目标目录', files: '文件',
      sessions: '对话', sessionCounts: '新增 {c} · 已存在 {e} · 附件 {a}',
      overwriteData: '覆盖插件数据中已有的文件', overwriteWs: '覆盖工作区中已有的文件', install: '导入后在 profile 目录运行 pnpm install',
      blockers: '无法导入', warnings: '注意', overwrites: '将被覆盖的文件（{n}）',
      confirm: '导入前会把将被覆盖的文件备份为回滚包；导入完成后需要重启 DSH 才会生效。', confirmAck: '确认导入',
      doImport: '导入', importing: '正在导入…', discard: '放弃',
      importedOk: '导入完成，请重启 DSH。', importedPartial: '导入已完成，但有部分项目失败，请查看下方明细；重启 DSH 后生效。', importFailed: '导入中途失败：{m}',
      rollbackAt: '回滚包', createdList: '新建文件清单', installFailed: '依赖安装失败（{dir}），可在该目录手动运行：{cmd}',
      sessionsFailed: '{n} 个对话写入失败', restart: '重启 DSH 后，插件、插件数据和工作区登记才会生效。',
      recentRollbacks: '回滚包', useRollback: '导入此回滚包', none_: '无',
    };
    const en = {
      title: 'Environment transfer',
      tabExport: 'Export', tabImport: 'Import',
      loading: 'Reading this environment…', loadFailed: 'Failed: {m}', retry: 'Retry', busy: 'Another transfer is running.',
      plugins: 'Plugin state', profile: 'Profile', profileMeta: '{b} bundles · {d} dependencies · {s}',
      localPlugins: 'Local plugin sources', localMeta: '{n} plugins · {s}',
      data: 'Plugin data', all: 'All', none: 'None',
      workspaces: 'Workspaces and conversations', wsSessions: 'Conversations {n}', wsFiles: 'Files {s}', wsMissing: 'Directory missing', wsBroad: 'Directory too broad to pack',
      unassigned: 'Conversations outside workspaces', secretsSkipped: '{n} credential files skipped',
      excluded: 'Not exported ({n})',
      reason: { unreadable: 'Unreadable', secret: 'Secret', identity: 'Machine identity', cache: 'Cache', runtime: 'Runtime', telemetry: 'Telemetry', log: 'Log', lock: 'Lock', temporary: 'Temporary', backup: 'Backup', noise: 'System file', dependencies: 'Dependencies', git: 'Git data', symlink: 'Symlink', special: 'Special file', 'too-large': 'Too large', unreadable: 'Unreadable' },
      privacy: 'The package contains the selected conversations, workspace files and plugin data verbatim and may include private information. Credential files are excluded, but content cannot be guaranteed free of secrets.',
      privacyAck: 'I understand and will keep the package safe',
      estimate: 'About {s} before compression', doExport: 'Export package', exporting: 'Exporting…',
      exported: 'Exported {name} ({s})', saveTo: 'Location', download: 'Download', recent: 'Recent packages',
      phase: { profile: 'Profile', 'local-plugins': 'Local plugins', data: 'Plugin data', workspace: 'Workspace files', sessions: 'Conversations', finish: 'Manifest', upload: 'Upload', extract: 'Verify', rollback: 'Rollback package', files: 'Files', workspaces: 'Workspaces', install: 'Dependencies' },
      choose: 'Choose package', pathPlaceholder: 'Choose a package (.tar.gz)', read: 'Read', uploading: 'Uploading and verifying…',
      from: 'From', createdAt: 'Exported', dshVersion: 'DSH version',
      rollbackPkg: 'Rollback package: restores {n} files to their state before the import. Files and conversations created by the import are not deleted.',
      mode: 'Mode', unpack: 'Unpack to directory', existing: 'Use existing checkout', dir: 'Directory',
      depsDiff: 'Dependencies: +{a} −{r} ~{c}; bundles: +{ba} −{br}',
      counts: 'New {c} · overwrite {o} · same {s} · keep {k}',
      register: 'Register', target: 'Target', files: 'Files',
      sessions: 'Conversations', sessionCounts: 'New {c} · existing {e} · attachments {a}',
      overwriteData: 'Overwrite existing plugin data files', overwriteWs: 'Overwrite existing workspace files', install: 'Run pnpm install in the profile afterwards',
      blockers: 'Cannot import', warnings: 'Notes', overwrites: 'Files to overwrite ({n})',
      confirm: 'Files to be overwritten are saved to a rollback package first; restart DSH after the import.', confirmAck: 'Confirm import',
      doImport: 'Import', importing: 'Importing…', discard: 'Discard',
      importedOk: 'Import complete. Restart DSH.', importedPartial: 'Import finished with failures; see details. Restart DSH.', importFailed: 'Import stopped: {m}',
      rollbackAt: 'Rollback package', createdList: 'Created files list', installFailed: 'Dependency install failed ({dir}); run manually: {cmd}',
      sessionsFailed: '{n} conversations failed', restart: 'Plugins, plugin data and workspaces take effect after DSH restarts.',
      recentRollbacks: 'Rollback packages', useRollback: 'Import this rollback', none_: 'None',
    };
    /** 字典里的分组（阶段、排除原因）展开为 phase_x / reason_x 扁平词条。 */
    const flat = (d) => { const o = {}; for (const [k, v] of Object.entries(d)) { if (v && typeof v === 'object') for (const [k2, v2] of Object.entries(v)) o[k + '_' + k2] = v2; else o[k] = v; } return o; };
    const fill = (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? v[k] : ''));
    const size = (n) => (n == null ? '—' : n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB');
    const CSS = [
      // 骨架、复选框、折叠块来自 ui-kit（wb-settings / wb-check / wb-disclosure）；这里只在 .et 之下做微调。
      '.et{width:100%;max-width:760px;height:100%;min-height:0;min-width:0;box-sizing:border-box;overflow-wrap:anywhere;word-break:break-word;container-type:inline-size}',
      '.et *{box-sizing:border-box}.et>*,.et-body>*,.et-sec>*{min-width:0;max-width:100%}',
      '.et .et-body{gap:14px}',
      '.et h3{margin:0;font-size:14px;font-weight:600}.et h4{margin:0 0 6px;font-size:13px;font-weight:600}',
      '.et .wb-tabs{margin:0}',
      '.et-sec{display:flex;flex-direction:column;gap:0;padding:0;border:0}',
      '.et-sec>h4,.et-sec>.et-sechead{margin:0;padding:4px 0 10px;min-height:32px;box-sizing:border-box;font-size:14px;line-height:22px;font-weight:600;border-bottom:1px solid var(--dsw-alias-border-l1)}',
      '.et-sechead{display:flex;align-items:center;gap:8px}.et-sechead>h4{margin:0;font-size:14px;line-height:22px;font-weight:600}',
      '.et-sec>.et-row,.et-sec>.et-imp,.et-sec>.et-path{min-height:36px;padding:4px 0}.et-sec>.et-row+.et-row,.et-sec>.et-row+.et-path,.et-sec>.et-path+.et-path{border-top:1px solid var(--dsw-alias-border-l1)}',
      '.et-row>.et-meta:last-child{margin-left:auto;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.et-pick{padding:0!important}.et-pick .wb-input{cursor:pointer;text-overflow:ellipsis}',
      '.et-row{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}.et .wb-check{min-width:0;max-width:100%}',
      '.et-fail{min-height:120px;align-items:flex-start}',
      '.et-grow{flex:1 1 auto;min-width:0}.et-path{color:var(--dsw-alias-label-secondary);font-size:12px;overflow-wrap:anywhere}',
      '.et-meta{color:var(--dsw-alias-label-secondary);font-size:12px}.et-note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.et-ws{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px 12px;align-items:center}',
      '.et-imp{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 10px;align-items:center}',
      '.et .wb-input{min-width:0;width:100%;box-sizing:border-box}',
      '.et .et-ws{padding:6px 0}.et .et-ws>div:nth-child(3n+1){padding:8px 0}',
      '.et .wb-notice{display:block;margin:0;font-size:12px;line-height:18px;overflow-wrap:anywhere}',
      '.et .wb-notice[data-tone=ok]::before{background:var(--dsw-alias-state-success-primary,var(--dsw-alias-label-secondary))}',
      '.et-status{min-height:20px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.et .wb-disclosure>summary{font-size:12px}',
      '.et ul{margin:4px 0 0;padding-left:18px;font-size:12px;max-height:180px;overflow-y:auto;overflow-x:hidden}',
      '.et pre{margin:4px 0 0;font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:160px;overflow-y:auto;overflow-x:hidden}',
      '.et-skel{height:120px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover)}',
    ].join('');

    async function getJson(p) {
      const r = await fetch(API + p, { cache: 'no-store' });
      const b = await r.json().catch(() => ({ ok: false }));
      if (!b.ok) throw Object.assign(new Error((b.error && b.error.message) || 'HTTP ' + r.status), { code: b.error && b.error.code });
      return b;
    }
    async function postJson(p, body) {
      const r = await fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({ ok: false }));
      if (!b.ok && !b.blocked) throw Object.assign(new Error((b.error && b.error.message) || 'HTTP ' + r.status), { code: b.error && b.error.code });
      return b;
    }
    /** NDJSON：逐行进度，最后一行是结果。 */
    async function stream(p, init, onProgress) {
      const r = await fetch(API + p, init);
      const type = r.headers.get('content-type') || '';
      if (!type.includes('ndjson')) {
        const b = await r.json().catch(() => ({}));
        throw Object.assign(new Error((b.error && b.error.message) || 'HTTP ' + r.status), { code: b.error && b.error.code });
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let outcome = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          const msg = JSON.parse(line);
          if (msg.type === 'progress') onProgress && onProgress(msg); else if (msg.type === 'outcome') outcome = msg;
        }
        if (done) break;
      }
      if (!outcome) throw new Error('连接中断');
      if (!outcome.ok) throw Object.assign(new Error(outcome.error.message), { code: outcome.error.code });
      return outcome.value;
    }

    /** 延迟显示的占位：快速完成时不闪烁。 */
    function useDelayed(active, delay = 250) {
      const [show, setShow] = React.useState(false);
      React.useEffect(() => { if (!active) { setShow(false); return undefined; } const id = setTimeout(() => setShow(true), delay); return () => clearTimeout(id); }, [active, delay]);
      return show;
    }

    function Check({ checked, onChange, disabled, children }) {
      return h('label', { className: 'wb-check' }, h('input', { type: 'checkbox', checked: Boolean(checked), disabled, onChange: (e) => onChange(e.target.checked) }), children);
    }

    function progressText(t, p) {
      if (!p) return '';
      const label = (p.phase ? t('phase_' + p.phase) : '');
      const n = p.total ? ' ' + (p.phase === 'upload' ? size(p.done) + ' / ' + size(p.total) : p.done + ' / ' + p.total) : p.done ? ' ' + (p.phase === 'upload' ? size(p.done) : p.done) : '';
      return label + (p.detail ? '：' + p.detail : '') + n;
    }

    let inventoryCache = null;
    function ExportPanel({ t }) {
      const [inv, setInv] = React.useState(inventoryCache && inventoryCache.inv);
      const [err, setErr] = React.useState('');
      const [attempt, setAttempt] = React.useState(0);
      const [sel, setSel] = React.useState(inventoryCache && inventoryCache.sel);
      const [ack, setAck] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const [prog, setProg] = React.useState(null);
      const [done, setDone] = React.useState(null);
      const [recent, setRecent] = React.useState([]);
      const loading = !inv && !err;
      const showSkel = useDelayed(loading);
      React.useEffect(() => {
        let gone = false;
        setErr('');
        getJson('inventory').then((b) => {
          if (gone) return;
          const i = b.inventory;
          setInv(i);
          const ws = {};
          for (const w of i.workspaces) ws[w.id] = { sessions: w.sessions > 0, files: false };
          const fresh = { profile: i.profile.available, localPlugins: (i.profile.localGroups || []).length > 0, data: i.data.map((d) => d.id), workspaces: ws, unassignedSessions: false };
          setSel((old) => { const next = old || fresh; inventoryCache = { inv: i, sel: next }; return next; });
        }).catch((e) => { if (!gone) setErr(e.code === 'busy' ? t('busy') : fill(t('loadFailed'), { m: e.message })); });
        getJson('state').then((s) => { if (!gone) setRecent(s.exports || []); }).catch(() => {});
        return () => { gone = true; };
      }, [attempt, t]);
      if (err) return h('div', { className: 'et-row et-fail' }, h('span', { className: 'wb-notice et-grow', 'data-tone': 'error' }, err), h('button', { type: 'button', className: 'wb-btn', onClick: () => setAttempt((n) => n + 1) }, t('retry')));
      if (!inv || !sel) return showSkel ? h('div', { className: 'et-skel', 'aria-label': t('loading') }) : h('div', { style: { minHeight: 120 } });
      const set = (patch) => setSel((s) => ({ ...s, ...patch }));
      const setWs = (id, patch) => setSel((s) => ({ ...s, workspaces: { ...s.workspaces, [id]: { ...s.workspaces[id], ...patch } } }));
      const groups = inv.profile.localGroups || [];
      const localSize = groups.reduce((n, g) => n + (g.size || 0), 0);
      let estimate = 0;
      if (sel.profile) estimate += inv.profile.size || 0;
      if (sel.localPlugins) estimate += localSize;
      for (const d of inv.data) if (sel.data.includes(d.id)) estimate += d.size || 0;
      for (const w of inv.workspaces) { const s = sel.workspaces[w.id]; if (s && s.files) estimate += w.size; if (s && s.sessions) estimate += w.sessionBytes; }
      if (sel.unassignedSessions) estimate += inv.sessions.unassignedBytes || 0;
      const private_ = sel.data.length > 0 || sel.unassignedSessions || Object.values(sel.workspaces).some((w) => w.files || w.sessions);
      const any = sel.profile || sel.localPlugins || private_;
      const reasons = {};
      for (const e of inv.excluded) reasons[e.reason] = (reasons[e.reason] || 0) + 1;
      async function run() {
        setBusy(true); setDone(null); setErr(''); setProg(null);
        const selection = { ...sel, workspaces: Object.fromEntries(Object.entries(sel.workspaces).filter(([, v]) => v.files || v.sessions)) };
        try {
          const r = await stream('export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ selection, privacyAcknowledged: ack || !private_ }) }, setProg);
          setDone(r);
          getJson('state').then((s) => setRecent(s.exports || [])).catch(() => {});
        } catch (e) { setDone({ error: e.code === 'busy' ? t('busy') : e.message }); }
        finally { setBusy(false); setProg(null); }
      }
      return h(React.Fragment, null,
        h('div', { className: 'et-sec' },
          h('h4', null, t('plugins')),
          h('div', { className: 'et-row' }, h(Check, { checked: sel.profile, disabled: !inv.profile.available || busy, onChange: (v) => set({ profile: v }) }, t('profile')),
            inv.profile.available ? h('span', { className: 'et-meta' }, fill(t('profileMeta'), { b: inv.profile.bundles, d: inv.profile.dependencies, s: size(inv.profile.size) })) : null),
          groups.length ? h('div', { className: 'et-row' }, h(Check, { checked: sel.localPlugins, disabled: busy, onChange: (v) => set({ localPlugins: v }) }, t('localPlugins')),
            h('span', { className: 'et-meta' }, fill(t('localMeta'), { n: groups.reduce((n, g) => n + g.plugins.length, 0), s: size(localSize) }))) : null,
          groups.map((g) => h('div', { key: g.id, className: 'et-path', style: { paddingLeft: 22 } }, g.root + (g.git ? ' · ' + (g.git.branch || '') + '@' + String(g.git.commit || '').slice(0, 8) + (g.git.dirty ? ' *' : '') : '')))),
        h('div', { className: 'et-sec' },
          h('div', { className: 'et-sechead' }, h('h4', { className: 'et-grow' }, t('data')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-ghost', disabled: busy, onClick: () => set({ data: inv.data.map((d) => d.id) }) }, t('all')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-ghost', disabled: busy, onClick: () => set({ data: [] }) }, t('none'))),
          inv.data.map((d) => h('div', { key: d.id, className: 'et-row' },
            h(Check, { checked: sel.data.includes(d.id), disabled: busy, onChange: (v) => set({ data: v ? [...sel.data, d.id] : sel.data.filter((x) => x !== d.id) }) }, d.root === 'dsh' ? '~/.dsh/' + d.label : d.label),
            h('span', { className: 'et-meta' }, size(d.size))))),
        h('div', { className: 'et-sec' },
          h('h4', null, t('workspaces')),
          h('div', { className: 'et-ws' },
            inv.workspaces.map((w) => h(React.Fragment, { key: w.id },
              h('div', { style: { minWidth: 0 } }, h('div', null, w.title), h('div', { className: 'et-path' }, w.path + (w.git ? ' · ' + (w.git.branch || '') : '')),
                w.excludedSecrets.length ? h('div', { className: 'et-meta' }, fill(t('secretsSkipped'), { n: w.excludedSecrets.length })) : null),
              h(Check, { checked: sel.workspaces[w.id].sessions, disabled: busy || !inv.sessions.available || w.sessions === 0, onChange: (v) => setWs(w.id, { sessions: v }) }, fill(t('wsSessions'), { n: w.sessions })),
              !w.exists ? h('span', { className: 'et-meta' }, t('wsMissing')) : w.broad ? h('span', { className: 'et-meta' }, t('wsBroad'))
                : h(Check, { checked: sel.workspaces[w.id].files, disabled: busy, onChange: (v) => setWs(w.id, { files: v }) }, fill(t('wsFiles'), { s: size(w.size) })))),
            inv.sessions.available && inv.sessions.unassigned ? h(React.Fragment, null,
              h('div', null, t('unassigned')),
              h(Check, { checked: sel.unassignedSessions, disabled: busy, onChange: (v) => set({ unassignedSessions: v }) }, fill(t('wsSessions'), { n: inv.sessions.unassigned })),
              h('span', null)) : null)),
        inv.excluded.length ? h('details', { className: 'wb-disclosure' }, h('summary', null, fill(t('excluded'), { n: inv.excluded.length })),
          h('ul', null, Object.entries(reasons).map(([r, n]) => h('li', { key: r }, t('reason_' + r) + ' · ' + n)),
            inv.excluded.filter((e) => e.reason === 'secret').slice(0, 50).map((e) => h('li', { key: e.path, className: 'et-path' }, e.path)))) : null,
        private_ ? h('div', { className: 'wb-notice', 'data-tone': 'warn' }, t('privacy'), h('div', { className: 'et-row', style: { marginTop: 6 } }, h(Check, { checked: ack, disabled: busy, onChange: setAck }, t('privacyAck')))) : null,
        h('div', { className: 'et-row' },
          h('button', { type: 'button', className: 'wb-btn wb-btn-primary', disabled: busy || !any || (private_ && !ack), onClick: run }, busy ? t('exporting') : t('doExport')),
          h('span', { className: 'et-meta' }, fill(t('estimate'), { s: size(estimate) }))),
        h('div', { className: 'et-status', role: 'status', 'aria-live': 'polite' }, busy ? progressText(t, prog) : ''),
        done && done.error ? h('div', { className: 'wb-notice', 'data-tone': 'error' }, done.error) : null,
        done && !done.error ? h('div', { className: 'wb-notice', 'data-tone': 'ok' },
          h('div', null, fill(t('exported'), { name: done.name, s: size(done.size) })),
          h('div', { className: 'et-path' }, t('saveTo') + '：' + done.file),
          h('a', { className: 'wb-btn wb-btn-sm', style: { marginTop: 6, display: 'inline-flex' }, href: API + 'download?name=' + encodeURIComponent(done.name), download: done.name }, t('download'))) : null,
        recent.length ? h('details', { className: 'wb-disclosure' }, h('summary', null, t('recent')),
          h('ul', null, recent.map((f) => h('li', { key: f.name }, h('a', { href: API + 'download?name=' + encodeURIComponent(f.name), download: f.name }, f.name), ' · ' + size(f.size))))) : null);
    }

    function ImportPanel({ t }) {
      const [stage, setStage] = React.useState(null);
      const [options, setOptions] = React.useState(null);
      const [summary, setSummary] = React.useState(null);
      const [busy, setBusy] = React.useState('');
      const [prog, setProg] = React.useState(null);
      const [err, setErr] = React.useState('');
      const [pathInput, setPathInput] = React.useState('');
      const [ack, setAck] = React.useState(false);
      const [result, setResult] = React.useState(null);
      const [rollbacks, setRollbacks] = React.useState([]);
      const seq = React.useRef(0);
      const fileRef = React.useRef(null);
      React.useEffect(() => {
        let gone = false;
        getJson('state').then((s) => { if (!gone) setRollbacks(s.rollbacks || []); }).catch(() => {});
        return () => { gone = true; };
      }, [result]);
      function accept(r) {
        setStage(r); setOptions(r.options); setSummary(r.summary); setAck(false); setResult(null);
      }
      async function upload(file) {
        if (!file) return;
        setBusy('upload'); setErr(''); setResult(null); setProg(null); setPathInput(file.name);
        try { accept(await stream('upload', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }, setProg)); }
        catch (e) { setErr(e.code === 'busy' ? t('busy') : e.message); }
        finally { setBusy(''); setProg(null); if (fileRef.current) fileRef.current.value = ''; }
      }
      async function fromPath(p) {
        setBusy('upload'); setErr(''); setResult(null); setProg(null);
        try { accept(await stream('stage', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: p }) }, setProg)); }
        catch (e) { setErr(e.code === 'busy' ? t('busy') : e.message); }
        finally { setBusy(''); setProg(null); }
      }
      // 选项变化后重新计算预览（去抖），旧请求的结果丢弃。
      React.useEffect(() => {
        if (!stage || !options || stage.kind !== 'migration') return undefined;
        const my = ++seq.current;
        const id = setTimeout(() => {
          postJson('preview', { stageId: stage.stageId, options }).then((r) => { if (my === seq.current) setSummary(r.summary); }).catch((e) => { if (my === seq.current) setErr(e.message); });
        }, 400);
        return () => clearTimeout(id);
      }, [options]);
      async function runImport() {
        setBusy('apply'); setErr(''); setProg(null);
        try {
          const r = await stream('apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stageId: stage.stageId, options, confirm: true }) }, setProg);
          if (r.blocked) { setSummary(r.summary); return; }
          setResult(r.result);
          if (!r.result.failed) { setStage(null); setOptions(null); setSummary(null); }
        } catch (e) { setErr(e.code === 'busy' ? t('busy') : e.message); }
        finally { setBusy(''); setProg(null); }
      }
      async function discard() {
        if (stage) await postJson('discard', { stageId: stage.stageId }).catch(() => {});
        setStage(null); setOptions(null); setSummary(null); setErr('');
      }
      const setCat = (patch) => setOptions((o) => ({ ...o, categories: { ...o.categories, ...patch } }));
      const toggle = (list, id, on) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
      const picker = h('div', { className: 'et-sec' },
        h('input', { ref: fileRef, type: 'file', accept: '.gz,.tgz,application/gzip', style: { display: 'none' }, onChange: (e) => upload(e.target.files && e.target.files[0]) }),
        h('div', { className: 'et-row et-pick' },
          h('input', { className: 'wb-input et-grow', style: { width: 'auto', flex: '1 1 240px' }, readOnly: true, tabIndex: -1, value: pathInput, placeholder: t('pathPlaceholder'), 'aria-label': t('pathPlaceholder'), onClick: () => { if (!busy && fileRef.current) fileRef.current.click(); } }),
          h('button', { type: 'button', className: 'wb-btn wb-btn-primary', disabled: Boolean(busy), onClick: () => { if (fileRef.current) fileRef.current.click(); } }, t('choose'))),
        rollbacks.length ? h('details', { className: 'wb-disclosure' }, h('summary', null, t('recentRollbacks')),
          h('ul', null, rollbacks.map((f) => h('li', { key: f.name }, f.name + ' · ' + size(f.size) + ' ', h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-ghost', disabled: Boolean(busy), onClick: () => fromPath(f.file) }, t('useRollback')))))) : null);
      const status = h('div', { className: 'et-status', role: 'status', 'aria-live': 'polite' }, busy ? progressText(t, prog) || (busy === 'apply' ? t('importing') : t('uploading')) : '');
      const resultView = result ? h('div', { className: 'wb-notice', 'data-tone': result.failed ? 'error' : result.ok ? 'ok' : 'warn' },
        h('div', null, result.failed ? fill(t('importFailed'), { m: result.failed.message }) : result.ok ? t('importedOk') : t('importedPartial')),
        result.rollback ? h('div', { className: 'et-path' }, t('rollbackAt') + '：' + result.rollback.file) : null,
        result.rollback && result.rollback.created ? h('div', { className: 'et-path' }, t('createdList') + '：' + result.rollback.created) : null,
        result.sessions.failed.length ? h('div', null, fill(t('sessionsFailed'), { n: result.sessions.failed.length }), h('ul', null, result.sessions.failed.slice(0, 20).map((f) => h('li', { key: f.id }, f.id + '：' + f.message)))) : null,
        result.workspaces.failed.length ? h('ul', null, result.workspaces.failed.map((f) => h('li', { key: f.id }, f.id + '：' + f.message))) : null,
        result.install.filter((i) => !i.ok).map((i) => h('div', { key: i.dir }, fill(t('installFailed'), { dir: i.dir, cmd: i.command }), i.tail ? h('pre', null, i.tail) : null)),
        h('div', { style: { marginTop: 6, fontWeight: 600 } }, t('restart'))) : null;
      if (!stage || !summary) return h(React.Fragment, null, picker, status, err ? h('div', { className: 'wb-notice', 'data-tone': 'error' }, err) : null, resultView);
      const s = summary;
      const src = s.source || {};
      const header = h('div', { className: 'et-imp' },
        h('span', { className: 'et-meta' }, t('from')), h('span', null, (src.hostname || '') + ' · ' + (src.platform || '') + ' · ' + (src.home || '')),
        h('span', { className: 'et-meta' }, t('createdAt')), h('span', null, new Date(s.createdAt).toLocaleString()),
        src.dshVersion ? h('span', { className: 'et-meta' }, t('dshVersion')) : null, src.dshVersion ? h('span', null, src.dshVersion) : null);
      const blockers = s.blockers.length ? h('div', { className: 'wb-notice', 'data-tone': 'error' }, h('strong', null, t('blockers')), h('ul', null, s.blockers.map((b, i) => h('li', { key: i }, b)))) : null;
      const warnings = s.warnings.length ? h('div', { className: 'wb-notice', 'data-tone': 'warn' }, h('strong', null, t('warnings')), h('ul', null, s.warnings.map((b, i) => h('li', { key: i }, b)))) : null;
      const confirm = h(React.Fragment, null,
        h('div', { className: 'wb-notice', 'data-tone': 'warn' }, t('confirm'), h('div', { className: 'et-row', style: { marginTop: 6 } }, h(Check, { checked: ack, disabled: Boolean(busy), onChange: setAck }, t('confirmAck')))),
        h('div', { className: 'et-row' },
          h('button', { type: 'button', className: 'wb-btn wb-btn-primary', disabled: Boolean(busy) || !ack || s.blockers.length > 0, onClick: runImport }, busy === 'apply' ? t('importing') : t('doImport')),
          h('button', { type: 'button', className: 'wb-btn', disabled: Boolean(busy), onClick: discard }, t('discard')),
          h('span', { className: 'et-meta' }, fill(t('counts'), { c: s.totals.create, o: s.totals.overwrite, s: s.totals.same, k: s.totals.keep }))));
      if (stage.kind === 'rollback') {
        return h(React.Fragment, null, header,
          h('div', { className: 'wb-notice', 'data-tone': 'warn' }, fill(t('rollbackPkg'), { n: s.restore.length })),
          h('details', { className: 'wb-disclosure' }, h('summary', null, fill(t('overwrites'), { n: s.restore.length })), h('ul', null, s.restore.map((p) => h('li', { key: p, className: 'et-path' }, p)))),
          blockers, confirm, status, err ? h('div', { className: 'wb-notice', 'data-tone': 'error' }, err) : null, resultView);
      }
      const c = s.categories;
      const o = options;
      const m = stage.manifest;
      return h(React.Fragment, null, header,
        m.profile ? h('div', { className: 'et-sec' },
          h('h4', null, t('plugins')),
          h('div', { className: 'et-row' }, h(Check, { checked: o.categories.profile, disabled: Boolean(busy), onChange: (v) => setCat({ profile: v }) }, t('profile')),
            c.profile ? h('span', { className: 'et-meta' }, fill(t('depsDiff'), { a: c.profile.dependencies.added.length, r: c.profile.dependencies.removed.length, c: c.profile.dependencies.changed.length, ba: c.profile.bundles.added.length, br: c.profile.bundles.removed.length })) : null),
          c.profile && c.profile.dependencies.removed.length ? h('div', { className: 'et-path' }, '− ' + c.profile.dependencies.removed.join('、')) : null,
          c.profile ? h('div', { className: 'et-row' }, h(Check, { checked: o.installDependencies, disabled: Boolean(busy), onChange: (v) => setOptions({ ...o, installDependencies: v }) }, t('install'))) : null,
          m.localPlugins && m.localPlugins.length ? h(React.Fragment, null,
            h('div', { className: 'et-row' }, h(Check, { checked: o.categories.localPlugins, disabled: Boolean(busy), onChange: (v) => setCat({ localPlugins: v }) }, t('localPlugins'))),
            o.categories.localPlugins ? m.localPlugins.map((g) => {
              const tgt = o.localPluginTargets[g.id];
              const info = (c.localPlugins || []).find((x) => x.id === g.id);
              const setT = (patch) => setOptions({ ...o, localPluginTargets: { ...o.localPluginTargets, [g.id]: { ...tgt, ...patch } } });
              return h('div', { key: g.id, className: 'et-imp', style: { paddingLeft: 22 } },
                h('span', { className: 'et-meta' }, g.name), h('span', { className: 'et-path' }, g.plugins.map((p) => p.name).join('、')),
                h('span', { className: 'et-meta' }, t('mode')),
                h('div', { className: 'et-row' },
                  h('label', { className: 'wb-check' }, h('input', { type: 'radio', name: 'mode-' + g.id, checked: tgt.mode === 'unpack', disabled: Boolean(busy), onChange: () => setT({ mode: 'unpack' }) }), t('unpack')),
                  h('label', { className: 'wb-check' }, h('input', { type: 'radio', name: 'mode-' + g.id, checked: tgt.mode === 'existing', disabled: Boolean(busy), onChange: () => setT({ mode: 'existing' }) }), t('existing'))),
                h('span', { className: 'et-meta' }, t('dir')),
                h('input', { className: 'wb-input', value: tgt.dir, disabled: Boolean(busy), onChange: (e) => setT({ dir: e.target.value }) }),
                info && tgt.mode === 'unpack' ? h('span', null) : null,
                info && tgt.mode === 'unpack' ? h('span', { className: 'et-meta' }, fill(t('counts'), { c: info.create, o: 0, s: info.same, k: info.conflict })) : null);
            }) : null) : null) : null,
        m.data && m.data.length ? h('div', { className: 'et-sec' },
          h('h4', null, t('data')),
          m.data.map((g) => {
            const info = (c.data || []).find((x) => x.id === g.id);
            return h('div', { key: g.id, className: 'et-row' },
              h(Check, { checked: o.categories.data.includes(g.id), disabled: Boolean(busy), onChange: (v) => setCat({ data: toggle(o.categories.data, g.id, v) }) }, g.id.startsWith('dsh/') ? '~/.dsh/' + g.label : g.label),
              info ? h('span', { className: 'et-meta' }, fill(t('counts'), { c: info.create, o: info.overwrite, s: info.same, k: info.keep })) : null);
          }),
          h('div', { className: 'et-row' }, h(Check, { checked: o.overwriteData, disabled: Boolean(busy), onChange: (v) => setOptions({ ...o, overwriteData: v }) }, t('overwriteData')))) : null,
        m.workspaces && m.workspaces.length ? h('div', { className: 'et-sec' },
          h('h4', null, t('workspaces')),
          m.workspaces.map((w) => {
            const on = o.categories.workspaces.includes(w.id);
            const info = (c.workspaces || []).find((x) => x.id === w.id);
            return h('div', { key: w.id, className: 'et-imp' },
              h(Check, { checked: on, disabled: Boolean(busy), onChange: (v) => setCat({ workspaces: toggle(o.categories.workspaces, w.id, v) }) }, w.title),
              h('span', { className: 'et-path' }, w.path),
              h('span', { className: 'et-meta' }, t('target')),
              h('input', { className: 'wb-input', value: o.workspaceTargets[w.id] || '', disabled: Boolean(busy) || !on, onChange: (e) => setOptions({ ...o, workspaceTargets: { ...o.workspaceTargets, [w.id]: e.target.value } }) }),
              w.files ? h('span', null) : null,
              w.files ? h('div', { className: 'et-row' }, h(Check, { checked: o.categories.workspaceFiles.includes(w.id), disabled: Boolean(busy) || !on, onChange: (v) => setCat({ workspaceFiles: toggle(o.categories.workspaceFiles, w.id, v) }) }, t('files') + ' ' + w.files),
                info && info.files ? h('span', { className: 'et-meta' }, fill(t('counts'), { c: info.files.create, o: info.files.overwrite, s: info.files.same, k: info.files.keep })) : null) : null);
          }),
          h('div', { className: 'et-row' }, h(Check, { checked: o.overwriteWorkspaceFiles, disabled: Boolean(busy), onChange: (v) => setOptions({ ...o, overwriteWorkspaceFiles: v }) }, t('overwriteWs')))) : null,
        m.sessions && m.sessions.count ? h('div', { className: 'et-sec' },
          h('div', { className: 'et-row' }, h(Check, { checked: o.categories.sessions, disabled: Boolean(busy), onChange: (v) => setCat({ sessions: v }) }, t('sessions') + ' ' + m.sessions.count),
            c.sessions ? h('span', { className: 'et-meta' }, fill(t('sessionCounts'), { c: c.sessions.create, e: c.sessions.existing, a: c.sessions.attachments.create })) : null)) : null,
        blockers, warnings,
        s.overwrites && s.overwrites.length ? h('details', { className: 'wb-disclosure' }, h('summary', null, fill(t('overwrites'), { n: s.totals.overwrite })), h('ul', null, s.overwrites.map((p) => h('li', { key: p, className: 'et-path' }, p)))) : null,
        confirm, status, err ? h('div', { className: 'wb-notice', 'data-tone': 'error' }, err) : null, resultView);
    }

    function TransferSettings({ t }) {
      const [tab, setTab] = React.useState('export');
      // 页签在固定的头部，面板是唯一滚动区；每步操作即时执行，没有保存条。
      return h('div', { className: 'et', 'data-environment-transfer': true },
        h('style', null, WB_CSS + CSS),
        h('div', { className: 'wb-settings' },
          h('div', { className: 'wb-settings-head' },
            h('div', { className: 'wb-tabs', role: 'tablist' },
              ['export', 'import'].map((k) => h('button', { key: k, type: 'button', role: 'tab', 'aria-selected': tab === k, className: 'wb-tab', onClick: () => setTab(k) }, t(k === 'export' ? 'tabExport' : 'tabImport'))))),
          h('div', { className: 'wb-settings-body et-body', role: 'tabpanel' }, tab === 'export' ? h(ExportPanel, { t }) : h(ImportPanel, { t }))));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: flat(zh), en: flat(en) }), 'environment-transfer: dictionaries');
        const t = ctx.locale.bind(NS);
        const Settings = ({ view }) => (view === 'summary' ? null : h(TransferSettings, { t }));
        SettingsIcons.registerSettingsIcon(ctx, '@dsh-local/environment-transfer', function SettingsIcon({ size: s = 20 } = {}) {
          return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
            h('path', { d: 'M21 8 12 3 3 8v8l9 5 9-5z' }), h('path', { d: 'M3 8l9 5 9-5M12 13v8' }));
        });
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: '@dsh-local/environment-transfer', order: 175, locale: NS,
          label: () => t('title'), inject: () => ({}),
        }, Settings));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: 'environment-transfer', locale: NS, inject: () => ({}),
        }, Settings));
        for (const key of ['@dsh-local/workbench#environment-transfer', '@dsh-local/environment-transfer#environment-transfer']) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({ name: 'plugins.row.config', key, locale: NS, inject: () => ({}) }, Settings));
        }
      },
    };
  },
});
