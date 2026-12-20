// Capability read model: stable identity only. Labels never merge different IDs.
export const PANEL_GROUP = ['@ai4a/experiment-board:board', '@ai4a/config-board:board', '@ai4a/monitor-panel:page', '@ai4a/connector:page'];
export const PANEL_ORDER = ['@ai4a/workflow:page', 'mnemon', 'schedules', '@ai4a/linear-agent:page'];
export function normalizeNavigation({ entries = [], mainIds = [] } = {}) {
  const main = new Set(mainIds), byId = new Map(), conflicts = new Set();
  for (const row of entries) {
    if (!row || typeof row.id !== 'string' || typeof row.label !== 'string' || !main.has(row.id)) continue;
    const prior = byId.get(row.id);
    if (prior && prior.label !== row.label) conflicts.add(row.id);
    else if (!prior) byId.set(row.id, { id: row.id, label: row.label });
  }
  for (const id of conflicts) byId.delete(id);
  const project = ids => ids.flatMap(id => byId.has(id) ? [byId.get(id)] : []);
  return { panels: project(PANEL_GROUP), rows: project(PANEL_ORDER), conflicts: [...conflicts], available: [...byId.keys()] };
}
export { createDomJournal } from './dom-journal.js';
