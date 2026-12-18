window.__ModuleLoader__.load({
  id: '@dsh-local/architecture-map',
  factory(require) {
    /*@@MODULE ../ui-kit/src/settings-icon.js as SettingsIcons@@*/
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useMemo, useRef, useState } = React;

    const NS = 'dshLocal.architectureMap';
    const VIEW_ID = 'architecture-map';
    const API_PATH = 'api/architecture-map';
    const POLL_RUNNING_MS = 1500;
    const POLL_IDLE_MS = 15000;
    const POLL_AWAIT_MS = 3000;
    const AWAIT_MS = 30 * 60 * 1000;
    const AI_PER_PAGE = 8;

    // ---- pure view model (inlined by build.mjs) ----
    /*@@MODULE src/view-model.js as VM@@*/
    // ---- shared controls (plugins/ui-kit, inlined by build.mjs) ----
    /*@@MODULE ../ui-kit/src/tab-order.js as TabOrderKit@@*/
    /*@@MODULE ../ui-kit/src/wb-css.js as WbCss@@*/
    /*@@MODULE ../ui-kit/src/wb-tip.js as WbTipKit@@*/
    const { WbTip } = WbTipKit.createWbTip(React);
    /*@@MODULE ../ui-kit/src/wb-tabs.js as WbTabsKit@@*/
    /*@@MODULE ../ui-kit/src/wb-viewport.js as WbViewport@@*/
    /*@@MODULE ../ui-kit/src/wb-icons.js as WbIcons@@*/
    /*@@MODULE ../ui-kit/src/wb-settings.js as WbSettings@@*/
    // Plugin-local page cache (ui-kit/local-cache.js, A4A-2252): the project list and each project's graph open with the last read at
    // once, also after a page refresh; the loaders below are the only writers, and a failed load keeps what is shown. Oversize graphs
    // (over 400 KB) are kept in memory only.
    /*@@MODULE ../ui-kit/src/local-cache.js as LocalCache@@*/
    const mapCache = LocalCache.createLocalCache({ namespace: 'architecture-map', ttlMs: 30000 });
    /*@@MODULE ../ui-kit/src/wb-select.js as WbSelectKit@@*/
    /*@@MODULE ../ui-kit/src/model-picker.js as ModelPickerKit@@*/
    const WbSelect = WbSelectKit.createWbSelect(React);
    const { ModelRouteField } = ModelPickerKit.createModelRouteField(React, WbSelect);
    const WbTabs = WbTabsKit.createWbTabs(React);

    // The public icon seam starts at 0.2.2; preserve rc.4's native fallback.
    function supportsSettingsIcons() {
      const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(window.__DSH_BOOT__?.release?.version || ''));
      return !match || Number(match[1]) > 0 || Number(match[2]) > 2 || (Number(match[2]) === 2 && Number(match[3]) >= 2);
    }

    // ---- locale ----
    const zh = {
      tab: '架构图',
      settingsTitle: '架构图',
      sep: '；',
      project: '项目',
      projectCurrent: '（当前工作区）',
      refresh: '刷新',
      generating: '生成中…',
      schedule: '定时',
      every: '每 {n}',
      minutes: '{n} 分钟',
      hours: '{n} 小时',
      day: '1 天',
      generatedAt: '生成于 {time}',
      byTrigger: { manual: '手动', schedule: '定时' },
      tookSeconds: '用时 {s} 秒',
      failed: '{time} 生成失败：{msg}',
      failedKeeps: '仍显示 {time} 生成的图',
      tree: '目录树',
      architecture: '架构',
      class: '类',
      treeCounts: '{a} 个文件 · {b} 个目录',
      architectureCounts: '{a} 个模块 · {b} 条依赖',
      classCounts: '{a} 个类型 · {b} 条继承/实现',
      inferredCount: '其中 {n} 条推断',
      search: '搜索节点、路径或成员',
      page: '分页',
      fullscreen: '全屏',
      exitFullscreen: '退出全屏',
      rendering: '正在绘制…',
      renderFailed: '这一页没有画出来：{msg}',
      omitted: '{n} 条关系未显示',
      legendInferredClass: '标「推断」的为推断关系',
      openPage: '打开分页',
      modules: '{n} 个模块',
      settingsUnavailable: '设置暂不可用，请在 DSH 插件中启用或重新加载 Workbench。', lineStyles: '连线说明', total: '当前图总量',
      moreRelations: '更多关系', moreEvidence: '更多依据', backCanvas: '返回画布',
      dependsOn: '依赖',
      usedBy: '被依赖',
      searchCount: '{i}/{n}',
      searchNone: '无匹配',
      legendFact: '代码事实',
      legendInferred: '推断关系',
      openFile: '打开源码',
      members: '成员',
      files: '文件',
      evidence: '依据',
      unresolved: '未解析的父类型',
      truncated: '已截断',
      noProject: '当前会话没有工作区目录。选择或打开一个工作区后再生成架构图。',
      loadFailed: '读取失败：{msg}',
      retry: '重试',
      firstRun: '正在生成第一张图…',
      noGraph: '未生成',
      loading: '正在读取…',
      generate: '生成',
      externals: '外部依赖',
      pythonMissing: '未找到 Python 解释器，Python 文件只列入目录树',
      pythonFailed: 'Python 分析失败，Python 文件只列入目录树',
      openUnavailable: '右侧栏不可用；文件位置：{path}:{line}',
      kind: { dir: '目录', file: '文件', module: '模块', group: '包', class: '类', abstract: '抽象类', interface: '接口', enum: '枚举', root: '项目', more: '未展开的文件' },
      edgeKind: { import: '依赖', extends: '继承', implements: '实现', contains: '包含' },
      factInferred: { fact: '事实（从代码读出）', inferred: '推断（按名称或模块路径匹配）' },
      invalid: '语法错误，未提取该文件的关系',
      aiGroup: 'AI 生成',
      stale: '可能过时',
      staleTitle: '项目在生成这张图之后有新提交',
      ask: '让AI生成',
      askType: '类型',
      askNote: '说明（可选）',
      askNotePlaceholder: '例如：从点击刷新到出图的调用过程',
      askSubmit: '在新对话中生成',
      cancel: '取消',
      askStarted: '已在新对话中请求生成；保存后会出现在「AI 生成」组',
      askOpenFailed: '已开启对话，但无法自动切换过去，请在对话列表中打开',
      regenerate: '重新生成',
      remove: '删除',
      confirmRemove: '确认删除',
      aiMeta: '{type} · 生成于 {time}',
      aiCode: '代码 {head}',
      aiDirty: '含未提交改动',
      aiNoSource: '没有源码引用',
      prevPage: '上一页',
      nextPage: '下一页',
      aiWaiting: '等待对话保存图…',
      openModelSettings: '打开设置',
      modelSlot: '生成架构图的对话',
      modelProvider: '提供商',
      modelModel: '模型',
      modelLevel: '思考等级',
      modelLevelDefault: '模型默认',
      modelLevelNone: '无等级',
      modelGone: '（已不可用）',
      modelUnset: '尚未选择模型，生成架构图不可用',
      modelNoCatalog: '宿主没有可用的模型目录',
      modelFollowGlobal: '跟随全局默认模型',
      modelCustom: '单独选择模型',
      modelGlobalUnavailable: '全局默认模型未设置或不可用。请在「插件 → Workbench」设置中选择可用的默认模型，或关闭跟随并单独选择。',
      modelLoadFailed: '无法读取模型设置，请重试打开配置页。',
      settingsTabModel: '模型', settingsTabRuntime: '运行环境', settingsSummary: '数据源已配置',
      settingsDataDir: '数据目录', settingsDataDirCurrent: '当前数据目录',
      settingsDataDirTip: '**此处只读**\n不切换目录，也不迁移数据。\n\n**如何变更目录**\n1. 修改 Cordis 的 `root` 配置\n2. 重新加载组件\n\n旧数据不会自动移动或删除。',
      settingsPython: 'Python 解释器', settingsPythonAuto: '自动检测', settingsPythonTip: '**留空即自动检测**\n保存后需重新加载组件才生效，刷新页面不会应用。',
      settingsSave: '保存设置', settingsSaving: '保存中…', settingsUndo: '撤销', settingsPendingReload: '待重新加载',
      settingsLoadFailed: '无法读取设置，请重试打开配置页。', settingsSaved: '已保存，待重新加载组件后生效。',
    };
    const en = {
      tab: 'Architecture',
      settingsTitle: 'Architecture map',
      sep: '; ',
      project: 'Project',
      projectCurrent: ' (current workspace)',
      refresh: 'Refresh',
      generating: 'Generating…',
      schedule: 'Schedule',
      every: 'Every {n}',
      minutes: '{n} min',
      hours: '{n} h',
      day: '1 day',
      generatedAt: 'Generated {time}',
      byTrigger: { manual: 'manual', schedule: 'scheduled' },
      tookSeconds: 'took {s}s',
      failed: 'Generation failed at {time}: {msg}',
      failedKeeps: 'showing the map generated {time}',
      tree: 'Directory tree',
      architecture: 'Architecture',
      class: 'Classes',
      treeCounts: '{a} files · {b} directories',
      architectureCounts: '{a} modules · {b} dependencies',
      classCounts: '{a} types · {b} inheritance links',
      inferredCount: '{n} inferred',
      search: 'Search nodes, paths or members',
      page: 'Page',
      fullscreen: 'Full screen',
      exitFullscreen: 'Exit full screen',
      rendering: 'Drawing…',
      renderFailed: 'This page could not be drawn: {msg}',
      omitted: '{n} relations not shown',
      legendInferredClass: 'Relations labelled 推断 are inferred',
      openPage: 'Open page',
      modules: '{n} modules',
      settingsUnavailable: 'Settings unavailable. Enable or reload Workbench in DSH Plugins.', lineStyles: 'Line styles', total: 'Diagram total',
      moreRelations: 'More relations', moreEvidence: 'More evidence', backCanvas: 'Back to canvas',
      dependsOn: 'Depends on',
      usedBy: 'Used by',
      searchCount: '{i}/{n}',
      searchNone: 'No match',
      legendFact: 'Read from code',
      legendInferred: 'Inferred',
      openFile: 'Open source',
      members: 'Members',
      files: 'Files',
      evidence: 'Evidence',
      unresolved: 'Unresolved base types',
      truncated: 'Truncated',
      noProject: 'This session has no workspace directory. Choose or open a workspace to generate a map.',
      loadFailed: 'Could not load: {msg}',
      retry: 'Retry',
      firstRun: 'Generating the first map…',
      noGraph: 'Not generated',
      loading: 'Loading…',
      generate: 'Generate',
      externals: 'External dependencies',
      pythonMissing: 'No Python interpreter found; Python files are only listed in the tree',
      pythonFailed: 'Python analysis failed; Python files are only listed in the tree',
      openUnavailable: 'Right sidebar unavailable; file: {path}:{line}',
      kind: { dir: 'Directory', file: 'File', module: 'Module', group: 'Package', class: 'Class', abstract: 'Abstract class', interface: 'Interface', enum: 'Enum', root: 'Project', more: 'Folded files' },
      edgeKind: { import: 'Dependency', extends: 'Extends', implements: 'Implements', contains: 'Contains' },
      factInferred: { fact: 'Fact (read from code)', inferred: 'Inferred (matched by name or module path)' },
      invalid: 'Syntax error; relations of this file were not extracted',
      aiGroup: 'AI generated',
      stale: 'May be outdated',
      staleTitle: 'The project has new commits since this diagram was generated',
      ask: 'Ask AI to draw',
      askType: 'Type',
      askNote: 'Note (optional)',
      askNotePlaceholder: 'e.g. the calls from Refresh to a drawn map',
      askSubmit: 'Generate in a new conversation',
      cancel: 'Cancel',
      askStarted: 'Requested in a new conversation; the diagram appears under “AI generated” once saved',
      askOpenFailed: 'Conversation opened, but could not switch to it; open it from the conversation list',
      regenerate: 'Regenerate',
      remove: 'Delete',
      confirmRemove: 'Confirm delete',
      aiMeta: '{type} · generated {time}',
      aiCode: 'code {head}',
      aiDirty: 'uncommitted changes',
      aiNoSource: 'No source reference',
      prevPage: 'Previous page',
      nextPage: 'Next page',
      aiWaiting: 'Waiting for the conversation to save…',
      openModelSettings: 'Open settings',
      modelSlot: 'Conversation that draws diagrams',
      modelProvider: 'Provider',
      modelModel: 'Model',
      modelLevel: 'Level',
      modelLevelDefault: 'Model default',
      modelLevelNone: 'No levels',
      modelGone: ' (unavailable)',
      modelUnset: 'No model selected; drawing diagrams is unavailable',
      modelNoCatalog: 'The host has no model catalog',
      modelFollowGlobal: 'Follow the global default model',
      modelCustom: 'Choose a custom model',
      modelGlobalUnavailable: 'The global default model is unset or unavailable. Set an available default under Plugins → Workbench, or turn off following and choose a custom model.',
      modelLoadFailed: 'Could not read the model settings; reopen the settings page to retry.',
      settingsTabModel: 'Model', settingsTabRuntime: 'Runtime', settingsSummary: 'Data source configured',
      settingsDataDir: 'Data directory', settingsDataDirCurrent: 'Current data directory',
      settingsDataDirTip: '**Read-only here**\nThe directory is not switched and no data is migrated.\n\n**To change it**\n1. Edit the Cordis `root` setting\n2. Reload the component\n\nExisting data is neither moved nor deleted.',
      settingsPython: 'Python interpreter', settingsPythonAuto: 'Auto-detect', settingsPythonTip: '**Empty means auto-detect**\nA saved value applies after the component is reloaded, not after a page refresh.',
      settingsSave: 'Save settings', settingsSaving: 'Saving…', settingsUndo: 'Undo', settingsPendingReload: 'Pending reload',
      settingsLoadFailed: 'Could not read the settings; reopen the settings page to retry.', settingsSaved: 'Saved. Applies after the component is reloaded.',
    };
    /** Flatten nested groups (kind: { dir }) into dotted keys (kind.dir), the shape the locale service resolves. */
    function flatten(dict, prefix, out) {
      const target = out || {};
      for (const [k, v] of Object.entries(dict)) {
        if (v && typeof v === 'object') flatten(v, (prefix || '') + k + '.', target);
        else target[(prefix || '') + k] = v;
      }
      return target;
    }
    function fill(text, values) {
      return String(text).replace(/\{(\w+)\}/g, (_m, k) => (values && values[k] !== undefined ? String(values[k]) : '{' + k + '}'));
    }

    // ---- Host channel ----
    function apiFetch(input, init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      if (transport && typeof transport.fetch === 'function') return transport.fetch(input, init);
      return globalThis.fetch(input, init);
    }
    async function callApi(body, signal) {
      const response = await apiFetch(API_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        credentials: 'same-origin',
        ...(signal ? { signal } : {}),
      });
      let payload = null;
      try {
        payload = await response.json();
      } catch (_error) {
        payload = null;
      }
      if (!payload || payload.ok !== true) {
        const error = new Error((payload && payload.error && payload.error.message) || 'HTTP ' + response.status);
        error.code = payload && payload.error ? payload.error.code : 'http/' + response.status;
        throw error;
      }
      return payload;
    }

    // Bounded project/graph reads only: cancellation never targets generation or scheduling.
    async function readApi(body, controller) {
      let timer, onAbort;
      try {
        return await Promise.race([callApi(body, controller.signal), new Promise((_, reject) => {
          onAbort = () => reject(new Error('读取已取消'));
          controller.signal.addEventListener('abort', onAbort, { once: true });
          timer = setTimeout(() => { reject(new Error('读取超时')); controller.abort(); }, 15000);
        })]);
      } finally { clearTimeout(timer); if (onAbort) controller.signal.removeEventListener('abort', onAbort); }
    }

    // ---- theme (resolved host tokens, handed to the diagram frame, which cannot read the page's CSS variables) ----
    function parseColor(value) {
      const m = /rgba?\(([^)]+)\)/.exec(value || '');
      if (m) return m[1].split(',').slice(0, 3).map((x) => parseFloat(x));
      const hex = /^#([0-9a-f]{6})$/i.exec((value || '').trim());
      if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
      return null;
    }
    function readTheme(el) {
      const style = getComputedStyle(el || document.body);
      const pick = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
      const bg = pick('--dsw-alias-bg-base', '#ffffff');
      const rgb = parseColor(bg);
      const dark = rgb ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.4 : false;
      return {
        dark,
        bg,
        text: pick('--dsw-alias-label-primary', dark ? '#e6e6e6' : '#1f1f1f'),
        sub: pick('--dsw-alias-label-secondary', dark ? '#a8a8a8' : '#5c5c5c'),
        border: pick('--dsw-alias-border-l3', dark ? '#4a4a4a' : '#c9c9c9'),
        grid: pick('--dsw-alias-border-l2', dark ? '#383838' : '#e3e3e3'),
        layer: pick('--dsw-alias-bg-layer-1', dark ? '#262626' : '#ffffff'),
        hover: pick('--dsw-alias-interactive-bg-hover', dark ? '#303030' : '#f2f2f2'),
        accent: pick('--dsw-alias-state-business-primary', '#247bbf'),
        warn: pick('--dsw-alias-state-warn-primary', '#d9822b'),
        error: pick('--dsw-alias-state-error-primary', '#e5484d'),
      };
    }


    // ---- components ----
    function Icon({ d, size }) {
      return h('svg', { width: size || 16, height: size || 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        (Array.isArray(d) ? d : [d]).map((p, i) => h('path', { key: i, d: p })));
    }
    // 页头图标：同一套 24 格线条图（plugins/ui-kit/src/wb-icons.js）。
    function HeaderIcon({ name }) {
      return WbIcons.wbIcon(h, name === 'refresh' ? 'refresh' : 'settings');
    }
    const ICON = {
      settings: ['M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
      search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
      file: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'],
      close: ['M6 6l12 12', 'M18 6L6 18'],
      expand: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
      shrink: ['M9 4v5H4', 'M15 4v5h5', 'M9 20v-5H4', 'M15 20v-5h5'],
      folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
      spark: ['M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z', 'M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z'],
      trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'],
      chevron: 'M6 9l6 6 6-6',
      left: 'M15 6l-6 6 6 6',
      right: 'M9 6l6 6-6 6',
    };

    function SourceLink({ path, line, onOpen, t, label }) {
      if (!path) return null;
      return h('button', { type: 'button', className: 'amp-src', title: t('openFile') + ' ' + path + ':' + (line || 1), onClick: () => onOpen(path, line || 1) },
        h(Icon, { d: ICON.file, size: 13 }), h('span', null, label || path + ':' + (line || 1)));
    }

    /** Bounded initial render with continuation through every existing item. */
    function MoreList({ items, size, render, label }) {
      const [shown, setShown] = useState(size);
      return h(React.Fragment, null, items.slice(0, shown).map(render),
        shown < items.length ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm amp-more', onClick: () => setShown((n) => n + size) }, label + ' (' + Math.min(shown, items.length) + '/' + items.length + ')') : null);
    }

    /** Dependencies of one module from the stored diagram (every import, including those a page leaves undrawn). */
    function Dependencies({ diagram, nodeId, index, t, onOpen }) {
      if (!diagram) return null;
      const out = (diagram.edges || []).filter((e) => e.source === nodeId);
      const inn = (diagram.edges || []).filter((e) => e.target === nodeId);
      const name = (id) => {
        const n = index.get(id);
        return n ? n.dir || n.label : id;
      };
      const block = (title, edges, other) => (edges.length ? h('div', { className: 'amp-section' },
        h('div', { className: 'amp-section-title' }, title + ' (' + edges.length + ')'),
        h(MoreList, { key: nodeId + other, items: edges, size: 24, label: t('moreRelations'), render: (e) => h('div', { key: e.id, className: 'amp-dep', 'data-edge-id': e.id },
          h('div', { className: 'amp-dep-head' }, h('span', { title: name(e[other]) }, name(e[other])), h('span', { className: 'amp-badge amp-' + e.evidence }, (e.count > 1 ? '×' + e.count + ' ' : '') + (e.evidence === 'inferred' ? t('legendInferred') : t('legendFact')))),
          h(MoreList, { key: nodeId + e.id, items: e.refs || [], size: 4, label: t('moreEvidence'), render: (r, i) => h('div', { key: i, className: 'amp-ref' }, h(SourceLink, { path: r.path, line: r.line, onOpen, t })) })) })) : null);
      return h(React.Fragment, null, block(t('dependsOn'), out, 'target'), block(t('usedBy'), inn, 'source'));
    }

    function Details({ selected, index, graph, t, onOpen, onClose, onPage }) {
      if (!selected || !selected.target) return null;
      const target = selected.target;
      const head = (title) => h('div', { className: 'amp-details-head' },
        h('strong', { title }, title),
        h('button', { type: 'button', className: 'wb-icon-btn', 'aria-label': t('backCanvas'), title: t('backCanvas'), onClick: onClose }, h(Icon, { d: ICON.left, size: 16 })));
      const pageButton = target.page ? h('button', { type: 'button', className: 'wb-btn', onClick: () => onPage(target.page) }, h(Icon, { d: ICON.folder, size: 14 }), t('openPage')) : null;
      if (!target.node) {
        return h('aside', { className: 'amp-details' }, head(target.dir || ''),
          h('div', { className: 'amp-details-sub' }, fill(t('modules'), { n: target.modules || 0 })),
          pageButton);
      }
      const n = index.get(target.node);
      if (!n) return null;
      const arch = ((graph && graph.diagrams) || []).find((d) => d.id === 'architecture');
      return h('aside', { className: 'amp-details' },
        head(n.label),
        h('div', { className: 'amp-details-sub' }, t('kind.' + n.kind)),
        target.path ? h(SourceLink, { path: target.path, line: target.line, onOpen, t }) : (n.path ? h('div', { className: 'amp-dim' }, n.path) : null),
        pageButton,
        n.status === 'invalid' ? h('div', { className: 'amp-badge amp-error' }, t('invalid') + (n.error ? ' (' + n.error.message + ')' : '')) : null,
        n.members && n.members.length ? h('div', { className: 'amp-section' }, h('div', { className: 'amp-section-title' }, t('members') + (n.membersMore ? ' (+' + n.membersMore + ')' : '')),
          n.members.map((m, i) => h('div', { key: i, className: 'amp-ref' }, h(SourceLink, { path: n.path, line: m.line, onOpen, t, label: (m.static ? 'static ' : '') + m.name + (m.kind === 'method' || m.kind === 'constructor' ? '()' : '') + '  :' + m.line })))) : null,
        n.heritage && n.heritage.some((x) => !x.resolved) ? h('div', { className: 'amp-section' }, h('div', { className: 'amp-section-title' }, t('unresolved')),
          n.heritage.filter((x) => !x.resolved).map((x, i) => h('div', { key: i, className: 'amp-ref' }, h(SourceLink, { path: n.path, line: x.line, onOpen, t, label: (x.kind === 'implements' ? 'implements ' : 'extends ') + x.name })))) : null,
        n.kind === 'module' ? h(Dependencies, { diagram: arch, nodeId: n.id, index, t, onOpen }) : null,
        n.fileList && n.fileList.length ? h('div', { className: 'amp-section' }, h('div', { className: 'amp-section-title' }, t('files') + ' (' + n.files + ')'),
          n.fileList.map((f) => h('div', { key: f, className: 'amp-ref' }, h(SourceLink, { path: f, line: 1, onOpen, t, label: f.slice(f.lastIndexOf('/') + 1) })))) : null);
    }

    /** Details of a node of an AI-generated diagram: its label and, when the AI gave one, the source reference. */
    function AiDetails({ selected, diagram, t, onOpen, onClose }) {
      const target = selected.target;
      return h('aside', { className: 'amp-details' },
        h('div', { className: 'amp-details-head' },
          h('strong', { title: target.label }, target.label),
          h('button', { type: 'button', className: 'wb-icon-btn', 'aria-label': t('backCanvas'), title: t('backCanvas'), onClick: onClose }, h(Icon, { d: ICON.left, size: 16 }))),
        h('div', { className: 'amp-details-sub' }, diagram ? diagram.name + ' · ' + t('aiGroup') : t('aiGroup')),
        target.path ? h(SourceLink, { path: target.path, line: target.line, onOpen, t }) : h('div', { className: 'amp-dim' }, t('aiNoSource')));
    }

    /** Type picker for the AI panel: the shared select with the purpose line under each option. */
    function TypePicker({ types, value, onChange, label }) {
      const options = useMemo(() => types.map((x) => ({ value: x.type, label: x.name, description: x.purpose })), [types]);
      return h(WbSelect, { className: 'amp-picker', options, value, onChange, 'aria-label': label });
    }

    /** 「让 AI 生成…」: choose a type, add a note, open a conversation in the project that asks for the diagram. */
    function AskPanel({ types, t, busy, model, onSettings, onSubmit, onClose }) {
      const blocked = Boolean(model && !model.ready);
      const [type, setType] = useState(types[0] ? types[0].type : '');
      const [note, setNote] = useState('');
      const panelRef = useRef(null);
      useEffect(() => {
        const onDown = (e) => { if (panelRef.current && !panelRef.current.contains(e.target) && !(e.target.closest && e.target.closest('.amp-ask-toggle'))) onClose(); };
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey);
        return () => {
          document.removeEventListener('pointerdown', onDown, true);
          document.removeEventListener('keydown', onKey);
        };
      }, [onClose]);
      return h('form', { className: 'amp-ask', ref: panelRef, onSubmit: (e) => { e.preventDefault(); if (type && !busy && !blocked) onSubmit(type, note.trim()); } },
        h('div', { className: 'amp-ask-row' }, h('span', { className: 'amp-ask-label', 'aria-hidden': 'true' }, t('askType')), h(TypePicker, { types, value: type, onChange: setType, label: t('askType') })),
        h('label', { className: 'amp-ask-row' }, h('span', { className: 'amp-ask-label' }, t('askNote')),
          h('input', { className: 'wb-input', value: note, maxLength: 500, placeholder: t('askNotePlaceholder'), onChange: (e) => setNote(e.target.value) })),
        blocked ? h('div', { className: 'amp-ask-blocked', role: 'alert' }, h('span', null, model.message), h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: onSettings }, t('openModelSettings'))) : null,
        h('div', { className: 'amp-ask-actions' },
          h('button', { type: 'button', className: 'wb-btn', onClick: onClose }, t('cancel')),
          h('button', { type: 'submit', className: 'wb-btn wb-btn-primary', disabled: !type || busy || blocked, 'aria-busy': busy ? 'true' : 'false' }, h(Icon, { d: ICON.spark, size: 14 }), t('askSubmit'))));
    }

    /** The Archify page in an opaque-origin sandbox: scripts only from its own pinned HTML (CSP inside), no network. */
    function DiagramFrame({ html, frameRef, title }) {
      return h('iframe', { ref: frameRef, className: 'amp-frame', title, srcDoc: html, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer' });
    }

    function intervalLabel(t, minutes) {
      if (minutes >= 1440) return t('day');
      if (minutes >= 60) return fill(t('hours'), { n: minutes / 60 });
      return fill(t('minutes'), { n: minutes });
    }

    function storedProject(sessionId) {
      try {
        return window.sessionStorage.getItem('dsh-architecture-map:' + sessionId) || '';
      } catch (_error) {
        return '';
      }
    }
    function storeProject(sessionId, key) {
      try {
        window.sessionStorage.setItem('dsh-architecture-map:' + sessionId, key);
      } catch (_error) {
        // private mode: selection lasts for this mount only
      }
    }

    // Rendered pages kept in memory (each is a whole HTML document, so only a few) and the camera of each page.
    const PAGE_CACHE = new Map();
    const PAGE_CACHE_LIMIT = 8;
    const CAMERAS = new Map();
    // Projects with a generation request in flight: { known: ids listed when it was sent, until }. Module-level so the
    // view of any conversation on that project selects the new diagram when it appears.
    const AWAITING = new Map();
    function cachePage(id, record) {
      PAGE_CACHE.delete(id);
      PAGE_CACHE.set(id, record);
      while (PAGE_CACHE.size > PAGE_CACHE_LIMIT) PAGE_CACHE.delete(PAGE_CACHE.keys().next().value);
    }

    function themeMessage(theme) {
      return { type: 'archify-theme', dark: theme.dark, colors: { bg: theme.bg, panel: theme.layer, text: theme.text, muted: theme.sub, border: theme.grid } };
    }

    /** Workbench 广告位（可选服务 workbenchAds，Linear FDE-8）；没有服务时为 null。 */
    function adSlotOf(ctx) {
      try {
        const service = ctx && typeof ctx.get === 'function' ? ctx.get('workbenchAds') : null;
        return service && typeof service.AdSlot === 'function' ? service.AdSlot : null;
      } catch (_error) {
        return null;
      }
    }

    function ArchitectureView({ sessionId, ctx, t, visible = true, adPlacement = 'architecture-map' }) {
      const [projects, setProjects] = useState(() => { const hit = mapCache.read('projects:' + sessionId); return hit ? hit.value.projects : null; });
      const [intervals, setIntervals] = useState([15, 30, 60, 180, 360, 720, 1440]);
      const [loadError, setLoadError] = useState(null);
      const [key, setKey] = useState(() => {
        const cached = mapCache.read('projects:' + sessionId)?.value;
        const rows = cached?.projects || [];
        const remembered = storedProject(sessionId);
        return rows.find(p => p.key === remembered)?.key || rows.find(p => p.key === cached?.currentKey)?.key || rows[0]?.key || '';
      });
      const [graphRead, setGraphRead] = useState('loading');
      const projectReadRef = useRef(null);
      const graphReadRef = useRef(null);
      const [graph, setGraph] = useState(null);
      const [views, setViews] = useState([]);
      const [status, setStatus] = useState(null);
      const [active, setActive] = useState('architecture');
      const [pageByKind, setPageByKind] = useState({});
      const [frame, setFrame] = useState(null);
      const [selected, setSelected] = useState(null);
      const [query, setQuery] = useState('');
      const [searchOpen, setSearchOpen] = useState(false);
      const [searchShown, setSearchShown] = useState(12);
      const [matchIndex, setMatchIndex] = useState(0);
      const [notice, setNotice] = useState('');
      const [theme, setTheme] = useState(null);
      const [fullscreen, setFullscreen] = useState(false);
      const settings = () => { if (!openInstallationSettings(ctx)) setNotice(t('settingsUnavailable')); };
      const [ai, setAi] = useState([]);
      const [aiTypes, setAiTypes] = useState([]);
      const [asking, setAsking] = useState(false);
      const [aiModel, setAiModel] = useState(null);
      const [askBusy, setAskBusy] = useState(false);
      const [aiCards, setAiCards] = useState(0);
      const [confirmId, setConfirmId] = useState(null);
      const [awaitTick, setAwaitTick] = useState(0);
      const aiRef = useRef([]);
      aiRef.current = ai;
      const rootRef = useRef(null);
      // 会话标签里量出固定高度：工具栏固定，画布取满剩余高度（plugins/ui-kit/src/wb-viewport.js）；右侧栏席位不在会话滚动区里，什么也不做。
      React.useLayoutEffect(() => WbViewport.bindConversationViewport(rootRef.current), []);
      const scheduleRef = useRef(null);
      useEffect(() => {
        // The schedule popover is a <details>: close it on a click outside, Escape, or focus moving into the diagram iframe
        // (clicks inside the iframe never reach this document, but the window loses focus).
        const close = (e) => {
          const el = scheduleRef.current;
          if (!el || !el.open) return;
          if (e.type === 'keydown' ? e.key === 'Escape' : e.type === 'blur' || !el.contains(e.target)) el.open = false;
        };
        document.addEventListener('pointerdown', close, true);
        document.addEventListener('keydown', close, true);
        window.addEventListener('blur', close);
        return () => {
          document.removeEventListener('pointerdown', close, true);
          document.removeEventListener('keydown', close, true);
          window.removeEventListener('blur', close);
        };
      }, []);
      const wrapRef = useRef(null);
      const frameRef = useRef(null);
      const detailFocus = useRef(null);
      useEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const canvas = root.querySelector('.amp-canvas-wrap');
        const sync = () => {
          const narrow = root.clientWidth <= 720;
          if (canvas) { canvas.inert = !!selected && narrow; canvas.setAttribute('aria-hidden', selected && narrow ? 'true' : 'false'); }
        };
        sync();
        const observer = new ResizeObserver(sync); observer.observe(root);
        if (selected && root.clientWidth <= 720) {
          detailFocus.current = document.activeElement;
          root.querySelector('.amp-details-head button')?.focus();
        } else if (!selected && detailFocus.current) {
          root.querySelector('.amp-search input')?.focus(); detailFocus.current = null;
        }
        return () => { observer.disconnect(); if (canvas) { canvas.inert = false; canvas.removeAttribute('aria-hidden'); } };
      }, [selected]);
      const pendingFocus = useRef(null);
      const keyRef = useRef('');
      keyRef.current = key;

      const loadProjects = useCallback(async () => {
        projectReadRef.current?.abort();
        const controller = new window.AbortController();
        projectReadRef.current = controller;
        setLoadError(null);
        try {
          const r = await readApi({ op: 'projects', sessionId }, controller);
          if (controller.signal.aborted || projectReadRef.current !== controller) return;
          mapCache.write('projects:' + sessionId, r);
          setProjects(r.projects);
          if (r.intervals) setIntervals(r.intervals);
          if (r.aiTypes) setAiTypes(r.aiTypes);
          const remembered = storedProject(sessionId);
          const pick = r.projects.find((p) => p.key === remembered)?.key || r.projects.find((p) => p.key === r.currentKey)?.key || r.projects[0]?.key || '';
          setKey((k) => (k && r.projects.some((p) => p.key === k) ? k : pick));
        } catch (e) {
          if (projectReadRef.current === controller) setLoadError(e.message || String(e));
        }
      }, [sessionId]);

      useEffect(() => {
        if (visible !== false) loadProjects();
        return () => { projectReadRef.current?.abort(); projectReadRef.current = null; };
      }, [loadProjects, visible]);

      /** Whether the conversations the plugin opens have a usable model (chosen in the plugin settings); read on open and when the ask panel opens. */
      const loadAiModel = useCallback(async () => {
        try {
          const r = await callApi({ op: 'ai-model', sessionId });
          setAiModel(r.model || null);
          return r.model || null;
        } catch (_error) {
          return null;
        }
      }, [sessionId]);
      useEffect(() => {
        loadAiModel();
      }, [loadAiModel]);
      useEffect(() => {
        if (asking) loadAiModel();
      }, [asking, loadAiModel]);

      useEffect(() => {
        if (rootRef.current) setTheme(readTheme(rootRef.current));
        const observer = new MutationObserver(() => {
          if (rootRef.current) setTheme((prev) => {
            const next = readTheme(rootRef.current);
            return prev && prev.bg === next.bg && prev.text === next.text && prev.accent === next.accent ? prev : next;
          });
        });
        for (const el of [document.documentElement, document.body]) observer.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-ds-dark-theme'] });
        return () => observer.disconnect();
      }, []);

      useEffect(() => {
        const onChange = () => setFullscreen(!!document.fullscreenElement && document.fullscreenElement === wrapRef.current);
        document.addEventListener('fullscreenchange', onChange);
        return () => document.removeEventListener('fullscreenchange', onChange);
      }, []);

      /** Apply a fresh AI list; select the diagram a pending generation request produced. */
      const applyAi = useCallback((k, list) => {
        if (keyRef.current !== k || !Array.isArray(list)) return;
        if (!VM.sameAiList(list, aiRef.current)) setAi(list);
        const waiting = AWAITING.get(k);
        if (!waiting) return;
        const fresh = VM.newAiDiagram(waiting.known, list);
        if (fresh) {
          AWAITING.delete(k);
          setActive(VM.aiKey(fresh.id));
          setSelected(null);
          setAiCards(0);
          setNotice('');
        } else if (waiting.until < Date.now()) AWAITING.delete(k);
      }, []);

      const loadGraph = useCallback(async (k) => {
        graphReadRef.current?.abort();
        const controller = new window.AbortController();
        graphReadRef.current = controller;
        setGraphRead('loading');
        setLoadError(null);
        try {
          const hit = mapCache.read('graph:' + sessionId + ':' + k);
          if (hit && keyRef.current === k) { applyAi(k, hit.value.ai || []); setGraph(hit.value.graph); setViews(hit.value.views || []); setStatus(hit.value.status); }
          const r = await readApi({ op: 'graph', sessionId, key: k }, controller);
          if (keyRef.current !== k || controller.signal.aborted || graphReadRef.current !== controller) return;
          mapCache.write('graph:' + sessionId + ':' + k, r);
          applyAi(k, r.ai || []);
          setGraph(r.graph);
          setViews(r.views || []);
          setStatus(r.status);
          setGraphRead('ready');
          setLoadError(null);
        } catch (e) {
          if (keyRef.current === k && graphReadRef.current === controller) { setGraphRead('error'); setLoadError(e.message || String(e)); }
        }
      }, [sessionId, applyAi]);

      // Reset project-owned state before committing a render with the new project selected.
      const [stateProject, setStateProject] = useState(key);
      if (stateProject !== key) {
        setStateProject(key);
        setLoadError(null);
        setAi([]);
        setAsking(false);
        setAiCards(0);
        setConfirmId(null);
        setGraph(null);
        setViews([]);
        setStatus(null);
        setGraphRead('loading');
        setSelected(null);
        setPageByKind({});
        setFrame(null);
        setQuery('');
        setNotice('');
      }
      useEffect(() => {
        if (!key || visible === false) return;
        storeProject(sessionId, key);
        loadGraph(key);
        return () => { graphReadRef.current?.abort(); graphReadRef.current = null; };
      }, [key, sessionId, loadGraph, visible]);

      // Poll: quickly while generating, slowly otherwise (picks up scheduled runs while the view is open).
      // A hidden instance (an inactive sidebar tab kept mounted) does not poll; it resumes when shown again.
      useEffect(() => {
        if (!key || !status || visible === false) return undefined;
        const running = !!status.running;
        const timer = setTimeout(async () => {
          try {
            const r = await callApi({ op: 'status', sessionId, key });
            if (keyRef.current !== key) return;
            const changed = r.status.generatedAt !== status.generatedAt || (r.status.lastError && (!status.lastError || r.status.lastError.at !== status.lastError.at));
            applyAi(key, r.ai);
            setStatus(r.status);
            if (changed && !r.status.running) loadGraph(key);
          } catch (_error) {
            // transient; the next poll retries
          }
        }, running ? POLL_RUNNING_MS : AWAITING.has(key) ? POLL_AWAIT_MS : POLL_IDLE_MS);
        return () => clearTimeout(timer);
      }, [key, status, sessionId, loadGraph, applyAi, awaitTick, visible]);

      const project = projects && projects.find((p) => p.key === key);
      // Responses are applied only while their project is still selected (a late reply never lands on another project).
      const refresh = async () => {
        const k = key;
        if (!k) return;
        try {
          const r = await callApi({ op: 'refresh', sessionId, key: k });
          if (keyRef.current === k) setStatus(r.status);
        } catch (e) {
          if (keyRef.current === k) setNotice(e.message || String(e));
        }
      };
      const setSchedule = async (patch) => {
        const k = key;
        if (!k || !status) return;
        const previous = status;
        const next = { enabled: patch.enabled !== undefined ? patch.enabled : status.schedule.enabled, intervalMinutes: patch.intervalMinutes || status.schedule.intervalMinutes };
        setStatus({ ...status, schedule: next });
        try {
          const r = await callApi({ op: 'schedule', sessionId, key: k, ...next });
          if (keyRef.current === k) setStatus(r.status);
        } catch (e) {
          if (keyRef.current === k) {
            setStatus(previous);
            setNotice(e.message || String(e));
          }
        }
      };
      /** Open a conversation in the project asking for a diagram (new, or a regeneration of an AI diagram). */
      const requestAi = async (body) => {
        const k = key;
        if (!k || askBusy) return;
        setAskBusy(true);
        const known = aiRef.current.map((d) => d.id);
        try {
          const r = await callApi({ op: 'ai-request', sessionId, key: k, ...body });
          AWAITING.set(k, { known, until: Date.now() + AWAIT_MS });
          let opened = false;
          try {
            const workspace = ctx.get('uiWorkspace');
            if (workspace && typeof workspace.openSession === 'function') {
              workspace.openSession(r.sessionId);
              opened = true;
            }
          } catch (_error) {
            opened = false;
          }
          if (keyRef.current === k) {
            setAsking(false);
            setNotice(opened ? t('askStarted') : t('askOpenFailed'));
            setAwaitTick((n) => n + 1);
          }
        } catch (e) {
          if (keyRef.current === k) setNotice(e.message || String(e));
          if (String(e.code || '').startsWith('model/')) loadAiModel();
        } finally {
          setAskBusy(false);
        }
      };
      const removeAi = async (id) => {
        const k = key;
        if (confirmId !== id) {
          setConfirmId(id);
          return;
        }
        setConfirmId(null);
        try {
          const r = await callApi({ op: 'ai-delete', sessionId, key: k, id });
          if (keyRef.current !== k) return;
          setAi(r.ai || []);
          if (active === VM.aiKey(id)) {
            setActive('architecture');
            setSelected(null);
          }
        } catch (e) {
          if (keyRef.current === k) setNotice(e.message || String(e));
        }
      };
      useEffect(() => {
        if (!confirmId) return undefined;
        const timer = setTimeout(() => setConfirmId(null), 4000);
        return () => clearTimeout(timer);
      }, [confirmId]);
      const closeAsk = useCallback(() => setAsking(false), []);

      const openSource = useCallback((path, line) => {
        if (!project) return;
        let sidebar = null;
        try {
          sidebar = ctx.get('sidebarRight');
        } catch (_error) {
          sidebar = null;
        }
        if (sidebar && typeof sidebar.openResource === 'function') {
          try {
            sidebar.openResource(VM.fileAddress(sessionId, project, path), { params: { line } });
            setNotice('');
            return;
          } catch (_error) {
            // fall through to the notice
          }
        }
        setNotice(fill(t('openUnavailable'), { path, line }));
      }, [project, sessionId, ctx, t]);

      const index = useMemo(() => VM.nodeIndex(graph), [graph]);
      const diagrams = (graph && graph.diagrams) || [];
      const kinds = graph ? diagrams.map((d) => d.id).filter((id) => VM.pagesOf(views, id).length) : ['tree', 'architecture', 'class'];
      const aiSelected = active.startsWith('ai:') ? ai.find((d) => VM.aiKey(d.id) === active) || null : null;
      const kind = aiSelected ? active : kinds.includes(active) ? active : kinds[0] || active;
      const generation = graph ? key + '|' + graph.generatedAt : '';
      const aiPageKey = aiSelected ? key + '|ai|' + aiSelected.id + '|' + aiSelected.createdAt : '';
      // An AI diagram is one page; its node map (labels, files) comes with the rendered page.
      const aiNodes = aiSelected && frame && frame.id === aiPageKey && frame.nodes ? frame.nodes : null;
      const scannedPages = useMemo(() => VM.pagesOf(views, kind), [views, kind]);
      const aiPages = useMemo(() => (aiSelected ? [{ id: 'ai-' + aiSelected.id, kind, title: aiSelected.title, nodes: aiNodes || {} }] : null), [aiSelected && aiSelected.id, aiSelected && aiSelected.title, kind, aiNodes]);
      const pages = aiPages || scannedPages;
      const page = aiPages ? aiPages[0] : pages.find((p) => p.id === pageByKind[kind]) || pages[0] || null;
      const pageKey = aiPages ? aiPageKey : page ? generation + '|' + page.id : '';
      const pageKeyRef = useRef('');
      pageKeyRef.current = pageKey;

      // The rendered page: the Host renders it on first request and caches it per generation.
      const loadPage = useCallback(async (k, id, cacheId) => {
        const cached = PAGE_CACHE.get(cacheId);
        if (cached) {
          setFrame({ ...cached, id: cacheId });
          return;
        }
        setFrame({ id: cacheId, loading: true });
        try {
          const r = id.startsWith('ai-') ? await callApi({ op: 'ai-view', sessionId, key: k, id: id.slice(3) }) : await callApi({ op: 'view', sessionId, key: k, viewId: id });
          if (pageKeyRef.current !== cacheId) return;
          if (!r.view.error) cachePage(cacheId, r.view);
          setFrame({ ...r.view, id: cacheId });
        } catch (e) {
          if (pageKeyRef.current === cacheId) setFrame({ id: cacheId, error: { message: e.message || String(e) } });
        }
      }, [sessionId]);

      useEffect(() => {
        if (page && (graph || aiSelected)) loadPage(key, page.id, pageKey);
      }, [pageKey]);

      const post = useCallback((message) => {
        const w = frameRef.current && frameRef.current.contentWindow;
        if (w) w.postMessage(message, '*');
      }, []);

      const goPage = useCallback((id) => {
        const target = views.find((v) => v.id === id);
        if (!target) return;
        setActive(target.kind);
        setPageByKind((m) => ({ ...m, [target.kind]: id }));
        setSelected(null);
      }, [views]);

      // Messages from the diagram frame: accepted only from that frame and only for nodes of the page it shows.
      useEffect(() => {
        const onMessage = (event) => {
          const message = VM.acceptFrameMessage(event, frameRef.current && frameRef.current.contentWindow, page);
          if (!message) return;
          if (message.type === 'archify-ready') {
            if (theme) post(themeMessage(theme));
            const camera = CAMERAS.get(pageKeyRef.current);
            if (pendingFocus.current && pendingFocus.current.page === pageKeyRef.current) {
              post({ type: 'archify-focus', id: pendingFocus.current.id });
              pendingFocus.current = null;
            } else if (camera && camera.mode === 'manual') post({ type: 'archify-restore', camera });
            else post({ type: 'archify-fit' });
          } else if (message.type === 'archify-camera') CAMERAS.set(pageKeyRef.current, message.camera);
          else if (message.type === 'archify-select') {
            const navigates = message.target && message.target.page && (!message.target.node || kind === 'tree');
            if (navigates) goPage(message.target.page);
            else setSelected(message.target ? { id: message.id, target: message.target } : null);
          } else if (message.type === 'archify-open') {
            if (message.target.path) openSource(message.target.path, message.target.line);
            else if (message.target.page) goPage(message.target.page);
          }
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
      }, [page, theme, kind, post, goPage, openSource]);

      useEffect(() => {
        if (theme) post(themeMessage(theme));
      }, [theme, post]);

      const matches = useMemo(() => VM.searchPages(pages, index, query), [pages, index, query]);
      const goMatch = useCallback((m) => {
        if (!m) return;
        if (page && m.viewId === page.id) post({ type: 'archify-focus', id: m.id });
        else {
          pendingFocus.current = { page: generation + '|' + m.viewId, id: m.id };
          goPage(m.viewId);
        }
        const target = page && m.viewId === page.id ? page : views.find((v) => v.id === m.viewId);
        if (target && target.nodes[m.id]) setSelected({ id: m.id, target: target.nodes[m.id] });
      }, [generation, page, post, goPage, views]);
      useEffect(() => {
        setMatchIndex(0);
        setSearchShown(12);
        setSearchOpen(!!query.trim());
      }, [query]);

      const toggleFullscreen = () => {
        const el = wrapRef.current;
        if (!el) return;
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
      };

      const line = VM.statusLine(status, graph);
      const running = line.kind === 'running';

      let statusText = loadError ? fill(t('loadFailed'), { msg: loadError }) : graphRead === 'loading' ? t('loading') : !graph && status ? t('noGraph') : '';
      if (line.kind === 'running') statusText = t('generating');
      if (line.kind === 'ready' && graphRead !== 'loading' && !loadError) {
        statusText = fill(t('generatedAt'), { time: VM.formatTime(line.generatedAt) });
        if (line.durationMs !== null && line.durationMs !== undefined) statusText += ' · ' + fill(t('tookSeconds'), { s: (line.durationMs / 1000).toFixed(1) });
        if (line.trigger === 'manual' || line.trigger === 'schedule') statusText += ' · ' + t('byTrigger.' + line.trigger);
      }

      const notes = [];
      const scanTruncated = !aiSelected && graph && graph.truncated && graph.truncated.length > 0;
      if (graph && graph.notes) for (const n of graph.notes) {
        if (n.code === 'python/no-python') notes.push(h('span', { key: 'python-settings' }, t('pythonMissing'), ' · ', h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: settings }, '设置 Python')));
        else if (String(n.code).startsWith('python/')) notes.push(h('span', { key: 'python-settings-failed' }, t('pythonFailed'), ' · ', h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: settings }, '设置 Python')));
      }
      const omitted = frame && frame.id === pageKey && frame.html && frame.omitted > 0 ? frame.omitted : 0;
      const truncationText = [scanTruncated ? t('truncated') : '', omitted ? fill(t('omitted'), { n: omitted }) : ''].filter(Boolean).join(t('sep'));

      const toolbar = h('div', { className: 'amp-toolbar' },
        h('div', { className: 'amp-toolbar-main' },
        h(WbSelect, { className: 'amp-field amp-project', value: key, placeholder: loadError ? t('retry') : t('loading'), options: (projects || []).map((p) => ({ value: p.key, label: p.title + (p.current ? t('projectCurrent') : '') })), onChange: setKey, onFocus: loadProjects, 'aria-label': t('project') }),
        h('details', { className: 'amp-schedule', ref: scheduleRef }, h('summary', { className: 'wb-btn' }, t('schedule'), status && status.schedule.enabled ? ' · ' + intervalLabel(t, status.schedule.intervalMinutes) : '', h(Icon, { d: ICON.chevron, size: 14 })),
          h('div', { className: 'amp-schedule-panel' },
            h('div', { className: 'wb-switch-row' }, h('span', { id: 'amp-schedule-label' }, t('schedule')), h('button', { type: 'button', role: 'switch', className: 'wb-switch', 'aria-checked': status && status.schedule.enabled ? 'true' : 'false', 'aria-labelledby': 'amp-schedule-label', disabled: !status, onClick: () => setSchedule({ enabled: !(status && status.schedule.enabled) }) })),
            h(WbSelect, { value: status ? status.schedule.intervalMinutes : 60, disabled: !status, 'aria-label': t('schedule'), options: intervals.map((m) => ({ value: m, label: fill(t('every'), { n: intervalLabel(t, m) }) })), onChange: (m) => setSchedule({ intervalMinutes: m }) }))),
        h('span', { className: 'amp-ask-wrap' },
          h('button', { type: 'button', className: 'wb-btn amp-ask-toggle', disabled: !key || !aiTypes.length, 'aria-expanded': asking ? 'true' : 'false', onClick: () => setAsking((a) => !a) },
            h(Icon, { d: ICON.spark, size: 14 }), t('ask')),
          asking ? h(AskPanel, { types: aiTypes, t, busy: askBusy, model: aiModel, onSettings: settings, onSubmit: (type, note) => requestAi({ type, ...(note ? { note } : {}) }), onClose: closeAsk }) : null),
        h('span', { className: 'amp-status', role: 'status', title: statusText }, statusText)),
        h('div', { className: 'amp-header-actions' },
          h('button', { type: 'button', className: 'wb-icon-btn', onClick: settings, title: '设置', 'aria-label': '设置' }, h(HeaderIcon, { name: 'settings' })),
          h('button', { type: 'button', className: 'wb-icon-btn', title: t('refresh'), 'aria-label': t('refresh'), disabled: !key || running, onClick: refresh, 'aria-busy': running ? 'true' : 'false' }, h(HeaderIcon, { name: 'refresh' }))));

      const failure = line.kind === 'failed'
        ? h('div', { className: 'amp-failure', role: 'status' }, fill(t('failed'), { time: VM.formatTime(line.at), msg: '生成失败，请检查项目或插件设置' }) + (graph ? t('sep') + fill(t('failedKeeps'), { time: VM.formatTime(graph.generatedAt) }) : ''))
        : null;

      const tiles = kinds.length ? h('div', { className: 'amp-tiles', role: 'tablist' }, kinds.map((id) => {
        const d = diagrams.find((x) => x.id === id);
        const c = d ? VM.tileCounts(d) : null;
        const counts = d ? fill(t(id + 'Counts'), { a: c.primary, b: c.secondary }) + (c.inferred ? ' · ' + fill(t('inferredCount'), { n: c.inferred }) : '') : graphRead === 'ready' ? t('noGraph') : loadError ? t('loadFailed').split(':')[0].split('：')[0] : t('loading');
        return h('button', { key: id, type: 'button', role: 'tab', 'aria-selected': id === kind, className: 'amp-tile' + (id === kind ? ' is-active' : ''), onClick: () => { setActive(id); setSelected(null); } },
          h('span', { className: 'amp-tile-title' }, t(id)),
          h('span', { className: 'amp-tile-meta', title: t('total') + ': ' + counts, 'aria-label': t('total') + ': ' + counts }, counts));
      })) : null;

      const waiting = AWAITING.has(key);
      const cardPage = VM.aiCardPage(ai, aiCards, AI_PER_PAGE);
      const typeName = (type) => {
        const found = aiTypes.find((x) => x.type === type);
        return found ? found.name : type;
      };
      const aiGroup = ai.length || waiting ? h('section', { className: 'amp-ai', 'aria-label': t('aiGroup') },
        h('div', { className: 'amp-ai-head' },
          h('span', { className: 'amp-ai-label' }, h(Icon, { d: ICON.spark, size: 13 }), t('aiGroup')),
          waiting ? h('span', { className: 'amp-dim' }, t('aiWaiting')) : null,
          cardPage.pages > 1 ? h('span', { className: 'amp-ai-pager' },
            h('button', { type: 'button', className: 'wb-icon-btn', 'aria-label': t('prevPage'), title: t('prevPage'), disabled: cardPage.page === 0, onClick: () => setAiCards(cardPage.page - 1) }, h(Icon, { d: ICON.left, size: 16 })),
            h('span', { className: 'amp-dim' }, (cardPage.page + 1) + '/' + cardPage.pages),
            h('button', { type: 'button', className: 'wb-icon-btn', 'aria-label': t('nextPage'), title: t('nextPage'), disabled: cardPage.page >= cardPage.pages - 1, onClick: () => setAiCards(cardPage.page + 1) }, h(Icon, { d: ICON.right, size: 16 }))) : null),
        cardPage.items.length ? h('div', { className: 'amp-ai-cards', role: 'tablist' }, cardPage.items.map((d) => {
          const id = VM.aiKey(d.id);
          const selectedCard = id === kind;
          const select = () => { setActive(id); setSelected(null); };
          const head = VM.shortHead(d.head);
          return h('div', { key: d.id, role: 'tab', tabIndex: 0, 'aria-selected': selectedCard, className: 'amp-tile amp-ai-card' + (selectedCard ? ' is-active' : ''), onClick: select,
            onKeyDown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); select(); } } },
            h('span', { className: 'amp-tile-title', title: d.title + (d.request ? '\n' + d.request : '') }, d.title),
            h('span', { className: 'amp-ai-side' },
              d.stale ? h('span', { className: 'amp-badge amp-stale', title: t('staleTitle') }, t('stale')) : null,
              h('span', { className: 'amp-ai-actions' },
              h('button', { type: 'button', className: 'wb-icon-btn wb-btn-sm amp-ai-regenerate', title: t('regenerate'), 'aria-label': t('regenerate'), disabled: askBusy, 'aria-busy': askBusy ? 'true' : 'false', onClick: (e) => { e.stopPropagation(); if (aiModel && !aiModel.ready) { setNotice(aiModel.message); return; } requestAi({ regenerate: d.id }); } }, h(Icon, { d: ICON.spark, size: 13 })),
              confirmId === d.id
                ? h('button', { type: 'button', className: 'wb-btn wb-btn-danger wb-btn-sm', onClick: (e) => { e.stopPropagation(); removeAi(d.id); } }, t('confirmRemove'))
                : h('button', { type: 'button', className: 'wb-icon-btn wb-btn-sm', title: t('remove'), 'aria-label': t('remove'), onClick: (e) => { e.stopPropagation(); removeAi(d.id); } }, h(Icon, { d: ICON.trash, size: 13 })))),
            h('span', { className: 'amp-tile-time', title: head ? fill(t('aiCode'), { head }) + (d.dirty ? ' · ' + t('aiDirty') : '') : '' },
              fill(t('aiMeta'), { type: typeName(d.type), time: VM.formatTime(d.createdAt) }) + (head ? ' · ' + head + (d.dirty ? '*' : '') : '')));
        })) : null) : null;

      let stage;
      if (frame && frame.id === pageKey && frame.html) stage = h(DiagramFrame, { key: pageKey, html: frame.html, frameRef, title: page ? page.title : '' });
      else if (frame && frame.id === pageKey && frame.error) {
        stage = h('div', { className: 'amp-empty' }, h('span', null, fill(t('renderFailed'), { msg: '请检查插件设置' })),
          h('button', { type: 'button', className: 'wb-btn', onClick: () => loadPage(key, page.id, pageKey) }, t('retry')));
      } else stage = h('div', { className: 'amp-empty amp-quiet amp-delayed' }, t('rendering'));

      let body;
      if (loadError && !graph && !aiSelected) {
        body = h('div', { className: 'amp-empty' }, h('span', null, fill(t('loadFailed'), { msg: '无法读取，请检查插件设置' })), h('button', { type: 'button', className: 'wb-btn', onClick: () => (key ? loadGraph(key) : loadProjects()) }, t('retry')));
      } else if (projects && !projects.length) {
        body = h('div', { className: 'amp-empty' }, t('noProject'));
      } else if (!graph && !aiSelected) {
        body = graphRead === 'ready' && status && !running
          ? h('div', { className: 'amp-empty' }, h('span', null, t('noGraph')), h('button', { type: 'button', className: 'wb-btn', onClick: refresh }, t('generate')))
          : h('div', { className: 'amp-empty amp-quiet', role: 'status' }, running ? t('firstRun') : loadError ? fill(t('loadFailed'), { msg: '无法读取，请检查插件设置' }) : t('loading'));
      }
      if (page || (!graph && !aiSelected)) {
        body = h('div', { className: 'amp-stage' + (selected ? ' has-details' : ''), ref: wrapRef },
          h('div', { className: 'amp-canvas-wrap' },
            h('div', { className: 'amp-bar' },
              h('div', { className: 'amp-search' },
                h(Icon, { d: ICON.search, size: 14 }),
                h('input', { type: 'search', value: query, placeholder: t('search'), 'aria-label': t('search'), onChange: (e) => setQuery(e.target.value), onFocus: () => setSearchOpen(!!query.trim()),
                  onKeyDown: (e) => {
                    if (e.key === 'Enter' && matches.length) {
                      e.preventDefault();
                      const next = (matchIndex + (e.shiftKey ? -1 : 1) + matches.length) % matches.length;
                      setMatchIndex(next);
                      goMatch(matches[next]);
                    } else if (e.key === 'Escape') { setQuery(''); setSearchOpen(false); }
                  } }),
                query ? h('span', { className: 'amp-dim amp-count' }, matches.length ? fill(t('searchCount'), { i: matchIndex + 1, n: matches.length }) : t('searchNone')) : null,
                searchOpen && matches.length ? h('div', { className: 'amp-search-results', role: 'list', 'aria-label': t('search') },
                  matches.slice(0, searchShown).map((m, i) => h('button', { key: m.viewId + m.id, type: 'button', className: 'amp-search-result', onClick: () => { setMatchIndex(i); goMatch(m); setSearchOpen(false); } }, h('strong', null, m.label), h('span', null, m.path), h('span', null, (pages.findIndex((p) => p.id === m.viewId) + 1) + '/' + pages.length))),
                  searchShown < matches.length ? h('button', { type: 'button', className: 'wb-btn', onClick: () => setSearchShown((n) => n + 12) }, t('nextPage') + ' (' + searchShown + '/' + matches.length + ')') : null) : null),
              truncationText ? h('span', { className: 'amp-notes amp-truncation', role: 'status' }, truncationText) : null,
              pages.length > 1 ? h(WbSelect, { className: 'amp-field amp-pagesel', value: page.id, 'aria-label': t('page'), options: pages.map((p, i) => ({ value: p.id, label: (i + 1) + '/' + pages.length + ' · ' + p.title })), onChange: goPage }) : null,

              h('button', { type: 'button', className: 'wb-icon-btn amp-push', title: fullscreen ? t('exitFullscreen') : t('fullscreen'), 'aria-label': fullscreen ? t('exitFullscreen') : t('fullscreen'), onClick: toggleFullscreen },
                h(Icon, { d: fullscreen ? ICON.shrink : ICON.expand }))),
            h('div', { className: 'amp-frame-wrap' }, page ? stage : body,
              page && (kind === 'architecture' || kind === 'class') ? h('div', { className: 'amp-legend-panel', role: 'note', 'aria-label': t('lineStyles') },
                h('div', { className: 'amp-legend-title' }, t('lineStyles')),
                h('div', { className: 'amp-legend' },
                  kind === 'architecture' ? h(React.Fragment, null,
                    h('span', { className: 'amp-legend-item' }, h('span', { className: 'amp-line' }), t('legendFact')),
                    h('span', { className: 'amp-legend-item' }, h('span', { className: 'amp-line amp-line-inferred' }), t('legendInferred'))) : h(React.Fragment, null,
                    h('span', { className: 'amp-legend-item' }, '—▷ ' + t('edgeKind.extends')),
                    h('span', { className: 'amp-legend-item' }, '┄▷ ' + t('edgeKind.implements')),
                    h('span', null, t('legendInferredClass'))))) : null)),
          aiSelected
            ? (selected && selected.target ? h(AiDetails, { selected, diagram: { name: typeName(aiSelected.type) }, t, onOpen: openSource, onClose: () => setSelected(null) }) : null)
            : h(Details, { selected, index, graph, t, onOpen: openSource, onClose: () => setSelected(null), onPage: goPage }));
      } else body = h('div', { className: 'amp-empty amp-quiet' });

      // 全高画布没有内容末尾：广告位放在画布下方的固定区域（不覆盖画布）；AdSlot 没有内容时渲染 null，空容器不占位。
      const AdSlot = adSlotOf(ctx);

      return h('div', { className: 'amp-page', ref: rootRef },
        h('style', null, STYLE),
        toolbar,
        failure,
        loadError && graph ? h('div', { className: 'amp-notes', role: 'status' }, fill(t('loadFailed'), { msg: loadError }), h('button', { type: 'button', className: 'wb-btn', onClick: () => { loadProjects(); if (key) loadGraph(key); } }, t('retry'))) : null,
        failure ? h('details', null, h('summary', null, '诊断详情'), h('code', null, String(status?.lastError?.code || 'generate/failed').replace(/[^a-zA-Z0-9/_-]/g, '').slice(0, 80))) : null,
        notes.length ? h('div', { className: 'amp-notes', role: 'status' }, notes.map((note, i) => h(React.Fragment, { key: i }, i ? t('sep') : '', note))) : null,
        notice ? h('div', { className: 'amp-notes' }, notice) : null,
        tiles,
        aiGroup,
        body,
        AdSlot ? h('div', { className: 'amp-ad' }, h(AdSlot, { placement: adPlacement })) : null);
    }

    // 字号 13/12/11；间距 4 的倍数；控件高 28、圆角 6（控件样式在 plugins/ui-kit 的 wb- 类）。只用宿主 --dsw-alias-* token；图由 Archify 在框架内绘制。
    const STYLE = WbCss.WB_CSS + `
.amp-page{container-type:inline-size;position:relative;width:100%;height:100%;min-height:320px;display:flex;flex-direction:column;gap:8px;padding:12px 16px 12px;box-sizing:border-box;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px;line-height:20px;overflow:hidden}
.amp-vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.amp-toolbar{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;gap:8px;min-height:28px}
.amp-toolbar-main{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0}
.amp-header-actions{display:flex;align-items:center;justify-self:end;gap:8px}
.amp-project{max-width:320px}
.amp-pagesel{max-width:280px}
.amp-details .wb-btn{align-self:flex-start}
.amp-check{display:inline-flex;align-items:center;gap:4px;margin-left:8px;color:var(--dsw-alias-label-secondary);cursor:pointer}
.amp-status{margin-left:auto;color:var(--dsw-alias-label-secondary);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.amp-spin{display:inline-flex;animation:amp-spin 1s linear infinite}
@keyframes amp-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.amp-spin{animation:none}}
.amp-failure{font-size:12px;color:var(--dsw-alias-state-error-primary)}
.amp-notes{font-size:12px;color:var(--dsw-alias-label-secondary)}
.amp-tiles{display:flex;gap:4px;min-height:36px;flex-wrap:wrap;border-bottom:1px solid var(--dsw-alias-border-l2)}
.amp-tiles .amp-tile{display:flex;align-items:center;border:0;border-bottom:2px solid transparent;border-radius:4px 4px 0 0;padding:4px 12px;box-shadow:none}
.amp-tiles .amp-tile.is-active{border-bottom-color:var(--dsw-alias-state-business-primary)}
.amp-tile{display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:8px;align-items:baseline;padding:6px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:inherit;font:inherit;text-align:left;cursor:pointer;min-width:0}
.amp-tile:hover{background:var(--dsw-alias-interactive-bg-hover)}
.amp-tile.is-active{border-color:var(--dsw-alias-state-business-primary);box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary)}
.amp-tile-title{font-weight:600}
.amp-tile-time{grid-column:1 / -1}
.amp-tile-meta,.amp-tile-time{font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.amp-stage{flex:1;min-height:0;display:flex;gap:8px}
.amp-canvas-wrap{position:relative;flex:1;min-width:0;display:flex;flex-direction:column;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;overflow:hidden;background:var(--dsw-alias-bg-base)}
.amp-bar{display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l2);min-height:28px;flex-wrap:wrap;z-index:7}
.amp-frame-wrap{position:relative;flex:1;min-height:0;display:flex}
.amp-frame{flex:1;width:100%;height:100%;border:0;display:block;background:var(--dsw-alias-bg-base)}
.amp-search{position:relative;display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:var(--dsw-alias-label-secondary);width:min(300px,50%)}
.amp-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit}
.amp-count{font-size:12px;white-space:nowrap}
.amp-push{margin-left:auto}
.amp-legend{display:inline-flex;align-items:center;gap:12px;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.amp-legend-item{display:inline-flex;align-items:center;gap:6px}
.amp-line{display:inline-block;width:20px;height:0;border-top:2px solid var(--dsw-alias-label-secondary)}
.amp-line-inferred{border-top-style:dashed}
.amp-details{box-sizing:border-box;width:min(360px,35%);flex-shrink:0;overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;padding:12px;display:flex;flex-direction:column;gap:8px}
.amp-details-head{position:sticky;top:0;background:var(--dsw-alias-bg-base);display:flex;align-items:center;gap:8px}
.amp-details-head strong{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amp-details-sub,.amp-dim{font-size:12px;color:var(--dsw-alias-label-secondary);word-break:break-all}
.amp-badge{align-self:flex-start;font-size:11px;line-height:18px;padding:0 6px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2);white-space:nowrap;color:var(--dsw-alias-label-secondary)}
.amp-badge.amp-inferred{border-style:dashed;color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.amp-badge.amp-error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.amp-section{display:flex;flex-direction:column;gap:2px}
.amp-section-title{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary);margin-bottom:2px}
.amp-dep{display:flex;flex-direction:column;padding:2px 0}
.amp-dep-head{display:flex;align-items:center;gap:6px;justify-content:space-between;font-size:12px;min-width:0}
.amp-dep-head>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amp-ref{display:flex;align-items:center;gap:6px;min-width:0}
.amp-src{display:inline-flex;align-items:center;gap:4px;min-width:0;max-width:100%;padding:0 4px;margin-left:-4px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-state-business-primary);font:12px/20px ui-monospace,SFMono-Regular,Menlo,monospace;cursor:pointer;text-align:left}
.amp-src span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amp-src:hover{background:var(--dsw-alias-interactive-bg-hover)}
.amp-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:var(--dsw-alias-label-secondary);text-align:center;padding:24px}
.amp-quiet{font-size:12px}
.amp-delayed{animation:amp-reveal 0s linear 400ms both}
@keyframes amp-reveal{from{opacity:0}to{opacity:1}}
.amp-ask-wrap{position:relative;display:inline-flex}
.amp-ask{position:absolute;top:32px;left:0;z-index:20;width:360px;max-width:calc(100cqw - 16px);box-sizing:border-box;display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base));box-shadow:0 8px 24px rgba(0,0,0,.12)}
.amp-ask-row{display:flex;flex-direction:column;gap:4px}
.amp-ask-label{font-size:12px;color:var(--dsw-alias-label-secondary)}
.amp-ask-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
.amp-ask-blocked{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.amp-picker{display:flex;width:100%}
.amp-ai{display:flex;flex-direction:column;gap:4px}
.amp-ai-head{display:flex;align-items:center;gap:8px;font-size:12px;min-height:22px}
.amp-ai-label{display:inline-flex;align-items:center;gap:4px;font-weight:600;color:var(--dsw-alias-label-secondary)}
.amp-ai-pager{display:inline-flex;align-items:center;gap:2px;margin-left:auto}
.amp-ai-cards{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.amp-ai-card{grid-template-columns:minmax(0,1fr) auto}
.amp-ai-card .amp-tile-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.amp-ai-side{display:inline-flex;align-items:center;gap:4px}
.amp-ai-actions{display:inline-flex;align-items:center;gap:2px;opacity:.55}
.amp-ai-card:hover .amp-ai-actions,.amp-ai-card.is-active .amp-ai-actions,.amp-ai-actions:focus-within{opacity:1}
.amp-stale{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
@container (max-width:900px){.amp-ai-cards{grid-template-columns:repeat(2,minmax(0,1fr))}}
.amp-stage:fullscreen{padding:8px;box-sizing:border-box;background:var(--dsw-alias-bg-base);width:100%;height:100%}
.amp-stage{position:relative}
.amp-ad{flex-shrink:0;min-width:0}
.amp-ad:empty{display:none}
.amp-schedule{position:relative}
.amp-schedule summary{list-style:none;cursor:pointer}
.amp-schedule summary::-webkit-details-marker{display:none}
.amp-schedule-panel{position:absolute;top:32px;left:0;z-index:20;box-sizing:border-box;display:grid;gap:10px;width:220px;max-width:calc(100cqw - 16px);padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1, var(--dsw-alias-bg-base));box-shadow:0 8px 24px rgba(0,0,0,.12)}
.amp-schedule-panel .wb-select-root{display:flex;width:100%}
.amp-search-results{position:absolute;top:32px;left:0;width:max(100%,min(300px,calc(100cqw - 32px)));max-width:calc(100cqw - 32px);max-height:320px;overflow:auto;z-index:20;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.amp-search-result{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 8px;width:100%;text-align:left;border:0;padding:6px 8px;border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;font:inherit}
.amp-search-result:hover{background:var(--dsw-alias-interactive-bg-hover)}
.amp-search-result>span{font-size:12px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.amp-search-result>span:last-child{grid-column:2;grid-row:1/3}
/* Shared with frame.js SKIN: 16px bottom inset and separate half-width corner lanes. */
.amp-legend-panel{position:absolute;bottom:16px;left:16px;z-index:4;box-sizing:border-box;max-width:min(300px,calc(50% - 24px));max-height:calc(100% - 32px);overflow:auto;overscroll-behavior:contain;padding:4px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);font-size:12px}
.amp-legend-title{line-height:20px}
.amp-legend-panel .amp-legend{display:flex;align-items:flex-start;flex-direction:column;padding:4px 0;gap:4px;white-space:normal;overflow-wrap:anywhere}
.amp-legend-panel .amp-legend>*{min-width:0;max-width:100%;flex-shrink:0}
.amp-frame-wrap{container-type:size}
@container (max-width:900px){.amp-tiles .amp-tile{flex:1;flex-direction:column;align-items:flex-start;gap:0}.amp-toolbar .amp-status{flex-basis:100%}.amp-toolbar .amp-field{min-width:0;flex:1}}
@container (max-width:480px){.amp-page{padding:8px}.amp-tiles .amp-tile{padding:4px 8px}.amp-tile-meta{white-space:normal}.amp-toolbar{gap:4px}.amp-toolbar .amp-project{flex:1 0 100%;max-width:none}.amp-ask-wrap,.amp-schedule{position:static}.amp-ask{top:auto;left:8px;right:8px;width:auto;max-width:none;margin-top:32px}.amp-schedule-panel{top:auto;left:auto;right:8px;margin-top:4px;max-width:calc(100cqw - 16px)}}
.amp-more{margin:4px 0;align-self:flex-start}
.amp-search input:focus-visible,.amp-check input:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
@container (max-width:720px){.amp-details{position:absolute;inset:0;width:100%;max-width:none;z-index:5;background:var(--dsw-alias-bg-base)}.has-details .amp-canvas-wrap{visibility:hidden}.amp-legend{flex-wrap:wrap;white-space:normal}.amp-search{width:auto;flex:1}.amp-pagesel{max-width:210px}}
@media (max-width:720px){.amp-stage:fullscreen .amp-details{position:absolute;inset:8px;width:auto;z-index:5;background:var(--dsw-alias-bg-base)}.amp-stage:fullscreen.has-details .amp-canvas-wrap{visibility:hidden}}
`;

    // Native plugin-row settings. No Config form API is assumed for non-volatile Config fields.
    function openInstallationSettings(ctx) {
      try { return ctx.get?.('workbenchSettingsNavigation')?.openComponent('@dsh-local/architecture-map:main') === true; }
      catch (_) { return false; }
    }
    async function installationCall(body, signal) {
      const response = await apiFetch('api/architecture-map/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify(body), signal });
      const result = await response.json().catch(() => null);
      if (!result || !result.ok) throw new Error(result?.error?.message || '无法读取或保存设置。');
      return result;
    }
    // The shared wb-settings frame (plugins/ui-kit) draws the page; only tweaks under the plugin's own ancestor live here.
    const MODEL_STYLE = WbCss.WB_CSS + WbTabsKit.WB_TABS_CSS + WbSettings.WB_SETTINGS_CSS + `
.amp-installation{max-width:680px;container-type:inline-size}
.amp-installation .amp-model-status{min-height:36px}
.amp-installation .amp-model-status[data-tone=warn]{color:var(--dsw-alias-state-warn-primary,var(--dsw-alias-label-secondary))}
.amp-installation .amp-data-path{display:block;box-sizing:border-box;max-width:420px;min-height:28px;padding:4px 0;font-size:13px;line-height:20px;text-align:right;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;user-select:text}
`;
    const SETTINGS_TABS = ['model', 'runtime'];
    const tip = (text) => h(WbTip, { text });
    /** The model choice for the plugin's own conversations, saved immediately through the settings route. */
    function ModelSection({ t, hidden }) {
      const [state, setState] = useState(null);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState('');
      const alive = useRef(true);
      useEffect(() => {
        alive.current = true;
        installationCall({ op: 'model-read' })
          .then((r) => { if (alive.current) setState(r); })
          .catch(() => { if (alive.current) setMessage(t('modelLoadFailed')); });
        return () => { alive.current = false; };
      }, []);
      const save = async (choice) => {
        if (!state || busy) return;
        setBusy(true);
        setMessage('');
        try {
          const r = await installationCall({ op: 'model-save', slots: { diagram: choice } });
          if (alive.current) setState(r);
        } catch (error) {
          if (alive.current) setMessage(error.message);
        } finally {
          if (alive.current) setBusy(false);
        }
      };
      const labels = { slot: t('modelSlot'), provider: t('modelProvider'), model: t('modelModel'), level: t('modelLevel'), levelDefault: t('modelLevelDefault'), levelNone: t('modelLevelNone'), gone: t('modelGone') };
      const choice = state?.slots.diagram ?? null;
      const followGlobal = {
        route: state?.globalRoute ?? null,
        unavailable: state?.globalUnavailable,
        labels: { follow: t('modelFollowGlobal'), custom: t('modelCustom'), unavailable: t('modelGlobalUnavailable') },
      };
      let status = message;
      if (!status && state && choice?.followGlobal !== true) {
        status = state.catalog?.ok === false ? t('modelNoCatalog') : !choice ? t('modelUnset') : '';
      }
      return h('section', { className: 'wb-setting-group', hidden, 'aria-label': t('settingsTabModel') },
        h('div', { className: 'wb-setting-row' },
          h('div', { className: 'wb-setting-label' }, t('modelSlot')),
          h('div', { className: 'wb-setting-control' },
            h(ModelRouteField, { catalog: state?.catalog, value: choice, onChange: save, disabled: !state, busy, labels, followGlobal }),
            h('span', { className: 'wb-setting-err amp-model-status', role: 'status', 'data-tone': message ? undefined : 'warn' }, status))));
    }
    /** Native settings page: the model tab saves each pick at once; the runtime tab's text field goes through the save bar. */
    function InstallationPage({ ctx, connection, store, t }) {
      const [tab, setTab] = useState(SETTINGS_TABS[0]);
      const [data, setData] = useState(null), [draft, setDraft] = useState({}), [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [failed, setFailed] = useState(false);
      const active = useRef(null);
      const fields = ["python"];
      useEffect(() => {
        const ctl = new AbortController(); active.current = ctl;
        installationCall({ op: 'read' }, ctl.signal).then(r => { if (!ctl.signal.aborted) { setData(r); setDraft(r.saved); } }).catch(() => { if (!ctl.signal.aborted) { setFailed(true); setMessage(t('settingsLoadFailed')); } });
        return () => { ctl.abort(); active.current?.abort(); };
      }, [ctx, connection, store]);
      const save = async (event) => {
        event.preventDefault(); if (busy || !data) return;
        const ctl = new AbortController(); active.current = ctl; setBusy(true); setMessage(''); setFailed(false);
        try {
          const r = await installationCall({ op: 'save', values: Object.fromEntries(fields.map(k => [k, draft[k] || null])) }, ctl.signal);
          if (!ctl.signal.aborted) { setData(r); setDraft(r.saved); setMessage(t('settingsSaved')); }
        } catch (e) { if (!ctl.signal.aborted) { setFailed(true); setMessage(e.message); } }
        finally { if (!ctl.signal.aborted) setBusy(false); }
      };
      const dirty = Boolean(data) && fields.some(key => (draft[key] || '') !== (data.saved[key] || ''));
      const undo = () => { if (!data) return; setDraft(data.saved); setMessage(''); setFailed(false); };
      return h('div', { className: 'amp-installation' },
        h('style', null, MODEL_STYLE),
        h('form', { className: 'wb-settings', onSubmit: save, noValidate: true },
          h('div', { className: 'wb-settings-head' },
            h(WbTabs, { items: SETTINGS_TABS.map((id) => ({ id, label: t(id === 'model' ? 'settingsTabModel' : 'settingsTabRuntime') })), value: tab, onChange: setTab, label: t('settingsTitle'), idPrefix: 'amp-settings' })),
          h('div', { className: 'wb-settings-body', id: 'amp-settings-panel', role: 'tabpanel', 'aria-labelledby': 'amp-settings-tab-' + tab },
            h(ModelSection, { t, hidden: tab !== 'model' }),
            h('section', { className: 'wb-setting-group', hidden: tab !== 'runtime', 'aria-label': t('settingsTabRuntime') },
              h('div', { className: 'wb-setting-row' },
                h('div', { className: 'wb-setting-label' }, t('settingsDataDir'), tip(t('settingsDataDirTip'))),
                h('div', { className: 'wb-setting-control' },
                  h('output', { className: 'amp-data-path', 'aria-label': t('settingsDataDirCurrent') }, data ? data.current.root : '')),
                h('div', { className: 'wb-setting-side' })),
              h('div', { className: 'wb-setting-row' },
                h('div', { className: 'wb-setting-label' }, h('label', { htmlFor: 'amp-settings-python' }, t('settingsPython')), tip(t('settingsPythonTip'))),
                h('div', { className: 'wb-setting-control' },
                  h('input', { id: 'amp-settings-python', className: 'wb-input', value: draft.python || '', placeholder: t('settingsPythonAuto'), disabled: busy || !data, onChange: e => setDraft({ ...draft, python: e.target.value }), 'aria-label': t('settingsPython'), autoComplete: 'off', spellCheck: false }),
                  null),
                h('div', { className: 'wb-setting-side' }, data?.reloadRequired ? h('span', { className: 'wb-tag wb-tag-warn' }, t('settingsPendingReload')) : null)))),
          h('div', { className: 'wb-settings-foot', 'data-dirty': String(dirty) },
            h('span', { className: 'wb-settings-foot-msg', role: 'status', 'data-tone': failed ? 'error' : undefined, title: message || undefined }, message),
            h('button', { className: 'wb-btn', type: 'button', disabled: busy || !dirty, onClick: undo }, t('settingsUndo')),
            h('button', { className: 'wb-btn wb-btn-primary', type: 'submit', disabled: busy || !dirty }, busy ? t('settingsSaving') : t('settingsSave')))));
    }
    function InstallationConfig(props) {
      return props.view === 'summary' ? h('span', null, props.t('settingsSummary')) : h(InstallationPage, props);
    }
    function registerInstallationConfig(ctx, connection, store, t) {
      const inject = () => ({ ctx, connection, store, t });
      ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: '@dsh-local/architecture-map', order: 140, locale: NS,
        label: () => t('settingsTitle'),
        inject,
      }, InstallationConfig)), 'architecture-map: global settings');
      SettingsIcons.registerSettingsIcon(ctx, '@dsh-local/architecture-map', PanelIcon);
      ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
        name: 'workbench.component.settings', key: '@dsh-local/architecture-map:main', locale: NS,
        inject,
      }, InstallationConfig));
      for (const bundle of ['@dsh-local/workbench', '@dsh-local/architecture-map']) {
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config', key: bundle + '#@dsh-local/architecture-map:main', locale: NS,
          inject,
        }, InstallationConfig));
      }
    }

    // ---- right sidebar ----
    const SIDEBAR_ID = '@dsh-local/architecture-map/right';
    const SIDEBAR_KIND = 'workbench-architecture-map';
    const SIDEBAR_ORDER = TabOrderKit.TAB_ORDER.sidebarRight['architecture-map'];
    // The panel icon: the project -> modules -> parts tree of the plugin icon, drawn in the host's text colour.
    function PanelIcon(props) {
      const size = props && props.size ? props.size : 16;
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
        h('rect', { x: 8.5, y: 3, width: 7, height: 5, rx: 1.5 }),
        h('rect', { x: 2.5, y: 16, width: 7, height: 5, rx: 1.5 }),
        h('rect', { x: 14.5, y: 16, width: 7, height: 5, rx: 1.5 }),
        h('path', { d: 'M12 8v3.5M6 16v-4.5h12V16' }));
    }
    /** The sidebar seat of the same view: the session comes from the seat, and a hidden (kept mounted) tab does not poll. */
    function SidebarPanel({ ctx, t, tabProps }) {
      const info = typeof tabProps.useTabInfo === 'function' ? tabProps.useTabInfo() : null;
      const sessionId = typeof tabProps.sessionId === 'string' ? tabProps.sessionId : 'default';
      const visible = !(info && info.tab && info.tab.visible === false);
      return h(ArchitectureView, { key: sessionId, sessionId, ctx, t, visible, adPlacement: 'architecture-map-side' });
    }
    function registerSidebarSeat(ctx, t) {
      if (typeof ctx.inject !== 'function') return;
      ctx.inject(['sidebarRightTabs', 'slots'], (c) => {
        const tabs = c.get('sidebarRightTabs');
        const slots = c.get('slots');
        if (!tabs || typeof tabs.register !== 'function' || !slots || typeof slots.inject !== 'function') return;
        c.effect(() => {
          const offType = tabs.register({
            id: SIDEBAR_ID,
            kind: SIDEBAR_KIND,
            title: () => t('tab'),
            guide: [{ id: 'architecture-map', order: SIDEBAR_ORDER, title: () => t('tab'), description: () => '', icon: PanelIcon }],
            keepMounted: true,
          });
          const offBody = slots.inject('sidebar.right.pane.tab', () => slots.register(
            { name: 'sidebar.right.pane.tab', key: SIDEBAR_ID, locale: NS },
            (tabProps) => h(SidebarPanel, { ctx, t, tabProps })));
          return () => {
            try { offBody(); } catch (_error) { /* already disposed */ }
            try { offType(); } catch (_error) { /* already disposed */ }
          };
        }, 'architecture-map: right-sidebar seat');
      });
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: flatten(zh), en: flatten(en) }), 'architecture-map: dictionaries');
        const t = ctx.locale.bind(NS);
        registerInstallationConfig(ctx, ctx.connection, null, t);
        ctx.slots.inject('conversation.view', () => ctx.slots.register({
          name: 'conversation.view',
          id: VIEW_ID,
          order: TabOrderKit.TAB_ORDER.conversation['architecture-map'],
          label: () => t('tab'),
          inject: (sessionId) => ({ sessionId }),
        }, (props) => h(ArchitectureView, { key: props.sessionId, sessionId: props.sessionId, ctx, t, adPlacement: 'architecture-map' })));
        registerSidebarSeat(ctx, t);
      },
    };
  },
});
