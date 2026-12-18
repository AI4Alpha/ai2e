// The task board tab dot must start polling as soon as the session header renders, not only after the board tab was opened once.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const patch = readFileSync(new URL('../maintenance/dsh-task-board-1.1.5.patch', import.meta.url), 'utf8');
// The new side of the patch: context lines and added lines, as they read once the patch is applied.
const patched = patch.split('\n').filter((line) => (line.startsWith(' ') || line.startsWith('+')) && !line.startsWith('+++')).map((line) => line.slice(1)).join('\n');
const removed = patch.split('\n').filter((line) => line.startsWith('-') && !line.startsWith('---')).map((line) => line.slice(1)).join('\n');
const added = patch.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1)).join('\n');

test('the header utilities slot binds the current session and project itself', () => {
  assert.match(added, /function tbBindSession\(ctx, sessionId\)/, 'one shared binder');
  assert.match(added, /name: 'conversation\.session\.header\.utilities', id: 'dsh-task-board-unread', order: 9999, inject: function \(sessionId\) \{ tbBindSession\(ctx, sessionId\); return \{\}; \}/, 'utilities slot injects the session');
  assert.match(added, /inject: function \(sessionId, viewActions\) \{ tbBindSession\(ctx, sessionId\);/, 'the board view uses the same binder');
});

test('the blue dot is the only unread marker', () => {
  assert.match(added, /data-tone', 'blue'/);
  assert.ok(!/\\u\{1F534\}|\\u\{1F7E2\}/.test(added), 'no emoji dots');
});

test('opening the board marks it seen at once and clears the dot at once, with no 5 second wait', () => {
  assert.match(removed, /timer\.timeout\(markSeen, 5000\)/, 'the original 5 s timer is removed');
  assert.match(removed, /window\.setTimeout\(markSeen, 5000\)/, 'and its fallback');
  assert.ok(!/markSeen, 5000/.test(added), 'no timer comes back');
  assert.match(added, /\n\t+markSeen\(\);\n/, 'markSeen runs when the board view opens');
  assert.match(patched, /function markSeen\(\) \{\n\t+var request = requestRef\.current;\n(\t+\/\/[^\n]*\n)?\t+if \(tbUnread === 'red'\) \{ tbUnread = ''; tbUpdateDot\(\); \}\n\t+tbApi\('markSeen'/, 'the local dot is cleared before the request, not after it');
  assert.ok(!/tctx\.timer\.timeout\(markSeen|window\.setTimeout\(markSeen/.test(patched), 'nothing in the patched code waits to mark the board seen');
});
