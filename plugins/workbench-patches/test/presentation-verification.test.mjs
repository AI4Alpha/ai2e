import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const helper = new URL('../maintenance/presentation-verify.mjs', import.meta.url);
test('presentation verification command is shipped and fixed-version metadata is complete', () => {
  assert.ok(fs.existsSync(helper));
  const metadata = JSON.parse(fs.readFileSync(new URL('../maintenance/presentation-upstream-source.json', import.meta.url), 'utf8'));
  assert.equal(metadata.packages.length, 2);
  for (const pkg of metadata.packages) { assert.equal(pkg.version, '0.2.2-rc.3'); assert.match(pkg.integrity, /^sha512-/); assert.ok(pkg.files.length > 0); }
});
test('fixed archive presentation reconstruction and contracts', { skip: process.env.PRESENTATION_VERIFY !== '1' ? 'Explicit opt-in: PRESENTATION_VERIFY=1; downloads fixed archives unless PRESENTATION_ARCHIVE_DIR is set.' : false }, () => {
  const result = spawnSync(process.execPath, [helper.pathname], { env: process.env, encoding: 'utf8', timeout: 90000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
