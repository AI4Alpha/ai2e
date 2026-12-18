// Deterministic client projection of an already-authorized list. Never searches raw actions,
// evidence, model responses, or native request payloads. The caller supplies the visible description.
const { riskLevel } = require('./risk-view');
const STATUS_TABS = Object.freeze(['all', 'pending', 'ai_approved', 'approved', 'answered', 'rejected', 'executed', 'execution_failed', 'withdrawn']);
const TYPES = Object.freeze(['commit', 'push', 'sync', 'pr_merge', 'issue_mark', 'task_mark', 'confirmation', 'other', 'permission', 'question']);
const SOURCES = Object.freeze(['ai', 'scan', 'native']);
const RISKS = Object.freeze(['low', 'medium', 'high', 'critical']);

function sourceKind(item) {
  return item?.nativePermission || item?.nativeQuestion ? 'native' : item?.source?.kind === 'scan' ? 'scan' : 'ai';
}
/** A filter dimension holds one value, several (multi-select) or nothing; strings and arrays are both accepted. */
function toList(value) { return Array.isArray(value) ? value.filter(Boolean) : value ? [value] : []; }
/** The single backend filter value: only an exact one-element selection can be pushed to the host; several are filtered here. */
function backendValue(value) { const list = toList(value); return list.length === 1 ? list[0] : undefined; }
function toggleIn(value, item) { const list = toList(value); return list.includes(item) ? list.filter((x) => x !== item) : [...list, item]; }
function keywordText(value) { return typeof value === 'string' ? value.trim().toLowerCase() : ''; }
function hasQueryFilters(view = {}, scoped = false) {
  return Boolean(keywordText(view.keyword) || toList(view.type).length || toList(view.source).length || toList(view.risk).length || (!scoped && toList(view.workspaceId).length));
}
function clearQueryFilters(view = {}, scoped = false) {
  return { keyword: '', type: '', source: '', risk: '', workspaceId: scoped ? (view.workspaceId || '') : '' };
}
function filterReviews(reviews, view = {}, projection = {}) {
  const terms = keywordText(view.keyword).split(/\s+/).filter(Boolean);
  const description = projection.description || (item => typeof item.summary === 'string' ? item.summary.split('\n')[0] : '');
  const typeLabel = projection.typeLabel || (type => type);
  return (Array.isArray(reviews) ? reviews : []).filter(item => {
    const types = toList(view.type), workspaces = toList(view.workspaceId), sources = toList(view.source), risks = toList(view.risk);
    if (types.length && !types.includes(item.type)) return false;
    if (workspaces.length && !workspaces.includes(item.workspace?.id)) return false;
    if (sources.length && !sources.includes(sourceKind(item))) return false;
    if (risks.length && !risks.includes(riskLevel(item.risk))) return false;
    if (terms.length) {
      const text = [item.title, description(item), item.type, typeLabel(item.type)].filter(value => typeof value === 'string').join(' ').toLowerCase();
      if (!terms.every(term => text.includes(term))) return false;
    }
    return true;
  });
}
function reviewFilterResult(reviews, view = {}, projection) {
  const matching = filterReviews(reviews, view, projection);
  const counts = Object.fromEntries(STATUS_TABS.map(status => [status, 0]));
  counts.all = matching.length;
  for (const item of matching) if (Object.hasOwn(counts, item.status) && item.status !== 'all') counts[item.status] += 1;
  return { counts, rows: matching.filter(item => !view.status || view.status === 'all' || item.status === view.status) };
}
module.exports = { toList, backendValue, toggleIn, STATUS_TABS, TYPES, SOURCES, RISKS, sourceKind, hasQueryFilters, clearQueryFilters, filterReviews, reviewFilterResult };
