// One root overlay, backed by the same owner-authenticated Remote as the detail page.
const React = require('react');
const { Button, Badge, fill, errorText, addRefreshListeners } = require('./ui');
const { Icon } = require('./icons');
const { riskLevel: projectRiskLevel, riskClass, manualHintKey, needsRiskAttention, isHumanReview } = require('./risk-view');
const { summaryLead, ContentView } = require('./content-view');
const { ActionObjects } = require('./action-view');
const { projectAction } = require('./action-projection');
const { Markdown } = require('./md');
const STYLES = require('./styles');
const { observePopupPosition } = require('./popup-position');
const { DeliveryTarget, SessionLink, resolvedSessionTitle } = require('./page-detail');
const { NativePermissionInfo } = require('./native-info');
const { parseContent } = require('./content-view');
const { QuestionForm } = require('./question-form');
const h = React.createElement;
const { useEffect, useRef, useState, useSyncExternalStore } = React;

/** Structured content (## 总结 / 详细 / 风险): the summary section only, rendered as Markdown; otherwise the submitted summary as before. */
function summaryText(round, row) {
  if (!round) return row.summary || '';
  const parsed = parseContent(round.content || '');
  return (parsed.structured && parsed.summary) || round.summary || round.content || '';
}

function PopupCard({ queue, snapshot, api, t, refresh, onChanged, openSession }) {
  const element = useRef(null);
  const mounted = useRef(true);
  const [loaded, setLoaded] = useState(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(null);
  const [decision, setDecision] = useState(null);
  const [comment, setComment] = useState('');
  const [skip, setSkip] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const row = snapshot.current;
  const question = Boolean(row.nativeQuestion);
  useEffect(() => element.current ? observePopupPosition(element.current, { sessionId: row.source?.sessionId || row.sessionId }) : undefined, [row.id, row.source?.sessionId, row.sessionId]);
  const workspaceId = row.workspaceId || row.workspace?.id;
  const active = snapshot.phase === 'visible' && !snapshot.stale && !snapshot.busy && isHumanReview(row) && (!loaded?.review || isHumanReview(loaded.review));
  const matches = loaded?.review?.contentRevision === row.contentRevision && loaded.review.status === 'pending';
  const round = matches ? loaded.review.rounds?.at(-1) : null;
  const review = matches ? loaded.review : row;
  const source = review.source?.sessionId ? review.source
    : review.sessionId ? { sessionId: review.sessionId } : round?.origin?.conversation;
  const risk = round?.risk || row.risk;
  const riskLevel = projectRiskLevel(risk);
  const riskTone = riskLevel;
  const manualHint = manualHintKey({ risk, manualReason: round ? round.manualReason : row.manualReason, nativePermission: row.nativePermission });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let alive = true;
    api.getReview({ workspaceId, reviewId: row.id }).then(result => {
      if (!alive) return;
      if (!result.ok) { setError(result.error); return; }
      setLoaded(result.value);
      if (result.value?.review?.contentRevision !== row.contentRevision || result.value.review.status !== 'pending') { refresh(); return; }
      if (!isHumanReview(result.value.review)) refresh();
    });
    return () => { alive = false; };
  }, [api, workspaceId, row.id, row.contentRevision, refresh, retry]);
  useEffect(() => {
    const phase = snapshot.phase;
    if (phase !== 'entering' && phase !== 'exiting') return undefined;
    const token = snapshot.token;
    let alive = true;
    const finish = () => { if (alive) (phase === 'entering' ? queue.enterComplete : queue.exitComplete)(token); };
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof element.current?.animate !== 'function') { queueMicrotask(finish); return () => { alive = false; }; }
    const down = { transform: 'translateY(28px)', opacity: 0 };
    const shown = { transform: 'translateY(0)', opacity: 1 };
    const animation = element.current.animate(phase === 'entering' ? [down, shown] : [shown, down], {
      duration: phase === 'entering' ? 180 : 140, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards',
    });
    animation.finished.then(finish, () => {});
    return () => { alive = false; animation.cancel(); };
  }, [queue, snapshot.phase, snapshot.token]);
  const close = () => { queue.dismiss(snapshot.token); };
  const submit = async event => {
    event.preventDefault();
    if (question || !active || !matches || !decision) return;
    const operation = queue.decideStart(snapshot.token);
    if (!operation) return;
    setError(null);
    const result = await api.decide({ workspaceId, reviewId: row.id, expectedRevision: row.contentRevision,
      decision, comment, rework: decision === 'rejected' ? (skip ? 'none' : 'auto') : undefined });
    if (result.ok) {
      const receipt = result.value?.review;
      const rejected = receipt?.id === row.id && receipt.workspaceId === workspaceId && receipt.contentRevision === row.contentRevision && receipt.status === 'rejected' && (!receipt.nativePermission || receipt.nativePermission.state === 'rejected');
      queue.decideSuccess(operation, { decision: rejected ? 'rejected' : undefined });
      onChanged?.();
      refresh();
    } else {
      const stillCurrent = queue.isCurrent(operation);
      queue.decideFailure(operation);
      if (mounted.current && stillCurrent) setError(result.error);
      if (result.error?.code === 'CONFLICT') refresh();
    }
  };
  if (row.status !== 'pending' || !isHumanReview(row) || loaded?.review && (loaded.review.status !== 'pending' || !isHumanReview(loaded.review))) return null;
  return h('section', { ref: element, className: 'rvw-popup', role: 'dialog', 'aria-modal': false,
    'aria-label': t(question ? 'question.title' : 'popup.title'), 'data-popup-phase': snapshot.phase,
    'data-popup-review': row.id, 'data-popup-revision': row.contentRevision,
    onKeyDown: event => { if (event.key === 'Escape' && !snapshot.busy) { event.stopPropagation(); close(); } } },
    h('header', { className: 'rvw-popup-head', 'data-popup-risk': question ? undefined : riskLevel, 'data-popup-risk-tone': question ? undefined : riskTone }, question ? null : h('span', { className: 'rvw-popup-risk-icon', role: 'img', 'aria-label': t('popup.risk.' + riskLevel), title: t('popup.risk.' + riskLevel) }, h(Icon, { name: 'ok', size: 18 })),
      h('strong', null, t(question ? 'question.title' : 'popup.title')),
      snapshot.queue.length ? h('span', { className: 'rvw-muted' }, t('popup.remaining', { n: snapshot.queue.length })) : null,
      h('button', { type: 'button', className: 'rvw-crumb', disabled: snapshot.busy || snapshot.phase === 'exiting', onClick: close, 'aria-label': t('popup.close') }, h(Icon, { name: 'x', size: 16 }))),
    h('div', { className: 'rvw-popup-body' },
      h('h3', null, row.title),
      source?.sessionId ? h('dl', { className: 'rvw-kv', 'data-popup-origin': source.sessionId },
        h('dt', null, t('popup.conversationSource')),
        h('dd', null, h(SessionLink, { key: source.sessionId, t, id: source.sessionId, title: resolvedSessionTitle(source.title || (round?.origin?.conversation?.sessionId === source.sessionId ? round.origin.conversation.title : null), source.sessionId, loaded?.sessionTitles), exists: loaded?.sessions?.[source.sessionId], openSession }))) : null,
      question || row.nativePermission ? null : h(DeliveryTarget, { t, review: matches ? loaded.review : { nativePermission: row.nativePermission }, skipped: decision === 'rejected' && skip, sessions: loaded?.sessions, sessionTitles: loaded?.sessionTitles, openSession }),
      h('div', { className: 'rvw-row rvw-muted' }, row.workspace?.title || loaded?.workspace?.title || '', h(Badge, null, t('type.' + row.type)), question ? null : h(Badge, { className: riskClass(risk) }, t('risk.' + riskLevel))),
      !question && manualHint ? h('p', { className: needsRiskAttention(risk) || row.nativePermission ? 'rvw-popup-warning rvw-decide-hint' : 'rvw-muted rvw-decide-hint', 'data-manual-reason': round ? round.manualReason : row.manualReason }, t(manualHint)) : null,
      row.nativePermission ? h(NativePermissionInfo, { t, native: loaded?.review?.nativePermission || row.nativePermission, reason: (matches ? loaded.review.description : row.description) || row.summary }) : null,
      !question && !row.nativePermission && !expanded ? h('div', { className: 'rvw-popup-summary rvw-popup-md' }, h(Markdown, { text: summaryText(round, row) })) : null,

      !question && !row.nativePermission && !expanded && round?.action?.description ? h('p', { className: 'rvw-popup-action' }, round.action.description) : null,
      !(question ? matches : round) && !error ? h('div', { className: 'rvw-popup-state', role: 'status' }, t('popup.loading')) : null,
      snapshot.stale ? h('div', { className: 'rvw-popup-state', role: 'status' }, t('popup.changed')) : null,
      snapshot.persistenceError ? h('p', { className: 'rvw-popup-warning', role: 'status' }, t('popup.storageError')) : null,
      error ? h('div', { className: 'rvw-popup-warning', role: 'alert' }, errorText(t, error), !loaded ? h(Button, { kind: 'quiet', onClick: () => { setError(null); setRetry(value => value + 1); } }, t('retry')) : null) : null,
      question && matches ? h(QuestionForm, { key: row.id + ':' + row.contentRevision, t, api, workspaceId, review: loaded.review, disabled: !active,
        onStart: () => active && matches ? queue.decideStart(snapshot.token) : null,
        onSuccess: operation => { queue.decideSuccess(operation); onChanged?.(); },
        onFailure: operation => queue.decideFailure(operation), onRefresh: refresh }) : null,
      !question && expanded ? h('div', { className: 'rvw-popup-details', id: 'rvw-popup-details', 'data-popup-details': true },
        round ? h(React.Fragment, null,
          h(ContentView, { t, text: round.content }),
          h(ActionObjects, { t, projection: projectAction(loaded.review, round) }),
          round.action?.description ? h('p', { className: 'rvw-popup-action' }, round.action.description) : null,
          round.evidence ? h('div', null, h('h4', null, t('d.evidence')), h(Markdown, { text: round.evidence })) : null,
          round.initialReview?.comment ? h('div', null, h('h4', null, t('d.initial')), h(Markdown, { text: round.initialReview.comment })) : null,
          h('details', { className: 'rvw-popup-raw' }, h('summary', null, t('d.original')), h('pre', { className: 'rvw-pre' }, JSON.stringify({ content: round.content, summary: round.summary, evidence: round.evidence, action: round.action, risk: round.risk }, null, 2))))
        : h('div', { className: 'rvw-popup-state' }, t('popup.loading'))) : null),
    question ? null : h('footer', { className: 'rvw-popup-foot' },
      h('form', { onSubmit: submit, className: 'rvw-popup-footer-form' },
        decision && !row.nativePermission ? h('div', { className: 'rvw-popup-form' },
          row.nativePermission ? null : h('label', null, t('popup.comment'), h('textarea', { className: 'wb-input rvw-textarea', rows: 2, value: comment, maxLength: 4000,
            disabled: !active, onChange: event => setComment(event.target.value), placeholder: t(matches && loaded.review?.skillEvolution ? 'act.noteLocal' : 'act.note') })),
          decision === 'rejected' && !row.nativePermission && !(matches && loaded.review?.skillEvolution) ? h('label', { className: 'wb-check rvw-skip' }, h('input', { type: 'checkbox', checked: skip, disabled: !active, onChange: event => setSkip(event.target.checked) }), t('act.noRework')) : null) : null,
        h('div', { className: 'rvw-popup-footer-row' },
          h(Button, { kind: 'quiet', disabled: snapshot.phase === 'exiting', 'aria-expanded': expanded, 'aria-controls': 'rvw-popup-details', onClick: () => setExpanded(value => !value) }, t(expanded ? 'popup.lessDetails' : 'popup.details')),
          h('div', { className: 'rvw-popup-actions' },
            decision ? h(React.Fragment, null,
              h(Button, { kind: 'quiet', disabled: !active, onClick: () => { setDecision(null); setError(null); } }, t('popup.editCancel')),
              h(Button, { type: 'submit', kind: decision === 'approved' ? 'primary' : 'danger', disabled: !active || !matches }, snapshot.busy ? t('busy') : t(row.nativePermission ? (decision === 'approved' ? 'native.confirmAllow' : 'native.confirmDeny') : decision === 'approved' ? 'popup.confirmApprove' : 'popup.confirmReject')))
            : h(React.Fragment, null,
              h(Button, { kind: 'danger', disabled: !active || !matches, onClick: event => { event.preventDefault(); setDecision('rejected'); } }, t(row.nativePermission ? 'native.deny' : 'act.reject')),
              h(Button, { kind: 'primary', disabled: !active || !matches, onClick: event => { event.preventDefault(); setDecision('approved'); } }, t(row.nativePermission ? 'native.allow' : 'act.approve'))))))));
}

function ReviewPopup({ queue, api, tBound, onChanged, onSnapshot, storageKey, openSession }) {
  const snapshot = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot);
  const refreshRef = useRef(null);
  const [readError, setReadError] = useState(null);
  const [acknowledgedStorage, setAcknowledgedStorage] = useState(null);
  useEffect(() => {
    let alive = true, pending = false;
    const refresh = async () => {
      if (!alive || pending) return;
      pending = true;
      try {
        const result = await api.listReviews({});
        if (!alive) return;
        if (result.ok && Array.isArray(result.value?.reviews)) { if (onSnapshot?.(result.value) !== false) queue.ingest(result.value.reviews); queue.tick(); setReadError(null); }
        else setReadError(result.error || { code: 'UNAVAILABLE' });
      } finally { pending = false; }
    };
    refreshRef.current = refresh;
    refresh();
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') refresh(); }, 5000);
    const off = addRefreshListeners(refresh);
    const storage = event => { if (event.key === storageKey) queue.ingestDismissals(event.newValue); };
    window.addEventListener('storage', storage);
    return () => { alive = false; clearInterval(timer); off(); window.removeEventListener('storage', storage); refreshRef.current = null; };
  }, [queue, api, storageKey, onSnapshot]);
  const refresh = React.useCallback(() => refreshRef.current?.(), []);
  const t = (key, params) => fill(tBound(key), params);
  if (!snapshot.current) return snapshot.persistenceError && acknowledgedStorage !== snapshot.persistenceError ? h('div', { className: 'rvw-popup-seat' }, h('style', null, STYLES), h('div', { className: 'rvw-popup-storage', role: 'status' }, t('popup.storageError'), h(Button, { kind: 'quiet', onClick: () => setAcknowledgedStorage(snapshot.persistenceError) }, t('popup.close')))) : null;
  return h('div', { className: 'rvw-popup-seat' }, h('style', null, STYLES),
    h(PopupCard, { key: [snapshot.current.workspaceId || snapshot.current.workspace?.id, snapshot.current.id, snapshot.current.contentRevision].join('/'),
      queue, snapshot, api, t, refresh, onChanged, openSession }),
    readError ? h('div', { className: 'rvw-popup-read-error', role: 'status' }, t('popup.refreshError')) : null);
}
module.exports = { ReviewPopup, PopupCard };
