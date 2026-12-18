/** Reconstruct fixed upstream fixtures in an owned temporary directory; never installs a Host. */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url));
const metadata = JSON.parse(await fs.readFile(path.join(here, 'presentation-upstream-source.json'), 'utf8'));
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'presentation-verify-'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function run(command, args, extra = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...extra });
  if (result.status !== 0) throw new Error(command + ' failed: ' + result.stdout + result.stderr);
  return result.stdout;
}
try {
  const fixture = path.join(root, 'fixture'); const flat = path.join(root, 'flat');
  for (const pkg of metadata.packages) {
    if (pkg.version !== '0.2.2-rc.3') throw Error('unsupported fixture version');
    const name = pkg.name.split('/')[1]; const dir = path.join(fixture, name);
    await fs.mkdir(dir, { recursive: true });
    let bytes;
    if (process.env.PRESENTATION_ARCHIVE_DIR) bytes = await fs.readFile(path.join(process.env.PRESENTATION_ARCHIVE_DIR, name + '.tgz'));
    else {
      const response = await fetch(pkg.tarball, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw Error('fixed archive HTTP ' + response.status);
      bytes = Buffer.from(await response.arrayBuffer());
    }
    if ('sha512-' + createHash('sha512').update(bytes).digest('base64') !== pkg.integrity) throw Error('archive integrity mismatch');
    const archive = path.join(dir, 'upstream.tgz'); await fs.writeFile(archive, bytes);
    run('tar', ['-xzf', archive, '-C', dir]);
    const source = path.join(dir, 'package');
    const manifest = JSON.parse(await fs.readFile(path.join(source, 'package.json'), 'utf8'));
    if (manifest.name !== pkg.name || manifest.version !== pkg.version) throw Error('manifest mismatch');
    if (sha(await fs.readFile(path.join(source, 'LICENSE'))) !== pkg.licenseSha256) throw Error('license mismatch');
    for (const file of pkg.files) if (sha(await fs.readFile(path.join(source, file.path))) !== file.beforeSha256) throw Error('source mismatch ' + file.path);
    await fs.cp(source, path.join(flat, name), { recursive: true });
  }
  run('patch', ['--batch', '--fuzz=0', '-p0', '-d', flat, '--input=' + path.join(here, 'presentation-upstream.patch')]);
  for (const pkg of metadata.packages) {
    const name = pkg.name.split('/')[1]; const source = path.join(flat, name);
    for (const file of pkg.files) if (sha(await fs.readFile(path.join(source, file.path))) !== file.afterSha256) throw Error('patched mismatch ' + file.path);
    run(process.execPath, ['--check', path.join(source, 'lib/index.js')]);
    await fs.rm(path.join(fixture, name, 'package'), { recursive: true });
    await fs.cp(source, path.join(fixture, name, 'package'), { recursive: true });
  }
  console.log(run(process.execPath, ['--test', path.join(here, 'presentation-upstream.test.mjs')], { env: { ...process.env, PRESENTATION_SOURCE_ROOT: fixture } }));
  console.log('PASS fixed archive integrity, license, before/after hashes, patch application and runtime syntax; temporary fixture removed on exit.');
} finally { await fs.rm(root, { recursive: true, force: true }); }
