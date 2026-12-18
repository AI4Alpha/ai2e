// Consistency between the shared tab-order table (plugins/ui-kit/src/tab-order.js) and the order numbers the third-party patches
// write into the plugins. Pure: reads only the files it is given. A patch that disagrees would silently reorder the tabs.
import fs from 'node:fs';
import { join } from 'node:path';

// Where each patched tab's order lives. `pattern` captures the number from the text the patch writes (the "+" lines of a diff,
// or the "to" side of an exact replacement).
export const PATCHED_TABS = [
  { tab: 'taskboard', file: 'dsh-task-board-1.1.5.patch', pattern: /^\+.*id: 'taskboard', order: (\d+)/m },
  { tab: 'fleet', file: 'dsh-context-0.85.1.replace.json', pattern: /id:`fleet`,order:(\d+),/ },
  { tab: 'context', file: 'dsh-context-0.85.1.replace.json', pattern: /order:(\d+),locale:Z_,label:\(\)=>t\(`tab\.context`\)/ },
  { tab: 'git', file: 'dsh-ide-git-0.27.4.patch', pattern: /^\+.*CONVERSATION_VIEW_ID, order: (\d+)/m },
  { tab: 'git', file: 'dsh-ide-git-0.34.3.patch', pattern: /^\+.*CONVERSATION_VIEW_ID, order: (\d+)/m },
];

const textOf = (dir, file) => {
  const raw = fs.readFileSync(join(dir, file), 'utf8');
  if (!file.endsWith('.replace.json')) return raw;
  return JSON.parse(raw).replacements.map(r => r.to).join('\n');
};

/** @returns {string[]} one message per inconsistency; empty when the table, the patches and the two scales agree. */
export function tabOrderProblems({ table, patchDir, patched = PATCHED_TABS }) {
  const problems = [];
  const { conversation, sidebarRight } = table;
  for (const [name, scale] of Object.entries({ conversation, sidebarRight })) {
    const seen = new Map();
    for (const [tab, order] of Object.entries(scale ?? {})) {
      if (!Number.isInteger(order)) problems.push(name + '.' + tab + ': order must be an integer');
      if (seen.has(order)) problems.push(name + ': ' + tab + ' and ' + seen.get(order) + ' share order ' + order);
      seen.set(order, tab);
    }
  }
  const byOrder = scale => Object.entries(scale).sort((a, b) => a[1] - b[1]).map(([tab]) => tab);
  const expected = byOrder(conversation).filter(tab => tab in sidebarRight);
  if (JSON.stringify(expected) !== JSON.stringify(byOrder(sidebarRight))) problems.push('sidebarRight order (' + byOrder(sidebarRight).join(' < ') + ') differs from conversation order (' + expected.join(' < ') + ')');
  for (const { tab, file, pattern } of patched) {
    if (!(tab in conversation)) { problems.push(tab + ': patched in ' + file + ' but missing from the conversation table'); continue; }
    let match;
    try { match = pattern.exec(textOf(patchDir, file)); } catch (error) { problems.push(file + ': ' + error.message); continue; }
    if (!match) problems.push(file + ': no order found for ' + tab + ' (the patch changed shape; update PATCHED_TABS)');
    else if (Number(match[1]) !== conversation[tab]) problems.push(file + ': ' + tab + ' is order ' + match[1] + ' but the table says ' + conversation[tab]);
  }
  for (const tab of Object.keys(conversation)) {
    const own = tab in sidebarRight || tab === 'architecture-map' || tab === 'experiment-board';
    if (!own && !patched.some(p => p.tab === tab)) problems.push(tab + ': in the table but neither Workbench-owned nor patched');
  }
  return problems;
}
