// One authoritative full-list snapshot drives the popup, count and tab tone.
const { isHumanReview } = require('./risk-view');
const { reviewTone } = require('./review-tone');
const { signature } = require('./snapshot');
function createPendingFeed({ setCount, onChange } = {}) {
  let snapshot = null, version = 0, previous = null;
  const workspaces = new Map();
  return {
    version: () => version,
    ingest(value) {
      if (!Array.isArray(value?.reviews)) return false;
      const next = signature(value.reviews);
      if (next === previous) return false;
      previous = next; snapshot = value.reviews; version++;
      setCount?.({ total: snapshot.filter(row => row.status === 'pending' && isHumanReview(row)).length });
      onChange?.(); return true;
    },
    async poll(sessionId, fallback) {
      let workspaceId = workspaces.get(sessionId);
      if (!snapshot || !workspaceId) {
        const found = await fallback();
        if (!found?.workspaceId) return found;
        workspaceId = found.workspaceId; workspaces.set(sessionId, workspaceId);
        if (!snapshot) return found;
      }
      return { workspaceId, tone: async seen => reviewTone((snapshot || []).filter(row => (row.workspaceId || row.workspace?.id) === workspaceId), seen) };
    },
  };
}
module.exports = { createPendingFeed };
