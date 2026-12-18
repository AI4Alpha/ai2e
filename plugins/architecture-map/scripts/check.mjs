// Static package checks: manifest fields, export targets, files list, locale JSON, icon, patch, vendored licenses,
// JS syntax, and that client.js matches a fresh build.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const check = (cond, msg) => {
  if (!cond) problems.push(msg);
};
const exists = (rel) => {
  try {
    return statSync(join(root, rel)).isFile();
  } catch {
    return false;
  }
};

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
check(pkg.name === '@dsh-local/architecture-map', 'package name');
check(pkg.type === 'module', 'type must be module');
check(pkg.private === true, 'private must be true');
check(pkg.dsh && pkg.dsh.component && pkg.dsh.component.patch === './cordis.patch.yml' && !pkg.dsh.bundle, 'dsh.component.patch (Workbench component, not a standalone bundle)');
check(pkg.dsh && pkg.dsh.client && pkg.dsh.client.platform === 'web', 'dsh.client.platform');
check(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0, 'runtime dependencies must be vendored, not installed');
for (const [key, target] of Object.entries(pkg.exports)) {
  if (key.includes('*')) {
    const dir = dirname(target);
    const files = readdirSync(join(root, dir)).filter((f) => f.endsWith('.json'));
    check(files.length > 0, 'export ' + key + ' matches no files');
    for (const f of files) {
      try {
        const meta = JSON.parse(readFileSync(join(root, dir, f), 'utf8')).meta;
        check(meta && meta.title && meta.description, 'locale ' + f + ' lacks meta.title/description');
      } catch (e) {
        problems.push('locale ' + f + ': ' + e.message);
      }
    }
  } else check(exists(target), 'export ' + key + ' -> missing ' + target);
}
const covered = (rel) => pkg.files.some((pattern) => {
  if (pattern === rel) return true;
  if (pattern.endsWith('/**')) return rel.startsWith(pattern.slice(0, -2));
  if (pattern.includes('*')) return new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$').test(rel);
  return false;
});
const libFiles = readdirSync(join(root, 'lib')).map((f) => 'lib/' + f);
for (const rel of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'vendor/babel-parser.cjs', ...libFiles]) check(covered(rel), 'files does not cover ' + rel);
for (const lib of ['babel-parser', 'archify', 'lucide']) {
  const rel = 'third_party/' + lib + '/LICENSE';
  check(exists(rel), 'missing ' + rel);
  check(covered(rel), 'files does not cover ' + rel);
}
for (const rel of ['third_party/archify/THIRD_PARTY_NOTICES.md', 'third_party/archify/JetBrainsMono-OFL.txt', 'runtime/NOTICE.md', 'runtime/sources.json']) check(exists(rel), 'missing ' + rel);
{
  const { createHash } = await import('node:crypto');
  const { createRequire } = await import('node:module');
  const pin = createRequire(import.meta.url)('../runtime/pin.cjs');
  check(createHash('sha256').update(readFileSync(join(root, 'runtime', pin.archive))).digest('hex') === pin.sha256, 'runtime archive does not match runtime/pin.cjs');
  for (const rel of ['runtime/' + pin.archive, 'runtime/pin.cjs', 'runtime/NOTICE.md', 'runtime/sources.json']) check(covered(rel), 'files does not cover ' + rel);
  for (const [name, file] of [['LICENSE', 'third_party/archify/LICENSE'], ['THIRD_PARTY_NOTICES.md', 'third_party/archify/THIRD_PARTY_NOTICES.md'], ['assets/JetBrainsMono-OFL.txt', 'third_party/archify/JetBrainsMono-OFL.txt']]) {
    check(createHash('sha256').update(readFileSync(join(root, file))).digest('hex') === pin.files['archify/' + name], file + ' differs from the pinned Archify file');
  }
}
const icon = readFileSync(join(root, 'icon.svg'), 'utf8');
check(icon.startsWith('<svg') && icon.trim().endsWith('</svg>') && icon.length < 256 * 1024, 'icon.svg must be a small SVG');
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8');
check(patch.includes("name: '" + pkg.name + "'"), 'patch row name must equal the package name');
const jsFiles = ['index.js', 'client.js', 'build.mjs', 'src/client.src.js', 'src/view-model.js', ...readdirSync(join(root, 'scripts')).filter((f) => /\.[cm]?js$/.test(f)).map((f) => 'scripts/' + f), ...libFiles.filter((f) => f.endsWith('.js')), ...readdirSync(join(root, 'test')).map((f) => 'test/' + f)];
for (const rel of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', join(root, rel)], { stdio: 'pipe' });
  } catch (e) {
    problems.push('syntax ' + rel + ': ' + String(e.stderr || e.message).split('\n').slice(0, 3).join(' '));
  }
}
const client = readFileSync(join(root, 'client.js'), 'utf8');
check(!/https?:\/\/(?!www\.w3\.org)[^\s'"]*\.(?:js|css|woff2?)\b/.test(client.replace(/\/\*[\s\S]*?\*\//g, '')), 'client.js must not load remote scripts, styles or fonts');
const { buildClient } = await import('../build.mjs');
check(client === buildClient(), 'client.js is stale: run node build.mjs');

if (problems.length) {
  console.error(problems.map((p) => '✖ ' + p).join('\n'));
  process.exit(1);
}
console.log('package checks passed');