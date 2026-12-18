// Shared native-question surface. Answers return to the original request, never a verdict.
const React = require('react');
const { Button, errorText } = require('./ui');
const h = React.createElement;
const { useEffect, useId, useRef, useState } = React;

function questionAnswers(questions, draft) {
  return questions.map(question => {
    const value = draft[question.id];
    const selected = (question.options || []).filter(option => value?.selected?.includes(option.label)).map(option => option.label);
    const custom = value?.other && typeof value.custom === 'string' ? value.custom.trim() : '';
    return { id: question.id, selected, ...(custom ? { custom } : {}) };
  });
}
function questionPending(review) {
  return Boolean(review?.nativeQuestion) && review.status === 'pending' && review.nativeQuestion.state === 'pending';
}

function QuestionForm({ t, api, workspaceId, review, disabled = false, onStart, onSuccess, onFailure, onRefresh }) {
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [stale, setStale] = useState(false);
  const [submitted, setSubmitted] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const locked = useRef(false);
  const mounted = useRef(true);
  const identity = [workspaceId, review.id, review.contentRevision].join('/');
  const current = useRef(identity);
  current.current = identity;
  const group = useId();
  const questions = Array.isArray(review.questions) ? review.questions : [];
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { setDraft({}); setError(null); setStale(false); setSubmitted(null); setReceipt(null); setBusy(false); locked.current = false; }, [identity]);
  const effective = receipt || review;
  const pending = questionPending(effective) && !submitted;
  const inactive = disabled || busy || stale || !pending;
  const update = (question, change) => {
    if (inactive) return;
    setDraft(previous => ({ ...previous, [question.id]: { selected: [], other: false, custom: '', ...previous[question.id], ...change } }));
  };
  const submit = async event => {
    event.preventDefault();
    if (inactive || locked.current || !questions.length || !review.source?.sessionId) return;
    const operation = onStart ? onStart() : true;
    if (!operation) return;
    locked.current = true;
    setBusy(true); setError(null);
    const requestIdentity = identity;
    const answers = questionAnswers(questions, draft);
    let result;
    try {
      result = await api.answerQuestion({ workspaceId, reviewId: review.id, sessionId: review.source.sessionId,
        expectedRevision: review.contentRevision, answers });
    } catch (failure) {
      result = { ok: false, error: { code: failure?.code || 'TRANSPORT', message: failure?.message || '' } };
    }
    if (result?.ok) onSuccess?.(operation, result.value);
    else onFailure?.(operation, result?.error);
    if (!mounted.current || current.current !== requestIdentity) return;
    locked.current = false; setBusy(false);
    if (result?.ok) {
      if (result.value?.review) setReceipt(result.value.review);
      if (!result.value?.review || result.value.review.status === 'answered') setSubmitted(answers);
      else setStale(true);
      onRefresh?.();
    }
    else {
      const failure = result?.error || { code: 'UNKNOWN' };
      setError(failure);
      if (failure.code === 'CONFLICT') { setStale(true); onRefresh?.(); }
    }
  };
  const answer = question => (submitted || (Array.isArray(effective.answers) ? effective.answers : [])).find(item => item.id === question.id);
  const body = questions.map((question, index) => {
    const value = draft[question.id] || { selected: [], other: false, custom: '' };
    const choice = (option, other = false) => h('label', { key: other ? 'other' : 'option:' + option.label, className: 'wb-check rvw-question-option' },
      h('input', { type: question.multiSelect ? 'checkbox' : 'radio', name: group + '-' + index, disabled: inactive,
        checked: other ? value.other : value.selected.includes(option.label),
        onChange: event => {
          if (other) update(question, { other: event.target.checked, ...(question.multiSelect ? {} : { selected: [] }) });
          else update(question, { selected: question.multiSelect ? (event.target.checked ? [...value.selected, option.label] : value.selected.filter(label => label !== option.label)) : [option.label], ...(question.multiSelect ? {} : { other: false }) });
        } }),
      h('span', null, other ? t('question.other') : option.label,
        !other && option.description ? h('span', { className: 'rvw-muted rvw-question-description' }, option.description) : null));
    const saved = answer(question);
    return h('fieldset', { key: question.id, className: 'rvw-question', disabled: inactive },
      h('legend', null, question.header || question.question),
      question.header ? h('p', { className: 'rvw-question-text' }, question.question) : null,
      question.detail ? h('p', { className: 'rvw-question-text rvw-muted' }, question.detail) : null,
      pending ? h(React.Fragment, null,
        (question.options || []).map(option => choice(option)), choice(null, true),
        value.other ? h('label', { className: 'rvw-question-custom' }, t('question.custom'), h('textarea', { className: 'wb-input rvw-textarea', rows: 3, maxLength: 4000, value: value.custom, disabled: inactive, onChange: event => update(question, { custom: event.target.value }) })) : null,
        h(Button, { kind: 'quiet', disabled: inactive, onClick: () => update(question, { selected: [], other: false, custom: '' }) }, t('question.skip')))
        : h('div', { className: 'rvw-question-answer' }, saved?.selected?.map(label => h('p', { key: label }, label)), saved?.custom ? h('p', null, saved.custom) : null, saved && !saved.selected?.length && !saved.custom ? t('question.skipped') : null));
  });
  if (!pending) return h('div', { className: 'rvw-question-form', 'data-question-state': submitted ? 'answered' : effective.nativeQuestion.state },
    h('p', { role: 'status' }, t('question.' + (submitted ? 'answered' : effective.nativeQuestion.state))), body);
  return h('form', { className: 'rvw-question-form', onSubmit: submit, 'aria-label': t('question.title'), 'aria-busy': busy }, body,
    h('div', { className: 'rvw-question-feedback', 'aria-live': 'polite' }, error ? h('span', { role: 'alert' }, errorText(t, error)) : stale ? t('popup.changed') : ''),
    h('div', { className: 'rvw-question-submit' }, h(Button, { type: 'submit', kind: 'primary', disabled: inactive || !questions.length || !review.source?.sessionId }, busy ? t('busy') : t('question.submit'))));
}
module.exports = { QuestionForm, questionAnswers, questionPending };
