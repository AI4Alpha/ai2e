import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { STATUS_TABS, TYPES, sourceKind, filterReviews, reviewFilterResult, clearQueryFilters, hasQueryFilters } = require('../client/src/review-filters.js');
const row = (id, patch = {}) => ({ id, title: 'Deploy API', summary: 'Visible summary', type: 'commit', status: 'pending', risk: { level: 'low' }, source: { kind: 'ai' }, workspace: { id: 'a' }, ...patch });
const ids = rows => rows.map(item => item.id);

test('query dimensions combine and counts exclude only status without mutating source', () => {
  const rows = [row('pending'), row('approved', { status: 'approved' }), row('ai', { status: 'ai_approved' }), row('different-ws', { workspace: { id: 'b' } }), row('different-type', { type: 'push' }), row('different-risk', { risk: { level: 'high' } }), row('different-source', { source: { kind: 'scan' } })];
  const before = JSON.stringify(rows);
  const view = { keyword: '  API  visible ', type: 'commit', workspaceId: 'a', source: 'ai', risk: 'low', status: 'approved' };
  const result = reviewFilterResult(rows, view);
  assert.deepEqual(ids(result.rows), ['approved']);
  assert.equal(result.counts.all, 3);
  assert.equal(result.counts.pending, 1);
  assert.equal(result.counts.ai_approved, 1);
  assert.equal(result.counts.approved, 1);
  assert.equal(JSON.stringify(rows), before);
  assert.deepEqual(reviewFilterResult(rows, { ...view, status: 'all' }).counts, result.counts);
});

test('keyword matches visible title, description and localized type only, never hidden raw fields', () => {
  const rows = [row('visible', { title: 'Alpha', summary: 'Preview', content: 'secret-content', action: { description: 'hidden-action' }, evidence: 'hidden-evidence', nativeQuestion: { questions: ['hidden-question'] } })];
  for (const keyword of ['ALPHA', 'preview', 'commit', '提交']) assert.deepEqual(ids(filterReviews(rows, { keyword }, { typeLabel: () => '提交' })), ['visible']);
  for (const keyword of ['secret-content', 'hidden-action', 'hidden-evidence', 'hidden-question']) assert.equal(filterReviews(rows, { keyword }).length, 0);
  assert.equal(filterReviews(rows, { keyword: 'shown' }, { description: () => 'Shown excerpt' }).length, 1);
  assert.equal(filterReviews(rows, { keyword: 'Preview' }, { description: () => 'Shown excerpt' }).length, 0);
});

test('legacy normal is low, medium/high/critical stay exact, missing and unknown never become high', () => {
  const rows = ['normal', 'low', 'medium', 'high', 'critical', 'unknown', undefined].map((level, i) => row(String(i), { risk: level ? { level } : undefined }));
  assert.deepEqual(ids(filterReviews(rows, { risk: 'low' })), ['0', '1']);
  assert.deepEqual(ids(filterReviews(rows, { risk: 'medium' })), ['2']);
  assert.deepEqual(ids(filterReviews(rows, { risk: 'high' })), ['3']);
  assert.deepEqual(ids(filterReviews(rows, { risk: 'critical' })), ['4']);
  assert.equal(filterReviews(rows).length, 7);
});

test('permission and question sources are native; answered is independent from approvals', () => {
  const rows = [row('permission', { type: 'permission', nativePermission: { state: 'pending' } }), row('question', { type: 'question', status: 'answered', nativeQuestion: { state: 'answered' } }), row('scan', { source: { kind: 'scan' } })];
  assert.equal(sourceKind(rows[0]), 'native'); assert.equal(sourceKind(rows[1]), 'native'); assert.equal(sourceKind(rows[2]), 'scan');
  assert.deepEqual(ids(filterReviews(rows, { source: 'native', type: 'question' })), ['question']);
  const result = reviewFilterResult(rows, { source: 'native', status: 'answered' });
  assert.deepEqual(ids(result.rows), ['question']); assert.equal(result.counts.pending, 1); assert.equal(result.counts.answered, 1); assert.equal(result.counts.approved, 0);
  assert.ok(TYPES.includes('question') && TYPES.includes('permission'));
  assert.ok(STATUS_TABS.includes('answered') && STATUS_TABS.includes('ai_approved') && STATUS_TABS.includes('approved'));
});

test('clear resets every query dimension, preserves status by omission and locks scoped workspace', () => {
  const view = { status: 'answered', keyword: 'foo', type: 'question', workspaceId: 'a', source: 'native', risk: 'high' };
  assert.equal(hasQueryFilters(view), true);
  assert.deepEqual(clearQueryFilters(view), { keyword: '', type: '', workspaceId: '', source: '', risk: '' });
  assert.equal({ ...view, ...clearQueryFilters(view) }.status, 'answered');
  const scoped = { ...view, ...clearQueryFilters(view, true) };
  assert.equal(scoped.workspaceId, 'a'); assert.equal(hasQueryFilters(scoped, true), false);
  assert.equal(hasQueryFilters({ keyword: '  ' }), false);
});
