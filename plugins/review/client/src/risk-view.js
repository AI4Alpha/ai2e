// Client projection only; the Host alone classifies risk and enforces the threshold.
const RISK_LEVELS = Object.freeze(['low', 'medium', 'high', 'critical']);
function riskLevel(risk) { return risk?.level === 'normal' ? 'low' : RISK_LEVELS.includes(risk?.level) ? risk.level : 'unknown'; }
function riskClass(risk) { return 'rvw-risk rvw-risk-' + riskLevel(risk); }
function needsRiskAttention(risk) { return ['high', 'critical'].includes(riskLevel(risk)); }
// manualReason is a Host-projected code, never the gate model's free-form reason.
function manualHintKey({ risk, manualReason, nativePermission } = {}) {
  if (nativePermission) return 'native.once';
  if (needsRiskAttention(risk)) return 'd.needsUser';
  const hints = {
    'gate-model-not-configured': 'manual.noGate',
    'gate-runner-unavailable': 'manual.gateUnavailable',
    'gate-unavailable': 'manual.gateUnavailable',
    'unverified-workspace-cwd': 'manual.scope',
    'unsupported-action-shape': 'manual.scope',
    'policy-blocked': 'manual.policy',
    'at-or-above-threshold': 'manual.threshold',
    'hard-manual': 'manual.required',
    'gate-manual': 'manual.gate',
  };
  if (Object.hasOwn(hints, manualReason)) return hints[manualReason];
  if (typeof manualReason === 'string' && manualReason) return 'manual.scope';
  return riskLevel(risk) === 'unknown' ? 'manual.unknown' : null;
}
function isHumanReview(review) { return review?.reviewAssignment !== 'gate'; }
function aiReviewStatusKey(review, round) {
  if (isHumanReview(review) || review?.status !== 'pending') return null;
  if (review.gateState === 'unavailable') return 'gate.unavailable';
  return 'gate.queued';
}
function manualGateOpinion(review, round) {
  const gate = round?.gate;
  if (review?.status !== 'pending' || !isHumanReview(review) || gate?.modelEvaluated !== true || (gate.status !== 'manual' && gate.decision !== 'manual')) return null;
  const opinion = typeof gate.actualComment === 'string' ? gate.actualComment : gate.comment;
  return typeof opinion === 'string' && opinion.trim() ? opinion.trim().slice(0, 2000) : null;
}
function processingFailure(review, round) {
  const failure = round ? round.processingFailure : review?.processingFailure;
  return failure && ['execution', 'rework'].includes(failure.kind) ? failure : null;
}
function reviewStatusKey(review, round) {
  return review?.status === 'execution_failed' && processingFailure(review, round)?.kind === 'rework' ? 'processing.reworkFailed' : 'status.' + review?.status;
}
function processingReason(t, failure) {
  const reason = typeof failure?.reason === 'string' ? failure.reason : '';
  const key = 'processing.reason.' + reason;
  const text = t(key);
  return text && text !== key ? text : reason;
}
module.exports = { manualGateOpinion, processingFailure, reviewStatusKey, processingReason, isHumanReview, aiReviewStatusKey, RISK_LEVELS, riskLevel, riskClass, needsRiskAttention, manualHintKey };
