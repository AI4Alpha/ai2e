import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TAB_ORDER } from '../../ui-kit/src/tab-order.js';
import { PATCHED_TABS, tabOrderProblems } from '../maintenance/tab-order.mjs';

const patchDir = fileURLToPath(new URL('../maintenance/', import.meta.url));

test('the shipped table agrees with every patch', () => {
  assert.deepEqual(tabOrderProblems({ table: TAB_ORDER, patchDir }), []);
});

test('a patch with a different number is reported', () => {
  const table = { ...TAB_ORDER, conversation: { ...TAB_ORDER.conversation, git: 7 } };
  const problems = tabOrderProblems({ table, patchDir });
  assert.equal(problems.filter(p => p.includes('git is order 6 but the table says 7')).length, 2);
});

test('duplicate orders and a differing sidebar order are reported', () => {
  const dup = { conversation: { ...TAB_ORDER.conversation, 'experiment-board': 8 }, sidebarRight: TAB_ORDER.sidebarRight };
  assert.ok(tabOrderProblems({ table: dup, patchDir }).some(p => p.includes('share order 8')));
  const swapped = { conversation: TAB_ORDER.conversation, sidebarRight: { 'architecture-map': 32, 'experiment-board': 30 } };
  assert.ok(tabOrderProblems({ table: swapped, patchDir }).some(p => p.startsWith('sidebarRight order')));
});

test('a patch that changed shape is reported, not skipped', () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'tab-order-'));
  try {
    for (const file of new Set(PATCHED_TABS.map(p => p.file))) fs.writeFileSync(join(dir, file), file.endsWith('.json') ? '{"replacements":[]}' : '');
    const problems = tabOrderProblems({ table: TAB_ORDER, patchDir: dir });
    assert.equal(problems.length, PATCHED_TABS.length);
    assert.ok(problems.every(p => p.includes('no order found')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a tab in the table that nothing owns or patches is reported', () => {
  const table = { conversation: { ...TAB_ORDER.conversation, mystery: 99 }, sidebarRight: TAB_ORDER.sidebarRight };
  assert.ok(tabOrderProblems({ table, patchDir }).some(p => p.startsWith('mystery:')));
});
