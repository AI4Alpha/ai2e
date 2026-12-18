// 审核单详情：主栏（审核内容、来源、提交内容、待执行动作、初审意见、审核记录时间线）+ 侧栏（状态等键值、处理对话）+ 决定区。
// 宽屏（容器 ≥ 900px，container query）两栏，窄屏单列且决定区固定在底部。通过/驳回之后出现「下一个」倒计时。
const React = require('react');
const ui = require('./ui');
const { IconButton, Icon } = require('./icons');
const { manualGateOpinion, riskClass, manualHintKey, aiReviewStatusKey, processingFailure, reviewStatusKey, processingReason } = require('./risk-view');
const { STATUS_TONE, riskText, sourceKind, descLine } = require('./page-list');
const { filterReviews, backendValue } = require('./review-filters');
const { ContentView, summaryLead, isDuplicateSummary } = require('./content-view');
const { Markdown } = require('./md');
const { NativePermissionInfo } = require('./native-info');
const { ActionObjects } = require('./action-view');
const { projectAction } = require('./action-projection');
const { QuestionForm } = require('./question-form');

const h = React.createElement;
const { useEffect, useRef, useState } = React;
const { Badge, Button, ErrorBox, formatTime, relativeTime, copyText, useLoad, useAction, useRefreshOnFocus, usePolling } = ui;

const AUTO_NEXT_SECONDS = 5;
const PARAMS_FOLD = 6;
const safeUrl = (url) => (typeof url === 'string' && /^https?:/i.test(url) ? url : '');

function Section({ title, children, className }) {
  return h('section', { className: 'rvw-section' + (className ? ' ' + className : '') }, h('h2', null, title), children);
}

// ---- 主栏 -----------------------------------------------------------------------------------------------------------------

// 点击复制的等宽单行块：「已复制」的提示位置固定（不改变宽度）。
function CopyBlock({ t, text }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const copy = async () => {
    if (!(await copyText(text))) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return h('button', { type: 'button', className: 'rvw-argv', 'data-copied': copied ? 'true' : 'false', title: t('d.copy'), 'aria-label': t('d.copy') + ': ' + text, onClick: copy },
    h('code', { className: 'rvw-argv-text' }, text),
    h('span', { className: 'rvw-argv-flag', 'aria-live': 'polite' }, copied ? t('d.copied') : ''));
}

function paramValue(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

// 参数键值化：两列，长值截断并在 title 里给出全值；超过 6 项折叠。
function ParamsTable({ t, params }) {
  const entries = Object.entries(params);
  const row = ([key, value]) => h(React.Fragment, { key }, h('dt', { title: key }, key), h('dd', { className: 'rvw-param', title: paramValue(value) }, paramValue(value)));
  const head = entries.slice(0, PARAMS_FOLD);
  const rest = entries.slice(PARAMS_FOLD);
  return h('div', { className: 'rvw-params' },
    h('dl', { className: 'rvw-kv rvw-kv-params' }, head.map(row)),
    rest.length > 0 ? h('details', { className: 'rvw-more' }, h('summary', { className: 'rvw-muted' }, t('d.moreParams', { n: rest.length })), h('dl', { className: 'rvw-kv rvw-kv-params' }, rest.map(row))) : null);
}
function ActionBlock({ t, action, projection }) {
  if (!action) return null;
  return h(Section, { title: t('d.action'), className: 'rvw-action' },
    h(ActionObjects, { t, projection }),
    h('p', { className: 'rvw-text rvw-action-desc' }, action.description),
    h('details', { className: 'rvw-technical' },
      h('summary', null, t('d.technical')),
      action.argv ? h(CopyBlock, { t, text: action.argv.join(' ') }) : null,
      action.cwd ? h('dl', { className: 'rvw-kv' }, h('dt', null, t('d.cwd')), h('dd', { className: 'rvw-mono' }, action.cwd)) : null,
      action.params && Object.keys(action.params).length > 0 ? h(ParamsTable, { t, params: action.params }) : null,
      h(RawBlock, { t, field: 'action', value: JSON.stringify(action, null, 2) })));
}

function RawBlock({ t, field, value }) {
  const [copied, setCopied] = useState(false);
  return h('div', { className: 'rvw-original-field' },
    h(Button, { kind: 'quiet', className: 'rvw-raw-copy', 'aria-label': t('d.copyOriginal') + ': ' + field,
      onClick: async () => { if (await copyText(value)) setCopied(true); } }, copied ? t('d.copied') : t('d.copyOriginal')),
    h('pre', { className: 'rvw-pre', 'data-original-field': field }, value));
}

function OriginalSubmission({ t, round }) {
  return h('details', { className: 'rvw-section rvw-original' },
    h('summary', null, t('d.original')),
    ...['content', 'summary', 'evidence'].filter(key => typeof round[key] === 'string' && round[key]).map(key => h('div', { key },
      h('h4', null, t('d.' + key)), h(RawBlock, { t, field: key, value: round[key] }))));
}

/** 对话显示名：去掉标题中重复的对话 id 后缀；id 由链接的悬浮提示单独提供。 */
function sessionTitle(title, id) {
  const text = typeof title === 'string' ? title.trim() : '';
  if (!text || text === id || /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(text)) return '';
  return text.split('（' + id + '）').join('').split('(' + id + ')').join('').trim();
}

/** 三处入口共用当前对话标题，旧记录标题只作备选；存在性仍由 sessions 单独提供。 */
function resolvedSessionTitle(title, id, sessionTitles) {
  return sessionTitle(sessionTitles && sessionTitles[id], id) || sessionTitle(title, id);
}

/** 对话标题直接作为链接文字；没有标题时明确说明不可用，不把 id 当作标题。 */
function SessionLink({ t, id, title, exists, openSession }) {
  const [gone, setGone] = useState(false);
  if (exists === false || gone) return h('span', { className: 'rvw-muted rvw-session-gone', 'data-session': id }, t('session.gone'));
  const name = sessionTitle(title, id);
  const text = name || t('session.untitled');
  const tip = name ? text + '（' + id + '）' : text;
  return openSession
    ? h('button', { type: 'button', className: 'rvw-link rvw-session-link', 'data-session': id, title: tip, 'aria-label': text, onClick: () => { if (openSession(id) === false) setGone(true); } }, text)
    : h('span', { className: 'rvw-session-link', 'data-session': id, title: tip }, text);
}

/** Read-only projection: only the backend can promise reuse or a new conversation. */
function DeliveryTarget({ t, review, skipped = false, sessions = {}, sessionTitles = {}, openSession }) {
  // Host-owned skill-evolution requests never start a conversation.
  if (review?.nativeQuestion || review?.skillEvolution) return null;
  const target = review?.deliveryTarget;
  let kind = review?.nativePermission || skipped ? 'none' : target?.kind;
  if (kind === 'existing' && (!target.sessionId || sessions[target.sessionId] === false)) kind = 'unknown';
  if (!['existing', 'new', 'none'].includes(kind)) kind = 'unknown';
  const value = kind === 'existing'
    ? h(SessionLink, { key: target.sessionId, t, id: target.sessionId, title: resolvedSessionTitle(target.title, target.sessionId, sessionTitles), openSession })
    : t('delivery.' + kind);
  return h('dl', { className: 'rvw-kv', 'data-delivery-target': kind }, h('dt', null, t('session.open')), h('dd', null, value));
}

/** Aggregate backend history while retaining older reviews that only have snapshots. */
function relatedSessions(review) {
  const links = Array.isArray(review.sessionLinks) ? review.sessionLinks : [];
  const legacy = [{ ...review.source, role: 'source' }, ...(review.rounds || []).flatMap(round => [{ ...round.origin?.conversation, role: 'origin' }, ...(round.notifyHistory || []), ...(round.reworkHistory || []), round.notify, round.rework, ...(round.executions || []).map(execution => execution.by), round.processingFailure]), review.processingFailure, ...(review.processingFailureHistory || [])];
  const unique = new Map();
  for (const item of [...links, ...legacy]) {
    if (!item || typeof item.sessionId !== 'string' || !item.sessionId) continue;
    const previous = unique.get(item.sessionId);
    unique.set(item.sessionId, previous ? { ...item, ...previous, title: sessionTitle(item.title, item.sessionId) || previous.title } : item);
  }
  return [...unique.values()];
}

function RelatedList({ t, related }) {
  return h('ul', { className: 'rvw-related' }, related.map((item, i) => {
    const url = safeUrl(item.url);
    return h('li', { key: i }, h('span', { className: 'rvw-muted' }, t('related.' + item.kind)), ' ',
      url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, item.label) : h('span', null, item.label));
  }));
}

// 来源：谁、从哪触发、为什么需要审核。conversation / workspace 由插件填写，AI 无法伪造。
function OriginBlock({ t, round, review, sessions, sessionTitles, openSession, workspaceTitle, push }) {
  const origin = round.origin;
  if (!origin) return null;
  const kind = origin.kind === 'scan' ? 'scan' : sourceKind(review);
  const conversation = origin.conversation;
  const body = h('dl', { className: 'rvw-kv' },
      h('dt', null, t('d.trigger')), h('dd', null, t('origin.' + kind)),
      conversation ? h(React.Fragment, null, h('dt', null, t('d.conversation')),
        h('dd', null, h(SessionLink, { t, id: conversation.sessionId, title: resolvedSessionTitle(conversation.title, conversation.sessionId, sessionTitles), exists: sessions[conversation.sessionId], openSession }))) : null,
      h('dt', null, t('d.workspace')), h('dd', null, (origin.workspace && origin.workspace.title) || workspaceTitle || ''),
      origin.at ? h(React.Fragment, null, h('dt', null, t('d.originAt')), h('dd', { title: formatTime(origin.at) }, formatTime(origin.at))) : null,
      origin.reason ? h(React.Fragment, null, h('dt', null, t('d.reason')), h('dd', null, h(Markdown, { text: origin.reason }))) : null,
      origin.related && origin.related.length > 0 ? h(React.Fragment, null, h('dt', null, t('d.related')), h('dd', null, h(RelatedList, { t, related: origin.related }))) : null);
  // 定时扫描的来源是固定句式，折叠成一行；AI 提交的来源（对话、原因）默认展开。
  if (kind === 'scan') {
    return h('details', { className: 'rvw-section rvw-origin rvw-origin-fold' },
      h('summary', null, t('d.origin') + ' · ' + t('origin.scan') + (origin.at ? ' · ' + formatTime(origin.at) : '')), body);
  }
  return h(Section, { title: t('d.origin'), className: 'rvw-origin' }, body);
}

function OpinionBlock({ t, round }) {
  const initial = round.initialReview;
  if (!initial || initial.status !== 'done' || !initial.comment) return null;
  return h(Section, { title: t('d.initial') },
    h('div', { className: 'rvw-row' },
      h(Badge, { tone: initial.verdict === 'pass' ? 'success' : initial.verdict === 'concern' ? 'warning' : undefined }, t('initial.' + (initial.verdict || 'unknown'))),
      h('span', { className: 'rvw-muted' }, initial.provider || '')),
    h(Markdown, { text: initial.comment, className: 'rvw-opinion' }));
}

// 模型相关的错误码给出可操作的说明（去审核设置重新选择）；其余错误码原样显示。
const CODE_TEXT = ['model-unavailable', 'effort-unsupported', 'model-not-set'];
function codeText(t, code) {
  return code === 'global-model-unavailable' ? t('m.globalUnavailable') : CODE_TEXT.includes(code) ? t('code.' + code) : (code || '');
}

function author(t, by, authority) {
  if (by?.kind === 'system' && authority === 'risk-policy') return t('author.gate');
  return by && by.kind === 'ai' ? t('author.ai') : by && by.kind === 'system' ? t('author.system') : t('author.user');
}

// 审核记录：时间线（竖线 + 节点，节点颜色对应决定类型）；处理对话的链接与失败重试在对应节点上。
function Timeline({ t, round, review, sessions, sessionTitles, openSession, onRetry, retrying }) {
  const records = [];
  const failure = processingFailure(review, round);
  if (failure) records.push({ at: failure.at, tone: 'bad', head: t('author.system') + ' · ' + t(failure.kind === 'rework' ? 'processing.reworkFailed' : 'processing.executionFailed'), body: processingReason(t, failure), session: failure.sessionId ? { sessionId: failure.sessionId } : null });
  for (const d of round.decisions) records.push({ at: d.at, tone: d.decision === 'approved' ? 'good' : d.decision === 'withdrawn' ? 'neutral' : 'bad', head: author(t, d.by, d.authority) + ' · ' + t('decision.' + d.decision), body: d.comment });
  for (const e of round.executions) records.push({ at: e.at, tone: e.ok ? 'good' : 'bad', head: author(t, e.by) + ' · ' + t(e.ok ? 'exec.ok' : 'exec.fail'), body: e.result });
  const receipts = key => { const all = [...(round[key + 'History'] || []), round[key]].filter(Boolean); return all.filter((item, i) => all.findIndex(other => JSON.stringify(other) === JSON.stringify(item)) === i); };
  for (const r of receipts('rework')) {
    records.push({ at: r.at, tone: r.ok ? 'info' : 'bad', head: t('rework.' + (r.mode || 'new')), body: r.ok ? t('rework.ok') : t('rework.fail', { error: codeText(t, r.error) }), session: r, retry: !r.ok && JSON.stringify(r) === JSON.stringify(round.rework) });
  }
  for (const n of receipts('notify')) {
    records.push({ at: n.at, tone: n.ok ? 'info' : 'bad', head: t('notify.title'), body: n.ok ? t(n.created ? 'notify.okNew' : 'notify.ok') : t('notify.fail', { error: codeText(t, n.error) }), session: n, retry: !n.ok && JSON.stringify(n) === JSON.stringify(round.notify) });
  }
  records.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  if (records.length === 0) return null;
  const mutable = round.n === review.round;
  const retryAllowed = !failure || failure.retryable !== false;
  return h(Section, { title: t('d.records') }, h('ol', { className: 'rvw-timeline' }, records.map((r, i) => h('li', { key: i, className: 'rvw-record', 'data-tone': r.tone },
    h('div', { className: 'rvw-record-head' }, h('span', null, r.head), h('span', { title: formatTime(r.at) }, relativeTime(t, r.at))),
    r.body ? h(Markdown, { text: r.body }) : null,
    r.session && r.session.sessionId ? h('div', { className: 'rvw-record-session' }, h(SessionLink, { t, id: r.session.sessionId, title: resolvedSessionTitle(r.session.title, r.session.sessionId, sessionTitles), exists: sessions[r.session.sessionId], openSession })) : null,
    r.retry && mutable && onRetry ? h('div', { className: 'rvw-record-session' }, h(Button, { onClick: onRetry, disabled: retrying || !retryAllowed }, retrying ? t('busy') : t('act.retryNotify')), !retryAllowed ? h('span', { className: 'rvw-muted' }, t('processing.newReview')) : null) : null))));
}

// 「AI 生成 · 模型名」小字；描述生成失败时保留模板，失败原因只放在 title 里；没有描述记录时不显示。
function describerNote(t, describer) {
  if (!describer) return null;
  if (describer.status === 'done') return h('p', { className: 'rvw-muted rvw-describer', 'data-describer': 'done' }, t('d.aiGenerated', { model: describer.model || '' }));
  return h('p', { className: 'rvw-muted rvw-describer', 'data-describer': 'failed', title: codeText(t, describer.error) }, t('d.templateOnly'));
}

// 提交说明：与审核内容总结首句重复时不再显示（证据仍保留）；两者都没有就整块不出现。
function SubmissionBlock({ t, round, push }) {
  const duplicate = Boolean(round.content) && isDuplicateSummary(round.summary, summaryLead(round.content));
  if (duplicate && !round.evidence) return null;
  return h(Section, { title: t('d.summary') }, duplicate ? null : h(Markdown, { text: round.summary }),
    round.evidence ? h('details', null, h('summary', { className: 'rvw-muted' }, t('d.evidence')), h('pre', { className: 'rvw-pre' }, round.evidence)) : null);
}

// 阅读顺序：先是决策依据（审核内容与风险、初审意见、待执行动作），再是参考信息（说明、来源、审核记录）。
function RoundBody({ t, round, review, sessions, sessionTitles, openSession, onRetry, retrying, workspaceTitle }) {
  const projection = projectAction(review, round);
  const push = projection.push;
  // Native permission requests show the Host's own request (tool, command, reason, scope, expiry) and the timeline; the generic submission blocks add nothing.
  if (review.nativePermission) return h('div', null,
    h(Section, { title: t('native.request'), className: 'rvw-content-section' }, h(NativePermissionInfo, { t, native: review.nativePermission, reason: review.description })),
    h(Timeline, { t, round, review, sessions, sessionTitles, openSession, onRetry, retrying }));
  return h('div', null,
    round.content ? h(Section, { title: t('d.content'), className: 'rvw-content-section' }, h(ContentView, { t, text: round.content }), describerNote(t, round.describer)) : null,
    h(ActionBlock, { t, action: round.action, projection }),
    h(OpinionBlock, { t, round }),
    h(SubmissionBlock, { t, round, push }),
    h(OriginalSubmission, { t, round }),
    h(OriginBlock, { t, round, review, sessions, sessionTitles, openSession, workspaceTitle, push }),
    h(Timeline, { t, round, review, sessions, sessionTitles, openSession, onRetry, retrying }));
}

// ---- 侧栏 -----------------------------------------------------------------------------------------------------------------

function initialLine(t, initial) {
  if (!initial) return null;
  const done = initial.status === 'done';
  // 行里已有「初审」标签：值只留结论，去掉「初审：」前缀。
  const label = (done ? t('initial.' + (initial.verdict || 'unknown')) : t('initial.' + initial.status)).replace(/^(?:初审|Initial(?: review)?)\s*[：:]?\s*/, '');
  // 不可用 / 失败的技术原因（NO_PARENT 等）只放进 title
  return { label: label + (initial.provider ? ' · ' + initial.provider : ''), title: done ? undefined : codeText(t, initial.error) };
}

// 状态卡：已有决定（驳回、通过、撤销）后显示谁、何时、意见；待审时不渲染（决定区就是待办）。
const STATE_TONE = { ai_approved: 'good', approved: 'good', rejected: 'bad', executed: 'done', execution_failed: 'bad', withdrawn: 'neutral' };

function StatusCard({ t, review, round }) {
  if (review.nativePermission) return h('div', { className: 'rvw-status', role: 'status' }, t('native.' + review.nativePermission.state), review.nativePermission.reason ? h('p', { className: 'rvw-muted' }, review.nativePermission.reason) : null);
  const tone = STATE_TONE[review.status];
  if (!tone) return null;
  const decision = round.decisions[round.decisions.length - 1];
  const execution = round.executions[round.executions.length - 1];
  const last = review.status === 'executed' || review.status === 'execution_failed' ? (execution || decision) : decision;
  if (!last) return null;
  const failure = processingFailure(review, round);
  const comment = last === execution ? execution.result : last.comment;
  return h('div', { className: 'rvw-status', 'data-tone': tone },
    h('div', { className: 'rvw-status-head' },
      h('span', { className: 'rvw-status-dot', 'aria-hidden': true }),
      h('span', { className: 'rvw-status-text' }, t(reviewStatusKey(review, round))),
      h('span', { className: 'rvw-muted rvw-status-by', title: formatTime(last.at) }, t('d.decidedBy', { who: author(t, last.by, last.authority), when: relativeTime(t, last.at) }))),
    failure && decision ? h('p', { className: 'rvw-muted' }, t('processing.originalDecision', { decision: t('decision.' + decision.decision) })) : null,
    comment ? h(Markdown, { text: comment, className: 'rvw-status-note' }) : null,
    failure ? h('p', { className: 'rvw-muted', 'data-processing-failure': failure.kind }, processingReason(t, failure), failure.retryable === false ? ' · ' + t('processing.newReview') : '') : null);
}

function Side({ t, review, round, workspaceTitle, scoped, sessions, sessionTitles, openSession }) {
  const initial = initialLine(t, round.initialReview);
  const links = relatedSessions(review);
  const row = (label, value, key) => h(React.Fragment, { key: key || label }, h('dt', null, label), h('dd', null, value));
  return h('aside', { className: 'rvw-side', 'aria-label': t('d.info') },
    h(StatusCard, { t, review, round }),
    h('dl', { className: 'rvw-kv rvw-side-kv' },
      row(t('d.type'), t('type.' + review.type), 'type'),
      row(t('d.risk'), h(Badge, { className: riskClass(round.risk), title: riskText(t, round.risk) }, riskText(t, round.risk)), 'risk'),
      scoped ? null : row(t('d.workspace'), workspaceTitle, 'workspace'),
      row(t('d.submittedBy'), h('span', { title: formatTime(round.submittedAt) }, relativeTime(t, round.submittedAt)), 'time'),
      review.round > 1 ? row(t('d.round'), t('round', { n: review.round }), 'round') : null,
      initial ? row(t('d.initialShort'), h('span', { 'data-rvw-initial': true, title: initial.title || undefined }, initial.label), 'initial') : null,
      ...links.map(link => row(t(link.role === 'source' || link.role === 'origin' ? 'd.conversation' : 'session.open'), h(SessionLink, { key: link.sessionId, t, id: link.sessionId, title: resolvedSessionTitle(link.title, link.sessionId, sessionTitles), exists: link.archived === true ? false : link.exists ?? sessions[link.sessionId], openSession }), link.sessionId))),
    review.nativePermission || review.nativeQuestion ? null : h(DeliveryTarget, { t, review, sessions, sessionTitles, openSession }));
}

// ---- 决定区 + 下一个 --------------------------------------------------------------------------------------------------------

// 倒计时：决定后 5 秒内用户没有明确操作就触发 onFire。只有明确的操作（按下鼠标、键盘、触摸、输入）或点「取消」才取消，
// 鼠标移动、滚动不算（否则读内容时稍微动一下就永远不会跳）；页面不可见时暂停。组件卸载时清理。
function useCountdown(active, onFire) {
  const [left, setLeft] = useState(null);
  const cancelRef = useRef(null);
  const fire = useRef(onFire);
  fire.current = onFire;
  useEffect(() => {
    if (!active) { setLeft(null); return undefined; }
    let remaining = AUTO_NEXT_SECONDS;
    let done = false;
    setLeft(remaining);
    const targets = typeof document === 'undefined' ? [] : [['mousedown'], ['keydown'], ['touchstart'], ['input']];
    const stop = () => {
      done = true;
      clearInterval(timer);
      targets.forEach(([name, capture]) => document.removeEventListener(name, cancel, Boolean(capture)));
    };
    const cancel = () => { if (done) return; stop(); setLeft(null); };
    const timer = setInterval(() => {
      if (done) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      remaining -= 1;
      if (remaining <= 0) { stop(); setLeft(null); fire.current(); } else setLeft(remaining);
    }, 1000);
    targets.forEach(([name, capture]) => document.addEventListener(name, cancel, Boolean(capture)));
    cancelRef.current = cancel;
    return () => { if (!done) stop(); };
  }, [active]);
  return { left, cancel: () => { if (cancelRef.current) cancelRef.current(); } };
}

// 「下一个」：按钮（倒计时中文字替换）+ 倒计时中才可见的「取消」（位置常驻，不引起布局变化）+ 下一张的标题。
function NextButton({ t, next, left, onNext, onCancel, hasNext }) {
  const counting = left !== null;
  const label = counting && hasNext ? t('next.countdown', { n: left }) : t('next.label');
  const disabled = !hasNext;
  return h('div', { className: 'rvw-next-wrap' },
    h('div', { className: 'rvw-next-row' },
      h(Button, { kind: 'quiet', className: 'rvw-next', 'data-rvw-next': hasNext ? 'ready' : 'none', onClick: onNext, disabled, title: disabled ? t('next.none') : undefined, 'aria-label': disabled ? t('next.label') + ': ' + t('next.none') : undefined }, label),
      h(Button, { kind: 'quiet', className: 'rvw-next-cancel', onClick: onCancel, tabIndex: counting ? 0 : -1, 'aria-hidden': !counting, 'data-visible': counting ? 'true' : 'false' }, t('next.cancel'))),
    hasNext && next.title ? h('div', { className: 'rvw-next-title rvw-muted', title: next.title }, t('next.up', { title: next.title })) : null);
}

/** 通过/驳回：只在可决定（待审、已通过）时出现；已驳回、已撤销、已执行等不渲染。决定之后保留到离开本单，显示「下一个」。 */
function DecideArea({ t, api, workspaceId, review, round, next, nav, onDone }) {
  const [comment, setComment] = useState('');
  const [skip, setSkip] = useState(false);
  const [decided, setDecided] = useState(false);
  const action = useAction();
  const canApprove = review.status === 'pending';
  const canReject = review.status === 'pending';
  const decidable = canApprove || canReject;
  const hasNext = Boolean(next);
  const go = () => { if (next) nav.open(next.workspaceId, next.id); };
  const { left, cancel } = useCountdown(decided && hasNext, go);
  if (review.nativeQuestion || !decidable && !decided) return null;
  const aiStatus = aiReviewStatusKey(review, round);
  if (aiStatus) return h('div', { className: 'rvw-decide rvw-actionbar rvw-muted', role: 'status', 'data-ai-review': review.gateState || 'pending' }, t(aiStatus));
  const decide = async (decision) => {
    const outcome = await action.run(() => api.decide({ workspaceId, reviewId: review.id, expectedRevision: review.contentRevision, decision, comment: comment.trim() === '' ? undefined : comment, rework: decision === 'rejected' ? (skip ? 'none' : 'auto') : undefined }));
    if (outcome.ok) { setComment(''); setSkip(false); setDecided(true); onDone(); }
  };
  const showButtons = decidable;
  const manualHint = manualHintKey({ risk: round.risk, manualReason: round.manualReason, nativePermission: review.nativePermission });
  return h('div', { className: 'rvw-decide rvw-actionbar', role: 'region', 'aria-label': t('d.decision') },
    showButtons && manualHint ? h('p', { className: 'rvw-muted rvw-decide-hint', 'data-manual-reason': round.manualReason }, t(manualHint)) : null,
    showButtons && manualGateOpinion(review, round) ? h('p', { className: 'rvw-muted', 'data-gate-opinion': true }, manualGateOpinion(review, round)) : null,
    showButtons && !decided ? h('div', { className: 'rvw-reject' },
      review.nativePermission ? null : h('textarea', { className: 'wb-input rvw-textarea', value: comment, 'aria-label': t('act.note'), placeholder: t(review.skillEvolution ? 'act.noteLocal' : 'act.note'), maxLength: 4000, onChange: (e) => setComment(e.target.value) }),
      canReject && !review.nativePermission && !review.skillEvolution ? h('label', { className: 'wb-check rvw-skip' }, h('input', { type: 'checkbox', checked: skip, onChange: (e) => setSkip(e.target.checked) }), h('span', null, t('act.noRework'))) : null) : null,
    h(ErrorBox, { t, error: action.error }),
    showButtons ? h('div', { className: 'rvw-decide-row' },
      canReject ? h(Button, { kind: 'danger', onClick: () => decide('rejected'), disabled: action.busy }, t(review.nativePermission ? 'native.deny' : 'act.reject')) : null,
      canApprove ? h(Button, { kind: 'primary', onClick: () => decide('approved'), disabled: action.busy }, action.busy ? t('busy') : t(review.nativePermission ? 'native.allow' : 'act.approve')) : null) : null,
    h('div', { className: 'rvw-decide-next' }, h(NextButton, { t, next, left, onNext: go, onCancel: cancel, hasNext })));
}

// ---- 下一张待审 -------------------------------------------------------------------------------------------------------------

/**
 * 同一筛选（工作区、类型）下，按打开本单时的列表顺序排在本单之后的下一张待审单。顺序只取第一次加载（本单决定后会跳到列表最前，不能用新顺序），
 * 新到申请追加到本次阅读顺序；状态用最新一次加载，别处已处理的跳过。
 */
function useNextPending(api, filter, workspaceId, reviewId, version, t) {
  const loaded = useLoad(() => api.listReviews({ type: backendValue(filter.type), workspaceId: backendValue(filter.workspaceId) }), [api, JSON.stringify([filter.type, filter.workspaceId]), version], { cache: 'list:' + JSON.stringify([filter.type, filter.workspaceId]) });
  usePolling(() => loaded.reload({ silent: true }), 10000);
  const order = useRef(null);
  const scope = JSON.stringify([filter.type, filter.workspaceId, filter.keyword, filter.source, filter.risk]);
  const previousScope = useRef(scope);
  if (previousScope.current !== scope) { order.current = null; previousScope.current = scope; }
  const reviews = loaded.value ? filterReviews(loaded.value.reviews, filter, { description: descLine, typeLabel: type => t('type.' + type) }) : null;
  if (reviews && loaded.status === 'ready') {
    const keys = reviews.map(row => row.workspace.id + '/' + row.id);
    if (order.current === null) order.current = keys;
    else {
      const known = new Set(order.current);
      order.current = order.current.concat(keys.filter(key => !known.has(key)));
    }
  }
  if (!reviews || order.current === null) return null;
  const me = workspaceId + '/' + reviewId;
  const status = new Map(reviews.map((row) => [row.workspace.id + '/' + row.id, row]));
  const index = order.current.indexOf(me);
  for (const key of order.current.slice(index + 1)) {
    const row = status.get(key);
    if (key !== me && row && row.status === 'pending') return { workspaceId: row.workspace.id, id: row.id, title: row.title };
  }
  return null;
}

// ---- 页面 -----------------------------------------------------------------------------------------------------------------

function DetailView(props) {
  const { api, t, nav, scoped, workspaceId, reviewId, filter, openSession } = props;
  const [version, setVersion] = useState(0);
  const loaded = useLoad(() => api.getReview({ workspaceId, reviewId }), [api, workspaceId, reviewId], { cache: 'review:' + workspaceId + '/' + reviewId });
  const retry = useAction();
  const reload = () => { loaded.reload(); setVersion((n) => n + 1); if (props.onChanged) props.onChanged(); };
  useRefreshOnFocus(reload);
  const found = loaded.value;
  const review = found && found.review;
  const sessions = (found && found.sessions) || {};
  const sessionTitles = (found && found.sessionTitles) || {};
  const rounds = review ? (review.rounds || []).slice().reverse() : [];
  const latest = rounds[0];
  const next = useNextPending(api, filter || {}, workspaceId, reviewId, version, t);
  const retryNotify = async () => {
    const outcome = await retry.run(() => api.retryNotify({ workspaceId, reviewId }));
    if (outcome.ok) reload();
  };
  const shared = { t, review, sessions, sessionTitles, openSession, onRetry: retryNotify, retrying: retry.busy, workspaceTitle: found && found.workspace.title };
  return h('div', null,
    h('div', { className: 'wb-page-head rvw-head' },
      h('h1', null,
        h('button', { type: 'button', className: 'rvw-crumb', onClick: nav.list, title: t('back'), 'aria-label': t('back') }, h(Icon, { name: 'back' })),
        h('span', { className: 'wb-page-title' }, review ? review.title : ''),
        review ? h(Badge, { tone: STATUS_TONE[review.status] }, t(review.nativeQuestion ? 'question.' + review.nativeQuestion.state : review.nativePermission ? 'native.' + review.nativePermission.state : reviewStatusKey(review, latest))) : null),
      h('div', { className: 'wb-page-actions' },
        h(IconButton, { name: 'refresh', label: t('refresh'), onClick: reload, disabled: loaded.status === 'loading' && !review }))),
    props.modelNotice,
    h(React.Fragment, null,
        h(ui.LoadStatus, { t, load: loaded.value ? loaded : { ...loaded, error: null } }),
        !loaded.value ? h(ErrorBox, { t, error: loaded.error }, h(Button, { onClick: loaded.reload }, t('retry'))) : null),
    h(ErrorBox, { t, error: retry.error }),
    review?.nativeQuestion ? h('div', { className: 'rvw-detail', 'data-rvw-detail': true },
      h('div', { className: 'rvw-main' }, h(QuestionForm, { key: workspaceId + ':' + review.id + ':' + review.contentRevision, t, api, workspaceId, review, onRefresh: () => { loaded.reload({ silent: true }); setVersion(n => n + 1); props.onChanged?.(); } })))
    : review ? h('div', { className: 'rvw-detail', 'data-rvw-detail': true },
      h('div', { className: 'rvw-main' },
        h(RoundBody, Object.assign({ key: review.id + ':' + latest.n, round: latest }, shared)),
        rounds.slice(1).map((round) => h('details', { key: round.n, className: 'rvw-round' },
          h('summary', null, t('round', { n: round.n }) + ' · ' + formatTime(round.submittedAt)),
          h(RoundBody, Object.assign({ round }, shared))))),
      h(Side, { t, review, round: latest, workspaceTitle: found.workspace.title, scoped, sessions, sessionTitles, openSession }),
      h(DecideArea, { key: review.id, t, api, workspaceId, review, round: latest, next, nav, onDone: reload })) : null);
}

module.exports = { DetailView, sessionTitle, resolvedSessionTitle, RoundBody, SessionLink, DeliveryTarget, relatedSessions };
