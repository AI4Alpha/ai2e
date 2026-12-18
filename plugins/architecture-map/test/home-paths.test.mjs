import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSettings, readSettings, expandSettings, createInstallationSettings, handleSettingsRequest } from '../lib/installation-settings.js';

// A fake "home" directory per machine, each holding the same relative interpreter.
function machine(t, prefix) {
  const home = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, '.venv', 'bin'), { recursive: true });
  const python = join(home, '.venv', 'bin', 'python');
  writeFileSync(python, '#!/bin/sh\n', { mode: 0o755 }); chmodSync(python, 0o755);
  return { home, python };
}

test('one saved value resolves to each machine\'s own absolute path', t => {
  const a = machine(t, 'amp-alice-'), b = machine(t, 'amp-bob-');
  for (const m of [a, b]) {
    assert.deepEqual(validateSettings({ python: '~/.venv/bin/python' }, m.home), { python: '~/.venv/bin/python' });
    assert.deepEqual(validateSettings({ python: '.venv/bin/python' }, m.home), { python: '~/.venv/bin/python' }, 'plain relative means under home');
    assert.deepEqual(validateSettings({ python: m.python }, m.home), { python: '~/.venv/bin/python' }, 'absolute under home is saved as ~/');
    assert.deepEqual(expandSettings({ python: '~/.venv/bin/python' }, m.home), { python: m.python });
  }
  assert.notEqual(expandSettings({ python: '~/x' }, a.home).python, expandSettings({ python: '~/x' }, b.home).python);
  assert.equal(expandSettings({ python: '~/x' }, '/Users/alice').python, '/Users/alice/x');
  assert.equal(expandSettings({ python: '~/x' }, '/home/bob').python, '/home/bob/x');
});

test('outside home stays absolute; invalid values are rejected on the expanded path', t => {
  const m = machine(t, 'amp-out-');
  assert.deepEqual(validateSettings({ python: '/bin/sh' }, m.home), { python: '/bin/sh' });
  assert.deepEqual(validateSettings({ python: null }, m.home), { python: null });
  assert.deepEqual(validateSettings({ python: '' }, m.home), { python: null });
  for (const bad of ['~/../etc/passwd', '~/.venv/../x', '/tmp/../etc/passwd', '~/missing/python', '/a\u0000b', ' ~/.venv/bin/python', '~/.venv/bin']) {
    assert.throws(() => validateSettings({ python: bad }, m.home), { code: 'settings/invalid' }, bad);
  }
  writeFileSync(join(m.home, 'plain'), 'x', { mode: 0o600 });
  assert.throws(() => validateSettings({ python: '~/plain' }, m.home), { code: 'settings/invalid' }, 'not executable');
  assert.throws(() => validateSettings({ python: '~' }, m.home), { code: 'settings/invalid' }, 'a directory is not an interpreter');
  assert.match((() => { try { validateSettings({ python: '~/nope' }, m.home); } catch (e) { return e.message; } })(), /~\/Project\/repo/);
});

test('a legacy absolute value under home is read and saved as ~/..., one outside home is untouched', t => {
  const m = machine(t, 'amp-legacy-');
  const dir = join(m.home, 'data'); mkdirSync(dir);
  const file = join(dir, 'installation-settings.json');
  writeFileSync(file, JSON.stringify({ python: m.python }), { mode: 0o600 });
  assert.deepEqual(readSettings(file, m.home), { python: '~/.venv/bin/python' });
  writeFileSync(file, JSON.stringify({ python: '/gone/python' }));
  assert.deepEqual(readSettings(file, m.home), { python: '/gone/python' }, 'a broken old path does not stop startup');
  writeFileSync(file, JSON.stringify({ python: m.home + '/gone/python' }));
  assert.deepEqual(readSettings(file, m.home), { python: '~/gone/python' }, 'missing target still loads, page can repair it');
  for (const bad of [{ python: '/a/../b' }, { python: 5 }, { python: '~/../b' }, { other: '/bin/sh' }]) {
    writeFileSync(file, JSON.stringify(bad));
    assert.throws(() => readSettings(file, m.home), { code: 'settings/unavailable' });
  }
});

test('the real save path writes the portable form to the settings file; the page shows it', async t => {
  const m = machine(t, 'amp-save-');
  const file = join(m.home, 'private', 'installation-settings.json');
  // The active value is this machine's absolute path (what the plugin uses); the page and the file hold ~/...
  const settings = createInstallationSettings({ root: join(m.home, 'graphs'), python: m.python }, { file, home: m.home });
  assert.equal(settings.snapshot().current.python, '~/.venv/bin/python');
  assert.equal(settings.snapshot().applied, true);
  const request = body => new Request('http://host/api/architecture-map/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const other = join(m.home, 'bin'); mkdirSync(other); writeFileSync(join(other, 'py'), '#!/bin/sh\n', { mode: 0o755 }); chmodSync(join(other, 'py'), 0o755);
  const res = await handleSettingsRequest(settings, request({ op: 'save', values: { python: other + '/py' } }));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.saved.python, '~/bin/py'); assert.equal(body.reloadRequired, true);
  const text = readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(text), { python: '~/bin/py' });
  assert.ok(!text.includes(m.home), 'no absolute home path in the settings file');
  assert.ok(!JSON.stringify(body).includes(other), 'no absolute home path in the response');
  // After a restart the effective value is expanded for use and the page is in sync again.
  const effective = { root: join(m.home, 'graphs'), ...expandSettings(readSettings(file, m.home), m.home) };
  assert.equal(effective.python, join(other, 'py'));
  assert.equal(createInstallationSettings({ root: effective.root, python: effective.python }, { file, home: m.home }).snapshot().reloadRequired, false);
  // A rejected save leaves the file alone.
  const bad = await handleSettingsRequest(settings, request({ op: 'save', values: { python: '~/../x' } }));
  assert.equal(bad.status, 400);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { python: '~/bin/py' });
});

test('a legacy absolute file is rewritten portable on the next save and equals the active value', async t => {
  const m = machine(t, 'amp-rewrite-');
  const file = join(m.home, 'dsh', 'installation-settings.json'); mkdirSync(join(m.home, 'dsh'));
  writeFileSync(file, JSON.stringify({ python: m.python }));
  const settings = createInstallationSettings({ root: m.home, python: m.python }, { file, home: m.home });
  assert.equal(settings.snapshot().reloadRequired, false, 'legacy absolute equals its ~/ form');
  settings.save({ python: null });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { python: null });
  assert.ok(existsSync(file));
});
