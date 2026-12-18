// 审核列表：按状态页签与类型筛选；全局入口汇总所有工作区并可按工作区筛选，会话标签（scoped）只看本工作区。
// 默认进入「待审核」；待审核为空时只显示一个无文字的占位图标（都处理完就是空的，不再列出最近处理的）。
const React = require('react');
const ui = require('./ui');
const { summaryLead } = require('./content-view');
const { useRefreshScan } = require('./refresh-scan');
const { IconButton, Icon } = require('./icons');

const h = React.createElement;
const { useMemo } = React;
const { Badge, Button, Tabs, ErrorBox, Select, formatTime, relativeTime, errorText, useLoad, useRefreshOnFocus, useDelayedFlag, usePolling } = ui;

const { STATUS_TABS, TYPES, SOURCES, RISKS, sourceKind, hasQueryFilters, clearQueryFilters, reviewFilterResult, toList, backendValue, toggleIn } = require('./review-filters');
const { riskLevel: riskLevelOf } = require('./risk-view');
const STATUS_TONE = { pending: 'strong', ai_approved: 'success', approved: 'success', rejected: 'error', executed: 'success', execution_failed: 'error' };
const SKELETON_ROWS = 5;

// 摘要行：优先审核内容「总结」的第一句（旧单是整段文字的首句），没有就用提交说明的第一行。
function firstSentence(text) {
  return summaryLead(text);
}

function descLine(item) {
  return summaryLead(item.content) || String(item.summary || '').split('\n')[0];
}

const { riskLevel, riskClass, manualHintKey, aiReviewStatusKey, processingFailure, reviewStatusKey, processingReason } = require('./risk-view');
function riskText(t, risk) {
  return [t('risk.' + riskLevel(risk))].concat((risk?.tags || []).map(tag => t('risk.' + tag))).join('、');
}

// 初审标签：中性；只有「有疑虑」用警示色。extra 可带 title / className。
function initialBadge(t, initial, extra) {
  if (!initial) return null;
  const done = initial.status === 'done';
  const props = Object.assign({}, extra);
  if (done && initial.verdict === 'concern') props.tone = 'warning';
  return h(Badge, props, t('initial.' + (done ? (initial.verdict || 'unknown') : initial.status)));
}

// 一行固定五区：head（类型、标题、高风险、初审）/ status / desc / meta（来源 · 工作区 · 第 N 轮 · 时间）。单行不换行，行高固定。
function ReviewRow({ t, item, scoped, onOpen }) {
  const aiStatus = aiReviewStatusKey(item);
  const failure = processingFailure(item);
  const manualHint = aiStatus ? null : manualHintKey(item);
  const meta = [
    failure ? h('span', { key: 'processing', title: processingReason(t, failure), 'data-processing-failure': failure.kind }, processingReason(t, failure)) : null,
    item.manualReason && manualHint ? h('span', { key: 'manual', title: t(manualHint), 'data-manual-reason': item.manualReason }, t(manualHint)) : null,
    h('span', { key: 'source', title: t('source.title') }, t('source.' + sourceKind(item))),
    scoped ? null : h('span', { key: 'workspace', className: 'rvw-item-ws', title: item.workspace.title }, item.workspace.title),
    item.round > 1 ? h('span', { key: 'round' }, t('round', { n: item.round })) : null,
    h('span', { key: 'time', title: formatTime(item.updatedAt) }, relativeTime(t, item.updatedAt)),
  ].filter(Boolean);
  return h('li', null, h('button', { type: 'button', className: 'rvw-item', onClick: onOpen, 'data-review': item.id },
    h('span', { className: 'rvw-item-head' },
      h(Badge, null, t('type.' + item.type)),
      h('span', { className: 'rvw-item-name', title: item.title }, item.title),
      h(Badge, { className: riskClass(item.risk), title: riskText(t, item.risk) }, t('risk.' + riskLevelOf(item.risk))),
      initialBadge(t, item.initialReview)),
    h('span', { className: 'rvw-item-status' }, h(Badge, { tone: STATUS_TONE[item.status] }, t(aiStatus || (item.nativePermission ? 'native.' + item.nativePermission.state : reviewStatusKey(item))))),
    h('span', { className: 'rvw-item-desc' }, descLine(item)),
    h('span', { className: 'rvw-item-meta' }, meta)));
}

// 首次加载的占位：5 行、每行 60px（与真实行等高），两条低对比横条，没有动画；容器高度始终预留，条本身延迟出现。
function ListSkeleton({ visible }) {
  return h('div', { className: 'rvw-skeleton', 'aria-hidden': true },
    visible ? h('ul', { className: 'rvw-list' }, Array.from({ length: SKELETON_ROWS }, (_v, i) => h('li', { key: i },
      h('div', { className: 'rvw-skel-row' }, h('span', { className: 'rvw-skel-bar rvw-skel-title' }), h('span', { className: 'rvw-skel-bar rvw-skel-desc' }))))) : null);
}

// One quiet status slot; scanning never replaces the rows or animates the refresh icon.
function ScanStatus({ t, scan, operation }) {
  const timeout = operation.error?.code === 'SCAN_TIMEOUT';
  const label = operation.error ? t(timeout ? 'scan.timeout' : 'scan.failed') : operation.busy ? t('scan.' + (operation.phase === 'queued' ? 'waiting' : operation.phase)) : '';
  return h('span', { className: 'rvw-scan', role: 'status', 'aria-live': 'polite' },
    label ? h('span', { className: 'rvw-scan-state', 'data-rvw-scan-status': operation.phase || (timeout ? 'timeout' : 'failed'), title: operation.error && !timeout ? errorText(t, operation.error) : operation.phase === 'queued' ? t('scan.queued') : label }, label) : null,
    scan?.scannedAt ? h('span', { className: 'rvw-muted rvw-scan-time', 'data-rvw-scanned': true, title: formatTime(scan.scannedAt) }, t('scan.last', { time: relativeTime(t, scan.scannedAt) })) : null);
}

// 筛选（参照 Linear）：漏斗图标打开「添加筛选」菜单，列出可筛选的维度（工作区、类型、来源、风险）；鼠标移到某个维度上就在左侧展开它的选项，
// 每个选项都是多选行——点一下（行或勾选框）就勾上或取消，菜单保持打开，可继续选其他项；没有「只选这一项」的单选。已生效的筛选以标签显示在页签下方。
function FilterOption({ label, count, checked, onToggle }) {
  return h('div', { className: 'rvw-fopt', role: 'option', 'aria-selected': checked, 'data-checked': checked ? 'true' : undefined, tabIndex: 0, onClick: onToggle,
    onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onToggle(); } } },
    h('span', { className: 'wb-check rvw-fopt-check' }, h('input', { type: 'checkbox', className: 'rvw-fopt-box', checked, 'aria-label': label, tabIndex: -1, readOnly: true, onChange: () => {} })),
    h('span', { className: 'rvw-fopt-label' }, label),
    count !== undefined ? h('span', { className: 'rvw-fopt-count' }, count) : null);
}

function FilterMenu({ t, view, setView, scoped, workspaces, all }) {
  const [open, setOpen] = React.useState(false);
  const [section, setSection] = React.useState(null);
  const [query, setQuery] = React.useState('');
  const rootRef = React.useRef(null);
  const active = hasQueryFilters(view, scoped);
  const close = () => { setOpen(false); setSection(null); setQuery(''); };
  React.useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) close(); };
    const onKey = (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  const dimensions = [
    !scoped && (workspaces.length > 1 || toList(view.workspaceId).length) ? { key: 'workspaceId', label: t('filter.workspace'), options: workspaces.map((w) => ({ value: w.id, label: w.title })), of: (item) => item.workspace?.id } : null,
    { key: 'type', label: t('filter.type'), options: TYPES.map((type) => ({ value: type, label: t('type.' + type) })), of: (item) => item.type },
    { key: 'source', label: t('filter.source'), options: SOURCES.map((source) => ({ value: source, label: t('source.' + source) })), of: (item) => sourceKind(item) },
    { key: 'risk', label: t('filter.risk'), options: RISKS.map((risk) => ({ value: risk, label: t('risk.' + risk) })), of: (item) => riskLevelOf(item.risk) },
  ].filter(Boolean);
  const current = dimensions.find((d) => d.key === section);
  const counts = React.useMemo(() => {
    const out = {};
    if (current) for (const item of all) { const key = current.of(item); out[key] = (out[key] || 0) + 1; }
    return out;
  }, [current && current.key, all]);
  const summary = (d) => { const picked = toList(view[d.key]); return picked.length ? d.options.filter((o) => picked.includes(o.value)).map((o) => o.label).join('、') : ''; };
  const show = (key) => { if (section !== key) { setSection(key); setQuery(''); } };
  return h('div', { className: 'rvw-filter-menu', ref: rootRef },
    h(IconButton, { name: 'filter', label: t('filter.open'), 'data-rvw-filter': true, 'data-active': active ? 'true' : undefined, 'aria-haspopup': 'dialog', 'aria-expanded': open ? 'true' : 'false', onClick: () => (open ? close() : setOpen(true)) }),
    active ? h('span', { className: 'rvw-filter-dot', 'aria-hidden': true }) : null,
    open ? h('div', { className: 'rvw-filter-panel', role: 'dialog', 'aria-label': t('filter.open'), 'data-rvw-filter-panel': true },
      h('input', { type: 'search', className: 'wb-input rvw-filter-keyword', value: view.keyword || '', onChange: (event) => setView({ keyword: event.target.value }), 'aria-label': t('filter.keyword'), placeholder: t('filter.keyword'), autoFocus: true }),
      h('div', { className: 'rvw-fdims', role: 'menu' }, dimensions.map((d) => h('div', { key: d.key, className: 'rvw-fdim-wrap' },
        h('button', { type: 'button', role: 'menuitem', className: 'rvw-fdim', 'data-filter-dim': d.key, 'data-open': section === d.key ? 'true' : undefined, 'aria-haspopup': 'listbox', 'aria-expanded': section === d.key ? 'true' : 'false',
          onMouseEnter: () => show(d.key), onFocus: () => show(d.key), onClick: () => show(d.key) },
          h('span', { className: 'rvw-fdim-label' }, d.label), h('span', { className: 'rvw-fdim-value' }, summary(d)), h('span', { className: 'rvw-fdim-caret', 'aria-hidden': true }, '‹')),
        section === d.key ? h('div', { className: 'rvw-fly', 'data-filter-fly': d.key },
          h('input', { type: 'search', className: 'wb-input rvw-filter-keyword', value: query, onChange: (event) => setQuery(event.target.value), 'aria-label': d.label, placeholder: t('filter.search') }),
          h('div', { className: 'rvw-fopts', role: 'listbox', 'aria-multiselectable': true, 'aria-label': d.label },
            d.options.filter((o) => !query.trim() || o.label.toLowerCase().includes(query.trim().toLowerCase())).map((o) => h(FilterOption, { key: o.value, label: o.label, count: counts[o.value] || 0,
              checked: toList(view[d.key]).includes(o.value), onToggle: () => setView({ [d.key]: toggleIn(view[d.key], o.value) }) })))) : null))),
      active ? h('button', { type: 'button', className: 'wb-btn wb-btn-ghost rvw-filter-clear', 'data-rvw-clear-filters': true, onClick: () => setView(clearQueryFilters(view, scoped)) }, t('filter.clear')) : null) : null);
}

// 已生效的筛选标签：每个维度一个，显示已选项，点 × 清除该维度。
function FilterChips({ t, view, setView, scoped, workspaces }) {
  const labelOf = { workspaceId: (v) => (workspaces.find((w) => w.id === v) || {}).title || v, type: (v) => t('type.' + v), source: (v) => t('source.' + v), risk: (v) => t('risk.' + v) };
  const names = { workspaceId: t('filter.workspace'), type: t('filter.type'), source: t('filter.source'), risk: t('filter.risk') };
  const chips = Object.keys(labelOf).filter((key) => toList(view[key]).length && !(scoped && key === 'workspaceId'));
  const keyword = typeof view.keyword === 'string' && view.keyword.trim();
  if (!chips.length && !keyword) return null;
  return h('div', { className: 'rvw-chips', 'data-rvw-chips': true },
    keyword ? h('span', { className: 'rvw-chip', 'data-chip': 'keyword' }, h('span', null, t('filter.keyword') + '：' + view.keyword.trim()), h('button', { type: 'button', 'aria-label': t('filter.clear'), onClick: () => setView({ keyword: '' }) }, '×')) : null,
    chips.map((key) => h('span', { key, className: 'rvw-chip', 'data-chip': key }, h('span', null, names[key] + '：' + toList(view[key]).map(labelOf[key]).join('、')), h('button', { type: 'button', 'aria-label': t('filter.clear'), onClick: () => setView({ [key]: '' }) }, '×'))),
    h('button', { type: 'button', className: 'rvw-chips-clear', 'data-rvw-clear-filters': true, onClick: () => setView(clearQueryFilters(view, scoped)) }, t('filter.clear')));
}

const LIST_REFRESH_MS = 10000;

function ListView(props) {
  const { api, t, nav, scoped, view, setView, openSettings } = props;
  const [settingsFailed, setSettingsFailed] = React.useState(false);
  const loaded = useLoad(() => api.listReviews({ type: backendValue(view.type), workspaceId: backendValue(view.workspaceId) }), [api, JSON.stringify([view.type, view.workspaceId])], { cache: 'list:' + JSON.stringify([view.type, view.workspaceId]) });
  const scanLoaded = useLoad(() => api.getScan({}), [api], { cache: 'scan' });
  const read = (options) => { loaded.reload({ silent: true, ...options }); return scanLoaded.reload({ silent: true, ...options }); };
  const reload = () => { read(); if (props.onChanged) props.onChanged(); };
  const scan = scanLoaded.value;
  const operation = useRefreshScan({ api, scan, read, onChanged: props.onChanged });
  useRefreshOnFocus(reload);
  // 每 10 秒在后台刷新列表与扫描时间：不进入 loading，失败时保留已显示的内容。
  usePolling(() => { loaded.reload({ silent: true }); scanLoaded.reload({ silent: true }); }, LIST_REFRESH_MS);
  const value = loaded.value;
  const all = value ? value.reviews : [];
  const { counts, rows } = useMemo(() => reviewFilterResult(all, view, { description: descLine, typeLabel: (type) => t('type.' + type) }), [all, view.status, view.type, view.workspaceId, view.keyword, view.source, view.risk, t]);
  const workspaces = value ? value.workspaces : [];
  const total = counts.all;
  const filtered = hasQueryFilters(view, scoped);
  const clear = () => setView(clearQueryFilters(view, scoped));
  // 数字槽始终渲染：首次加载中是空串（宽度预留），0 显示 0；所有页签同一种灰，不按状态上色。
  const items = STATUS_TABS.filter((id) => id !== 'withdrawn' || counts.withdrawn > 0 || view.status === 'withdrawn').map((id) => ({
    id, label: t('tab.' + id),
    count: value ? String(id === 'all' ? total : (counts[id] || 0)) : '',
  }));
  const firstLoad = loaded.status === 'loading' && !value;
  const showSkeleton = useDelayedFlag(firstLoad);
  const ready = Boolean(value);
  const pendingView = view.status === 'pending';
  const row = (item) => h(ReviewRow, { key: item.workspace.id + '/' + item.id, t, item, scoped, onOpen: () => nav.open(item.workspace.id, item.id) });
  let body = null;
  if (firstLoad || showSkeleton) body = h(ListSkeleton, { visible: showSkeleton });
  else if (ready && rows.length === 0) {
    // 待审核清空是「都处理完了」：柔和圆底图标加一行短字，贴在工具栏下方；其他页签保持同样高度的空白占位。
    body = filtered
      ? h('div', { className: 'rvw-empty', role: 'status' }, h('span', { className: 'rvw-empty-text' }, t('empty.filtered')), h('button', { type: 'button', className: 'wb-btn wb-btn-ghost', onClick: clear }, t('filter.clear')))
      : pendingView
      ? h('div', { className: 'rvw-empty', role: 'status' }, h('span', { className: 'rvw-empty-icon' }, h(Icon, { name: 'ok', size: 24 })), h('span', { className: 'rvw-empty-text' }, t('empty.pending')))
      : h('div', { className: 'rvw-empty' });
  } else if (rows.length > 0) body = h('ul', { className: 'rvw-list', 'aria-label': t('title') }, rows.map(row));
  return h('div', null,
    h('div', { className: 'wb-page-head rvw-head' },
      h('h1', null, t('title')),
      h('div', { className: 'wb-page-actions' },
        h(ScanStatus, { t, scan, operation }),
        h(FilterMenu, { t, view, setView, scoped, workspaces, all }),
        h(IconButton, { name: 'settings', label: t('settings.open'), 'data-rvw-settings': true, onClick: () => setSettingsFailed(!(openSettings && openSettings() !== false)) }),
        h(IconButton, { name: 'refresh', label: t('refresh'), 'data-rvw-refresh': true, 'aria-busy': operation.busy ? 'true' : undefined, onClick: operation.refresh, disabled: operation.busy }))),
    settingsFailed ? h('p', { className: 'rvw-muted', role: 'status' }, t('settings.unavailable')) : null,
    h('div', { className: 'rvw-toolbar' },
      h(Tabs, { label: t('title'), value: view.status, onChange: (status) => setView({ status }), items })),
    h(FilterChips, { t, view, setView, scoped, workspaces }),
    props.modelNotice,
    h(React.Fragment, null,
        h(ui.LoadStatus, { t, load: loaded.value ? loaded : { ...loaded, error: null } }),
        !loaded.value ? h(ErrorBox, { t, error: loaded.error }, h(Button, { onClick: loaded.reload }, t('retry'))) : null),
    body);
}

module.exports = { ListView, STATUS_TABS, TYPES, riskText, initialBadge, STATUS_TONE, sourceKind, firstSentence, descLine };
