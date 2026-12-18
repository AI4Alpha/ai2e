// Workbench 记忆（@dsh-local/team-memory）客户端（Linear A4A-2320）：左侧栏「记忆」页面，同一页面也在「设置 → 记忆」和插件详情的组件配置页（服务地址、自动整理与记忆管理）；按范围浏览、搜索、添加、编辑、删除记忆，
// 创建团队，按账号邮箱加入或移除团队、项目成员，显示服务连接状态和当前账号；
// 对话里：每条回复下的回合记忆栏（这一轮读到、写入了哪些记忆）和「存入记忆」按钮。
// 手写文件，无构建步骤。数据来自 Host 的 POST api/team-memory；浏览器只传操作名、ID、文本、邮箱与团队名，不接触令牌。
window.__ModuleLoader__.load({
  id: '@dsh-local/team-memory',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback } = React;

    const PKG = '@dsh-local/team-memory';
    const PANEL_ID = PKG + ':memory';
    const ROW_ID = 'team-memory';
    const WORKBENCH = '@dsh-local/workbench';
    const NS = 'dshLocal.teamMemory';
    const API_PATH = 'api/team-memory';

    const zh = {
      panel: '记忆', title: '记忆', settingsSummary: '服务地址、自动整理与记忆管理', refresh: '刷新', account: '{email}', connected: '已连接', disconnected: '连不上记忆服务',
      endpoint: '记忆服务地址', endpointHint: 'https 地址；本机试运行可用 http://127.0.0.1:端口', saveEndpoint: '保存', changeEndpoint: '修改地址',
      search: '搜索全部记忆', searchBtn: '搜索', clearSearch: '清除', noResults: '没有找到相关记忆。',
      personal: '个人', projects: '项目', teams: '团队', newTeam: '新建团队', teamName: '团队名称', create: '创建', cancel: '取消',
      'scope.personal': '个人全局', 'scope.personal_project': '个人项目', 'scope.project': '项目', 'scope.team': '团队',
      add: '添加记忆', addPlaceholder: '写一条记忆：自洽、简短；不要写账号或密钥', save: '保存', edit: '编辑', del: '删除', confirmDel: '确认删除',
      indexing: '已保存，约一分钟后可被检索。', members: '成员', addMember: '加入', memberEmail: '对方的 AI4A 账号邮箱',
      owner: '拥有者', writer: '成员', reader: '只读', remove: '移除', confirmRemove: '确认移除', you: '（你）',
      deleteScope: '删除整个{kind}', confirmDeleteScope: '确认删除全部记忆', loading: '', by: '{author}',
      'err.IDENTITY_REQUIRED': '请先在左下角登录 AI4A 账号。', 'err.UNAUTHENTICATED': '记忆服务不接受当前登录，请重新登录 AI4A 账号。',
      'err.FORBIDDEN': '你没有这个操作的权限（只有拥有者可以管理成员和删除共用记忆）。', 'err.NOT_FOUND': '找不到这项内容，可能已被删除。',
      'err.PRINCIPAL_NOT_FOUND': '找不到使用这个邮箱的账号：请对方先登录 AI4A 账号，并打开一次「记忆」页面。', 'err.SELF_SHARE': '你已经是成员了。',
      'err.NOT_CONFIGURED': '还没有填写记忆服务地址。', 'err.UNAVAILABLE': '连不上记忆服务，请检查网络后刷新。',
      'err.INVALID_RESPONSE': '记忆服务返回了无法识别的内容。', 'err.BAD_REQUEST': '填写的内容不符合要求。',
      'err.SETTINGS_UNAVAILABLE': '当前配置不能在这里保存，请在插件 → Workbench → 记忆「配置」里修改。',
      'err.TOO_MANY_REQUESTS': '操作太频繁，请稍后再试。', 'err.INTERNAL': '操作失败，请重试。', failed: '操作失败，请重试。',
      'bar.label': '记忆', 'bar.recalled': '读到 {n}', 'bar.resident': '常驻 {n}', 'bar.residentRow': '每轮带上的 {n} 条', 'bar.copy': '服务未及时回答，用的是本机副本', 'bar.searches': '检索 {n}', 'bar.writes': '写入 {n}', 'bar.reviewing': '整理中',
      'bar.save': '存入', 'bar.forget': '删除', 'via.review': '对话后整理', 'via.button': '存入记忆', 'bar.open': '在记忆页面打开',
      saveReply: '存入记忆', savingReply: '正在整理这条回复…', savedReply: '已存入 {n} 条', savedNone: '没有需要记住的内容', saveFailed: '存入失败',
      autoReview: '对话后自动整理到个人记忆', lastReview: '上次整理 {time}：{result}', reviewSaved: '存入 {n} 条', reviewNone: '没有需要记住的', reviewFailed: '失败',
    };
    const en = {
      panel: 'Memory', title: 'Memory', settingsSummary: 'Service address, auto review and memory management', refresh: 'Refresh', account: '{email}', connected: 'Connected', disconnected: 'Memory service unreachable',
      endpoint: 'Memory service address', endpointHint: 'An https address; http://127.0.0.1:port for a local trial', saveEndpoint: 'Save', changeEndpoint: 'Change address',
      search: 'Search all memory', searchBtn: 'Search', clearSearch: 'Clear', noResults: 'No matching memories.',
      personal: 'Personal', projects: 'Projects', teams: 'Teams', newTeam: 'New team', teamName: 'Team name', create: 'Create', cancel: 'Cancel',
      'scope.personal': 'Personal', 'scope.personal_project': 'Personal project', 'scope.project': 'Project', 'scope.team': 'Team',
      add: 'Add memory', addPlaceholder: 'A self-contained, short memory; no accounts or secrets', save: 'Save', edit: 'Edit', del: 'Delete', confirmDel: 'Confirm delete',
      indexing: 'Saved; searchable in about a minute.', members: 'Members', addMember: 'Add', memberEmail: 'Their AI4A account email',
      owner: 'Owner', writer: 'Member', reader: 'Read only', remove: 'Remove', confirmRemove: 'Confirm remove', you: ' (you)',
      deleteScope: 'Delete this {kind}', confirmDeleteScope: 'Confirm deleting all memories', loading: '', by: '{author}',
      'err.IDENTITY_REQUIRED': 'Sign in to your AI4A account first (bottom left).', 'err.UNAUTHENTICATED': 'The memory service did not accept your sign-in. Sign in again.',
      'err.FORBIDDEN': 'You do not have permission (only the owner manages members and deletes shared memories).', 'err.NOT_FOUND': 'Not found; it may have been deleted.',
      'err.PRINCIPAL_NOT_FOUND': 'No account uses this email yet: ask them to sign in to AI4A and open the Memory page once.', 'err.SELF_SHARE': 'You are already a member.',
      'err.NOT_CONFIGURED': 'The memory service address is not set.', 'err.UNAVAILABLE': 'The memory service cannot be reached. Check the network, then refresh.',
      'err.INVALID_RESPONSE': 'The memory service returned an unexpected reply.', 'err.BAD_REQUEST': 'Check the input.',
      'err.SETTINGS_UNAVAILABLE': 'Change the address in Plugins → Workbench → Memory settings.',
      'err.TOO_MANY_REQUESTS': 'Too many attempts. Try again later.', 'err.INTERNAL': 'The action failed. Try again.', failed: 'The action failed. Try again.',
      'bar.label': 'Memory', 'bar.recalled': '{n} recalled', 'bar.resident': '{n} resident', 'bar.residentRow': '{n} included every turn', 'bar.copy': 'the service did not answer in time; the local copy was used', 'bar.searches': '{n} searches', 'bar.writes': '{n} written', 'bar.reviewing': 'reviewing',
      'bar.save': 'Saved', 'bar.forget': 'Deleted', 'via.review': 'conversation review', 'via.button': 'save to memory', 'bar.open': 'Open on the Memory page',
      saveReply: 'Save to memory', savingReply: 'Reviewing this reply…', savedReply: '{n} saved', savedNone: 'Nothing worth keeping', saveFailed: 'Saving failed',
      autoReview: 'Save what matters from conversations to personal memory', lastReview: 'Last review {time}: {result}', reviewSaved: '{n} saved', reviewNone: 'nothing to save', reviewFailed: 'failed',
    };

    const STYLE = [
      '.tmm-page{width:100%;height:100%;min-height:0;overflow:auto;scrollbar-gutter:stable;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px;line-height:20px;container-type:inline-size;container-name:tmmpage}',
      '.tmm-content{max-width:880px;padding:24px 24px 48px}',
      '.tmm-page[data-embedded]{height:auto;overflow:visible;background:transparent}',
      '.tmm-page[data-embedded] .tmm-content{max-width:none;padding:0}',
      '.tmm-page[data-embedded] .tmm-head{min-height:40px}',
      '@container tmmpage (max-width:640px){.tmm-content{padding-left:16px;padding-right:16px}}',
      '[data-platform=darwin] .tmm-page:not([data-embedded]) .tmm-content{padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}',
      '.tmm-head{display:flex;align-items:center;gap:8px;min-height:56px}',
      '.tmm-h1{margin:0;font-size:20px;line-height:28px;font-weight:600}',
      '.tmm-account{flex:1;min-width:0;display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
      '.tmm-dot{flex:none;width:6px;height:6px;border-radius:3px;background:var(--dsw-alias-label-tertiary)}',
      '.tmm-dot[data-state=ok]{background:var(--dsw-alias-state-success-primary)}',
      '.tmm-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}',
      '.tmm-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.tmm-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tmm-icon-btn:disabled{opacity:.4;cursor:default}',
      '@media (pointer:coarse){.tmm-icon-btn{width:44px;height:44px}}',
      '.tmm-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;white-space:nowrap}',
      '.tmm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.tmm-btn:disabled{opacity:.4;cursor:default}',
      '.tmm-btn-primary{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}',
      '.tmm-btn-danger{color:var(--dsw-alias-state-error-primary)}',
      '.tmm-btn-sm{height:24px;padding:0 8px;font-size:12px}',
      '.tmm-switch{display:flex;align-items:center;gap:8px;min-height:28px;margin-bottom:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.tmm-switch label{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.tmm-notice{min-height:20px;margin:4px 0 8px}',
      '.tmm-notice[data-tone=error]{color:var(--dsw-alias-state-error-primary)}',
      '.tmm-notice[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}',
      '.tmm-input{height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;min-width:0}',
      'textarea.tmm-input{height:auto;min-height:64px;padding:4px 8px;resize:vertical}',
      '.tmm-row{display:flex;gap:8px;align-items:center}',
      '.tmm-row>.tmm-input{flex:1}',
      '.tmm-col{display:flex;flex-direction:column;gap:6px}',
      '.tmm-hint{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.tmm-section{margin-top:20px}',
      '.tmm-section-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}',
      '.tmm-h2{margin:0;flex:1;font-size:14px;line-height:22px;font-weight:600}',
      '.tmm-list{display:flex;flex-direction:column;gap:8px}',
      '.tmm-card{display:flex;flex-direction:column;min-width:0;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}',
      '.tmm-card-head{display:flex;align-items:center;gap:8px;min-height:40px;padding:6px 8px 6px 14px;cursor:pointer;border:0;background:transparent;color:inherit;font:inherit;text-align:left;width:100%}',
      '.tmm-card-head:hover{background:var(--dsw-alias-interactive-bg-hover);border-radius:8px}',
      '.tmm-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.tmm-badge{flex:none;padding:0 6px;border-radius:4px;font-size:12px;line-height:20px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}',
      '.tmm-chevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .15s ease}',
      '.tmm-card[data-open=true] .tmm-chevron{transform:rotate(90deg)}',
      '@media (prefers-reduced-motion:reduce){.tmm-chevron{transition:none}}',
      '.tmm-body{display:flex;flex-direction:column;gap:12px;padding:4px 14px 14px}',
      '.tmm-item{display:flex;flex-direction:column;gap:4px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-item-text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.tmm-item-meta{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px;font-variant-numeric:tabular-nums}',
      '.tmm-item-meta>span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tmm-members{display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-member{display:flex;align-items:center;gap:8px;min-height:28px}',
      '.tmm-member-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tmm-member-role{flex:none;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.tmm-h3{margin:0;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
      '.tmm-result{display:flex;flex-direction:column;gap:2px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1)}',
    ].join('\n');

    const BAR_STYLE = [
      '.tmm-bar{margin:4px 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.tmm-bar-head{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:24px;padding:0 6px;margin-left:-6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer}',
      '.tmm-bar-head:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tmm-bar-metrics{display:inline-flex;gap:8px;font-variant-numeric:tabular-nums}',
      '.tmm-bar .tmm-chevron{display:inline-flex}',
      '.tmm-bar[data-open=true] .tmm-chevron{transform:rotate(90deg)}',
      '.tmm-bar-list{list-style:none;margin:2px 0 0;padding:0;display:flex;flex-direction:column;gap:2px}',
      '.tmm-bar-item{display:flex;align-items:baseline;gap:6px;width:100%;min-height:22px;padding:2px 6px;margin-left:-6px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}',
      '.tmm-bar-item:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.tmm-bar-tag{flex:none;color:var(--dsw-alias-label-secondary)}',
      '.tmm-bar-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tmm-bar-ad{margin-top:6px}',
      '.tmm-save{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.tmm-save:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tmm-save:disabled{cursor:default;opacity:.6}',
      '.tmm-save[data-state=done]{color:var(--dsw-alias-state-success-primary)}',
      '.tmm-save[data-state=error]{color:var(--dsw-alias-state-error-primary)}',
    ].join('\n');

    // Opening a scope on the Memory page from a conversation: the request waits here until the page reads it.
    const focus = { datasetId: null, listeners: new Set() };
    function requestFocus(datasetId) {
      focus.datasetId = datasetId || null;
      for (const listener of focus.listeners) listener();
    }
    // A reply was saved: the memory bars of that session refetch.
    const turnUpdates = new Set();
    function notifyTurnUpdate(sessionId) { for (const listener of turnUpdates) listener(sessionId); }

    function apiFetch(input, init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      if (transport && typeof transport.fetch === 'function') return transport.fetch(input, init);
      return globalThis.fetch(input, init);
    }
    async function callApi(body) {
      let response;
      try {
        response = await apiFetch(API_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
      } catch (_error) {
        const error = new Error('network'); error.code = 'UNAVAILABLE'; throw error;
      }
      let payload = null;
      try { payload = await response.json(); } catch (_error) { payload = null; }
      if (!payload || payload.ok !== true) {
        const error = new Error('HTTP ' + response.status);
        error.code = payload && payload.error ? payload.error.code : 'INTERNAL';
        throw error;
      }
      return payload;
    }
    function errorText(t, error) {
      const code = error && error.code;
      return code && zh['err.' + code] ? t('err.' + code) : t('failed');
    }
    function dateText(value) {
      if (!value) return '';
      const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(value) ? value : value + 'Z');
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function Svg({ size, children }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' }, children);
    }
    const RefreshIcon = () => h(Svg, { size: 16 }, [h('path', { key: 'a', d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' }), h('path', { key: 'b', d: 'M21 3v5h-5' })]);
    const Chevron = () => h('span', { className: 'tmm-chevron' }, h(Svg, { size: 14 }, h('path', { d: 'M9 6l6 6-6 6' })));
    function PanelIcon({ size }) {
      return h(Svg, { size: size || 20 }, [
        h('path', { key: 'a', d: 'M12 4.5c-2.2-1.6-6-1-6.5 2.2-2.1.6-2.6 3.4-1 4.8-1.3 1.8-.2 4.6 2.2 4.6.6 2.4 3.6 3.2 5.3 1.4V4.5Z' }),
        h('path', { key: 'b', d: 'M12 4.5c2.2-1.6 6-1 6.5 2.2 2.1.6 2.6 3.4 1 4.8 1.3 1.8.2 4.6-2.2 4.6-.6 2.4-3.6 3.2-5.3 1.4' }),
        h('path', { key: 'c', d: 'M12 9h2.5M12 14h3' })]);
    }

    const SaveIcon = () => h(Svg, { size: 16 }, [h('path', { key: 'a', d: 'M6 3.5h12v17l-6-4-6 4v-17Z' }), h('path', { key: 'b', d: 'M12 7.5v6M9 10.5h6' })]);
    const DoneIcon = () => h(Svg, { size: 16 }, h('path', { d: 'M5 12.5l4.5 4.5L19 7.5' }));

    function TurnBar({ t, turn, sessionId, openPage, ads }) {
      const number = turn && typeof turn.turn === 'number' ? turn.turn : null;
      const closed = Boolean(turn && turn.status === 'closed');
      const [data, setData] = useState(null);
      const [open, setOpen] = useState(false);
      const [tick, setTick] = useState(0);
      useEffect(() => {
        const listener = (id) => { if (id === sessionId) setTick((n) => n + 1); };
        turnUpdates.add(listener);
        return () => { turnUpdates.delete(listener); };
      }, [sessionId]);
      useEffect(() => {
        if (!closed || number === null || !sessionId) return undefined;
        let alive = true;
        let timer = null;
        let polls = 0;
        const fetchOnce = async () => {
          try {
            const payload = await callApi({ op: 'turn', sessionId, turn: number });
            if (!alive) return;
            setData(payload);
            // While a review of this conversation is pending, its result lands on the latest turn.
            if (payload.reviewing && polls < 40) { polls += 1; timer = setTimeout(fetchOnce, 10000); }
          } catch (_error) { if (alive) setData(null); }
        };
        fetchOnce();
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, [closed, number, sessionId, tick]);
      const a = data && data.activity;
      const recalled = (a && a.recalled) || [];
      const writes = (a && a.writes) || [];
      const searches = (a && a.searches) || 0;
      const resident = (a && a.resident) || 0;
      if (!data || (!recalled.length && !resident && !writes.length && !searches && !data.reviewing)) return null;
      const row = (key, tag, text, datasetId) => h('li', { key },
        h('button', { type: 'button', className: 'tmm-bar-item', title: t('bar.open'), onClick: () => openPage(datasetId) },
          h('span', { className: 'tmm-bar-tag' }, tag), h('span', { className: 'tmm-bar-text' }, text)));
      // 广告位（FDE-8）：只在展开的记忆栏末尾显示，收起时不出现。
      let AdSlot = null;
      if (open && typeof ads === 'function') { try { const service = ads(); AdSlot = service && typeof service.AdSlot === 'function' ? service.AdSlot : null; } catch (_error) { AdSlot = null; } }
      return h('div', { className: 'tmm-bar', 'data-open': open ? 'true' : 'false' },
        h('button', { type: 'button', className: 'tmm-bar-head', 'aria-expanded': open, onClick: () => setOpen((v) => !v) },
          h(PanelIcon, { size: 14 }), h('span', null, t('bar.label')),
          h('span', { className: 'tmm-bar-metrics' },
            recalled.length ? h('span', null, t('bar.recalled', { n: recalled.length })) : null,
            resident ? h('span', null, t('bar.resident', { n: resident })) : null,
            searches ? h('span', null, t('bar.searches', { n: searches })) : null,
            writes.length ? h('span', null, t('bar.writes', { n: writes.length })) : null,
            data.reviewing ? h('span', null, t('bar.reviewing')) : null),
          h(Chevron)),
        open ? h('ul', { className: 'tmm-bar-list' },
          resident && a.residentScope ? row('resident', a.residentScope.name, t('bar.residentRow', { n: resident }) + (a.residentCopy ? ' · ' + t('bar.copy') : ''), a.residentScope.datasetId) : null,
          recalled.map((r, i) => row('r' + i, r.name, r.text, r.datasetId)),
          writes.map((w, i) => row('w' + i, t(w.kind === 'forget' ? 'bar.forget' : 'bar.save') + ' · ' + (w.name || '') + (w.via && w.via !== 'conversation' ? ' · ' + t('via.' + w.via) : ''),
            w.text || '', w.datasetId))) : null,
        AdSlot ? h('div', { className: 'tmm-bar-ad' }, h(AdSlot, { placement: 'memory-turn' })) : null);
    }

    function SaveReply({ t, messageId, sessionId }) {
      const [state, setState] = useState('idle');
      const [label, setLabel] = useState('');
      useEffect(() => {
        if (state !== 'done' && state !== 'error') return undefined;
        const id = setTimeout(() => { setState('idle'); setLabel(''); }, 6000);
        return () => clearTimeout(id);
      }, [state]);
      if (!messageId || !sessionId) return null;
      const title = state === 'idle' ? t('saveReply') : state === 'saving' ? t('savingReply') : label;
      return h('button', {
        type: 'button', className: 'tmm-save', 'data-state': state, title, 'aria-label': title, 'aria-busy': state === 'saving', disabled: state === 'saving',
        onClick: async () => {
          setState('saving');
          try {
            const payload = await callApi({ op: 'saveMessage', sessionId, messageId });
            setLabel(payload.saved ? t('savedReply', { n: payload.saved }) : t('savedNone'));
            setState('done');
            notifyTurnUpdate(sessionId);
          } catch (error) {
            setLabel(t('saveFailed') + '：' + errorText(t, error));
            setState('error');
          }
        },
      }, state === 'done' ? h(DoneIcon) : h(SaveIcon));
    }

    function ConfirmButton({ label, confirmLabel, busy, onConfirm, small }) {
      const [armed, setArmed] = useState(false);
      useEffect(() => { if (!armed) return undefined; const id = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(id); }, [armed]);
      return h('button', { type: 'button', className: 'tmm-btn tmm-btn-danger' + (small ? ' tmm-btn-sm' : ''), disabled: busy,
        onClick: () => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); } }, armed ? confirmLabel : label);
    }

    function Item({ t, item, busy, act, scope }) {
      const [editing, setEditing] = useState(false);
      const [text, setText] = useState(item.text || '');
      return h('div', { className: 'tmm-item' },
        editing
          ? h('div', { className: 'tmm-col' },
            h('textarea', { className: 'tmm-input', value: text, maxLength: 20000, autoFocus: true, onChange: (e) => setText(e.target.value) }),
            h('div', { className: 'tmm-row' },
              h('button', { type: 'button', className: 'tmm-btn tmm-btn-primary tmm-btn-sm', disabled: busy || !text.trim(),
                onClick: async () => { if (await act({ op: 'edit', datasetId: scope.id, id: item.id, text: text.trim() }, t('indexing'), scope.id)) setEditing(false); } }, t('save')),
              h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => { setEditing(false); setText(item.text || ''); } }, t('cancel'))))
          : h('p', { className: 'tmm-item-text' }, item.text == null ? '…' : item.text),
        editing ? null : h('div', { className: 'tmm-item-meta' },
          h('span', null, [dateText(item.createdAt), item.author || ''].filter(Boolean).join(' · ')),
          item.text == null ? null : h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => setEditing(true) }, t('edit')),
          h(ConfirmButton, { small: true, label: t('del'), confirmLabel: t('confirmDel'), busy, onConfirm: () => act({ op: 'delete', datasetId: scope.id, id: item.id }, null, scope.id) })));
    }

    function Members({ t, scope, members, busy, act, myEmail }) {
      const [email, setEmail] = useState('');
      const add = async (event) => {
        event.preventDefault();
        const value = email.trim();
        if (value && await act({ op: 'addMember', datasetId: scope.id, email: value }, null, scope.id)) setEmail('');
      };
      return h('div', { className: 'tmm-members' },
        h('h3', { className: 'tmm-h3' }, t('members')),
        (members || []).map((m) => h('div', { key: m.id, className: 'tmm-member' },
          h('span', { className: 'tmm-member-name', title: m.email || m.id }, (m.email || m.id) + (m.email && m.email === myEmail ? t('you') : '')),
          h('span', { className: 'tmm-member-role' }, t(m.role)),
          scope.owned && m.role !== 'owner' ? h(ConfirmButton, { small: true, label: t('remove'), confirmLabel: t('confirmRemove'), busy,
            onConfirm: () => act({ op: 'removeMember', datasetId: scope.id, userId: m.id }, null, scope.id) }) : null)),
        scope.owned ? h('form', { className: 'tmm-row', onSubmit: add },
          h('input', { className: 'tmm-input', type: 'email', value: email, maxLength: 320, placeholder: t('memberEmail'), 'aria-label': t('memberEmail'), onChange: (e) => setEmail(e.target.value) }),
          h('button', { type: 'submit', className: 'tmm-btn', disabled: busy || !email.trim() }, t('addMember'))) : null);
    }

    function ScopeCard({ t, scope, open, onToggle, detail, busy, act, myEmail }) {
      const [text, setText] = useState('');
      const shared = scope.scope === 'project' || scope.scope === 'team';
      const add = async () => { if (await act({ op: 'add', datasetId: scope.id, text: text.trim() }, t('indexing'), scope.id)) setText(''); };
      return h('div', { className: 'tmm-card', 'data-open': open ? 'true' : 'false' },
        h('button', { type: 'button', className: 'tmm-card-head', 'aria-expanded': open, onClick: onToggle },
          h(Chevron), h('span', { className: 'tmm-name', title: scope.label }, scope.scope === 'personal' ? t('scope.personal') : scope.label),
          h('span', { className: 'tmm-badge' }, t('scope.' + scope.scope))),
        open ? h('div', { className: 'tmm-body' },
          h('div', { className: 'tmm-col' },
            h('textarea', { className: 'tmm-input', value: text, maxLength: 20000, placeholder: t('addPlaceholder'), 'aria-label': t('add'), onChange: (e) => setText(e.target.value) }),
            h('div', { className: 'tmm-row' }, h('button', { type: 'button', className: 'tmm-btn tmm-btn-primary', disabled: busy || !text.trim(), onClick: add }, t('add')))),
          h('div', null, ((detail && detail.items) || []).map((item) => h(Item, { key: item.id, t, item, busy, act, scope }))),
          shared ? h(Members, { t, scope, members: detail && detail.members, busy, act, myEmail }) : null,
          shared && scope.owned ? h('div', { className: 'tmm-row' }, h(ConfirmButton, { label: t('deleteScope', { kind: t('scope.' + scope.scope) }), confirmLabel: t('confirmDeleteScope'), busy,
            onConfirm: () => act({ op: 'deleteScope', datasetId: scope.id }, null, null, true) })) : null) : null);
    }

    function EndpointForm({ t, value, busy, onSave, onCancel }) {
      const [text, setText] = useState(value || '');
      return h('form', { className: 'tmm-col', onSubmit: (e) => { e.preventDefault(); onSave(text.trim()); } },
        h('label', { className: 'tmm-col' }, h('span', { className: 'tmm-hint' }, t('endpoint')),
          h('div', { className: 'tmm-row' },
            h('input', { className: 'tmm-input', value: text, maxLength: 2048, placeholder: 'https://', autoFocus: true, onChange: (e) => setText(e.target.value) }),
            h('button', { type: 'submit', className: 'tmm-btn tmm-btn-primary', disabled: busy || !text.trim() }, t('saveEndpoint')),
            onCancel ? h('button', { type: 'button', className: 'tmm-btn', disabled: busy, onClick: onCancel }, t('cancel')) : null)),
        h('span', { className: 'tmm-hint' }, t('endpointHint')));
    }

    function Page({ t, embedded, ads }) {
      const [state, setState] = useState(null);
      const [busy, setBusy] = useState(false);
      const [notice, setNotice] = useState(null);
      const [open, setOpen] = useState(null);
      const [details, setDetails] = useState({});
      const [query, setQuery] = useState('');
      const [results, setResults] = useState(null);
      const [teamForm, setTeamForm] = useState(false);
      const [teamName, setTeamName] = useState('');
      const [editEndpoint, setEditEndpoint] = useState(false);
      const alive = useRef(true);
      useEffect(() => () => { alive.current = false; }, []);

      const load = useCallback(async (fresh) => {
        try {
          const payload = await callApi({ op: 'overview', fresh: Boolean(fresh) });
          if (alive.current) { setState(payload); if (fresh) setNotice(null); }
        } catch (error) {
          if (alive.current) { setState((s) => s || { configured: true, scopes: [] }); setNotice({ tone: 'error', text: errorText(t, error) }); }
        }
      }, [t]);
      useEffect(() => { load(false); }, [load]);
      const [focusTick, setFocusTick] = useState(0);
      useEffect(() => {
        const listener = () => setFocusTick((n) => n + 1);
        focus.listeners.add(listener);
        return () => { focus.listeners.delete(listener); };
      }, []);

      const loadDetail = useCallback(async (scope) => {
        const shared = scope.scope === 'project' || scope.scope === 'team';
        try {
          const [items, members] = await Promise.all([callApi({ op: 'items', datasetId: scope.id }), shared ? callApi({ op: 'members', datasetId: scope.id }) : null]);
          if (alive.current) setDetails((d) => ({ ...d, [scope.id]: { items: items.items, members: members ? members.members : undefined } }));
          return items.items;
        } catch (error) {
          if (alive.current) setNotice({ tone: 'error', text: errorText(t, error) });
          return null;
        }
      }, [t]);

      const scopes = (state && state.scopes) || [];
      const act = async (body, okText, refreshScopeId, reloadOverview) => {
        setBusy(true);
        try {
          await callApi(body);
          if (!alive.current) return true;
          setNotice(okText ? { tone: 'ok', text: okText } : null);
          if (reloadOverview || body.op === 'createTeam') { setOpen(null); await load(true); }
          const scope = refreshScopeId && scopes.find((s) => s.id === refreshScopeId);
          if (scope) {
            // The service stores a new memory a moment after it answers: read the list again until it shows up.
            const before = new Set((((details[scope.id] || {}).items) || []).map((i) => i.id));
            const changed = (list) => !list || list.some((i) => !before.has(i.id));
            let list = await loadDetail(scope);
            for (let tries = 0; (body.op === 'add' || body.op === 'edit') && !changed(list) && tries < 6 && alive.current; tries += 1) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
              list = await loadDetail(scope);
            }
          }
          return true;
        } catch (error) {
          if (alive.current) setNotice({ tone: 'error', text: errorText(t, error) });
          return false;
        } finally {
          if (alive.current) setBusy(false);
        }
      };
      useEffect(() => {
        if (!focus.datasetId || !state || !state.scopes) return;
        const scope = state.scopes.find((s) => s.id === focus.datasetId);
        focus.datasetId = null;
        if (scope) { setOpen(scope.id); loadDetail(scope); }
      }, [focusTick, state, loadDetail]);
      const toggle = (scope) => {
        if (open === scope.id) { setOpen(null); return; }
        setOpen(scope.id);
        loadDetail(scope);
      };
      const runSearch = async (event) => {
        event.preventDefault();
        if (!query.trim()) return;
        setBusy(true);
        try {
          const payload = await callApi({ op: 'search', query: query.trim() });
          if (alive.current) { setResults(payload.results); setNotice(null); }
        } catch (error) {
          if (alive.current) setNotice({ tone: 'error', text: errorText(t, error) });
        } finally { if (alive.current) setBusy(false); }
      };
      const saveEndpoint = async (value) => {
        if (await act({ op: 'setEndpoint', endpoint: value }, null)) { setEditEndpoint(false); await load(true); }
      };

      const myEmail = state && state.me ? state.me.email : null;
      const statusState = state && state.status ? state.status.state : 'unknown';
      const groups = [
        { key: 'personal', title: t('personal'), items: scopes.filter((s) => s.scope === 'personal' || s.scope === 'personal_project') },
        { key: 'projects', title: t('projects'), items: scopes.filter((s) => s.scope === 'project') },
        { key: 'teams', title: t('teams'), items: scopes.filter((s) => s.scope === 'team'), team: true },
      ];
      // 广告位（FDE-8）只放在侧栏「记忆」页末尾；设置页里嵌入的同一页面不放。Workbench 未提供服务时不显示。
      let AdSlot = null;
      if (!embedded && typeof ads === 'function') { try { const service = ads(); AdSlot = service && typeof service.AdSlot === 'function' ? service.AdSlot : null; } catch (_error) { AdSlot = null; } }

      return h('div', { className: 'tmm-page', 'data-embedded': embedded ? 'true' : undefined }, h('style', null, STYLE),
        h('div', { className: 'tmm-content' },
          h('div', { className: 'tmm-head' },
            embedded ? null : h('h1', { className: 'tmm-h1' }, t('title')),
            h('span', { className: 'tmm-account', title: state && state.endpoint ? state.endpoint : '' },
              state && state.configured ? h('span', { className: 'tmm-dot', 'data-state': statusState }) : null,
              state && state.configured ? (myEmail ? t('account', { email: myEmail }) : statusState === 'error' ? t('disconnected') : '') : ''),
            state && state.configured && !editEndpoint ? h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => setEditEndpoint(true) }, t('changeEndpoint')) : null,
            h('button', { type: 'button', className: 'tmm-icon-btn', title: t('refresh'), 'aria-label': t('refresh'), disabled: busy, onClick: () => {
              load(true);
              const scope = open && scopes.find((s) => s.id === open);
              if (scope) loadDetail(scope);
            } }, h(RefreshIcon))),
          h('div', { className: 'tmm-notice', 'data-tone': notice ? notice.tone : undefined, role: notice && notice.tone === 'error' ? 'alert' : 'status' }, notice ? notice.text : ''),
          state && (!state.configured || editEndpoint)
            ? h(EndpointForm, { t, value: state.endpoint, busy, onSave: saveEndpoint, onCancel: state.configured ? () => setEditEndpoint(false) : null })
            : null,
          state && state.configured && !editEndpoint ? h(React.Fragment, null,
            h('div', { className: 'tmm-switch' },
              h('label', null, h('input', { type: 'checkbox', checked: Boolean(state.review && state.review.enabled), disabled: busy,
                onChange: async (e) => { const enabled = e.target.checked; if (await act({ op: 'setAutoReview', enabled }, null)) await load(false); } }), t('autoReview')),
              state.review && state.review.last ? h('span', null, t('lastReview', {
                time: new Date(state.review.last.at).toLocaleString(),
                result: !state.review.last.ok ? t('reviewFailed') : state.review.last.saved ? t('reviewSaved', { n: state.review.last.saved }) : t('reviewNone'),
              })) : null),
            h('form', { className: 'tmm-row', onSubmit: runSearch },
              h('input', { className: 'tmm-input', type: 'search', value: query, maxLength: 2000, placeholder: t('search'), 'aria-label': t('search'), onChange: (e) => setQuery(e.target.value) }),
              h('button', { type: 'submit', className: 'tmm-btn', disabled: busy || !query.trim() }, t('searchBtn')),
              results ? h('button', { type: 'button', className: 'tmm-btn', onClick: () => { setResults(null); setQuery(''); } }, t('clearSearch')) : null),
            results ? h('div', { className: 'tmm-section' },
              results.length ? results.map((r, i) => h('div', { key: (r.id || '') + i, className: 'tmm-result' },
                h('span', { className: 'tmm-hint' }, r.scope.scope === 'personal' ? t('scope.personal') : t('scope.' + r.scope.scope) + ' · ' + r.scope.label),
                h('p', { className: 'tmm-item-text' }, r.text))) : h('p', { className: 'tmm-hint' }, t('noResults'))) : null,
            groups.map((group) => (group.items.length || group.team) ? h('div', { key: group.key, className: 'tmm-section' },
              h('div', { className: 'tmm-section-head' }, h('h2', { className: 'tmm-h2' }, group.title),
                group.team && !teamForm ? h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => setTeamForm(true) }, t('newTeam')) : null),
              group.team && teamForm ? h('form', { className: 'tmm-row', style: { marginBottom: '8px' }, onSubmit: async (e) => {
                e.preventDefault();
                if (teamName.trim() && await act({ op: 'createTeam', name: teamName.trim() }, null)) { setTeamForm(false); setTeamName(''); }
              } },
              h('input', { className: 'tmm-input', value: teamName, maxLength: 60, autoFocus: true, placeholder: t('teamName'), 'aria-label': t('teamName'), onChange: (e) => setTeamName(e.target.value) }),
              h('button', { type: 'submit', className: 'tmm-btn tmm-btn-primary', disabled: busy || !teamName.trim() }, t('create')),
              h('button', { type: 'button', className: 'tmm-btn', disabled: busy, onClick: () => { setTeamForm(false); setTeamName(''); } }, t('cancel'))) : null,
              h('div', { className: 'tmm-list' }, group.items.map((scope) => h(ScopeCard, {
                key: scope.id, t, scope, open: open === scope.id, onToggle: () => toggle(scope), detail: details[scope.id], busy, act, myEmail,
              })))) : null)) : null,
          AdSlot ? h('div', { className: 'tmm-section' }, h(AdSlot, { placement: 'memory-page' })) : null));
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'team-memory: dictionaries');
        const tBound = ctx.locale.bind(NS);
        const t = (key, vars) => tBound(key, vars);
        // Left sidebar entry「记忆」opens the full page; the same page is also in「设置 → 记忆」and the component settings.
        const ads = () => (ctx.get ? ctx.get('workbenchAds') : null);
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: () => ({ t, ads }) }, Page));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 63, locale: NS, label: () => tBound('panel'),
        }, PanelIcon));
        ctx.effect(() => () => {
          try {
            if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null);
          } catch (_error) { /* layout already gone */ }
        }, 'team-memory: release panel');
        // Opening the Workbench component page is optional (restricted peers lack the service).
        const settingsNavigation = () => {
          try {
            const navigation = ctx.get && ctx.get('workbenchSettingsNavigation');
            return navigation && typeof navigation.openComponent === 'function' ? navigation : null;
          } catch (_error) { return null; }
        };
        const Settings = ({ view, t: tt }) => (view === 'summary' ? tt('settingsSummary') : h(Page, { t: tt, embedded: true }));
        const injectSettings = () => ({ t });
        try { ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: PKG }, PanelIcon)); } catch (_error) { /* legacy host: no section icon slot */ }
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: PKG, order: 175, locale: NS, label: () => tBound('title'), inject: injectSettings,
        }, Settings));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: ROW_ID, locale: NS, inject: injectSettings,
        }, Settings));
        for (const bundle of [WORKBENCH, PKG]) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config', key: bundle + '#' + ROW_ID, locale: NS, inject: injectSettings,
          }, Settings));
        }
        ctx.effect(() => {
          if (typeof document === 'undefined') return () => {};
          const style = document.createElement('style');
          style.setAttribute('data-team-memory', 'conversation');
          style.textContent = BAR_STYLE + '\n' + '.tmm-chevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .15s ease}@media (prefers-reduced-motion:reduce){.tmm-chevron{transition:none}}';
          document.head.appendChild(style);
          return () => { style.remove(); };
        }, 'team-memory: conversation styles');
        const openPage = (datasetId) => {
          requestFocus(datasetId);
          try { ctx.layout.selectPanel(PANEL_ID); return; } catch (_error) { /* layout unavailable: fall back to settings */ }
          const navigation = settingsNavigation();
          if (navigation) navigation.openComponent(ROW_ID);
        };
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: 'team-memory/turn-bar', order: 95, locale: NS,
          inject: (sessionId) => ({ t, sessionId: typeof sessionId === 'string' ? sessionId : null, openPage, ads }),
        }, TurnBar));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions', id: 'team-memory/save', order: 95, locale: NS,
          inject: (sessionId) => ({ t, sessionId: typeof sessionId === 'string' ? sessionId : null }),
        }, SaveReply));
      },
    };
  },
});
