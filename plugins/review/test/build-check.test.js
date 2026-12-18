import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'review-build-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'client/src'), { recursive: true });
  copyFileSync(new URL('../client/build.mjs', import.meta.url), join(root, 'client/build.mjs'));
  writeFileSync(join(root, 'client/src/entry.js'), 'module.exports = { value: 42 };\n');
  return {
    root,
    output: join(root, 'client.js'),
    run: (...args) => spawnSync(process.execPath, [join(root, 'client/build.mjs'), ...args], { encoding: 'utf8', timeout: 10000 }),
  };
}

test('--check rejects stale output without repairing it', (t) => {
  const f = fixture(t);
  const stale = '// stale output\n';
  writeFileSync(f.output, stale);
  const result = f.run('--check');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /stale|不一致/i);
  assert.equal(readFileSync(f.output, 'utf8'), stale);
});

test('--check reports missing output without creating it', (t) => {
  const f = fixture(t);
  const result = f.run('--check');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /client\.js missing/);
  assert.equal(existsSync(f.output), false);
});

test('default build writes output; matching --check preserves bytes and mtime', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const built = readFileSync(f.output);
  assert.match(built.toString(), /module\.exports = \{ value: 42 \}/);
  utimesSync(f.output, new Date(1000000), new Date(1000000));
  const before = statSync(f.output).mtimeMs;
  const result = f.run('--check');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /checked/);
  assert.deepEqual(readFileSync(f.output), built);
  assert.equal(statSync(f.output).mtimeMs, before);
  writeFileSync(f.output, '// stale\n');
  assert.equal(f.run().status, 0);
  assert.deepEqual(readFileSync(f.output), built);
});

test('--check compares bytes strictly, including trailing whitespace', (t) => {
  const f = fixture(t);
  assert.equal(f.run().status, 0);
  const changed = Buffer.concat([readFileSync(f.output), Buffer.from(' ')]);
  writeFileSync(f.output, changed);
  const result = f.run('--check');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /stale/);
  assert.deepEqual(readFileSync(f.output), changed);
});

test('--check rejects invalid source syntax without writing output', (t) => {
  const f = fixture(t);
  writeFileSync(join(f.root, 'client/src/entry.js'), 'module.exports = ;');
  const result = f.run('--check');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SyntaxError/);
  assert.equal(existsSync(f.output), false);
});

test('--check validates generated syntax after shared-module inlining', (t) => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'ui-kit/src'), { recursive: true });
  writeFileSync(join(f.root, 'ui-kit/src/fixture.js'), 'export const invalid = ;');
  writeFileSync(join(f.root, 'client/src/entry.js'), "module.exports = require('../../ui-kit/src/fixture.js');");
  const result = f.run('--check');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /SyntaxError/);
  assert.equal(existsSync(f.output), false);
});
