// Static package checks: manifest, exports, files list, locale JSON, icon, patch, JS syntax, and that every skill
// directory has a skills-lock.json entry whose vendoredHash matches its current content and whose license file exists.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { skillHash } from '../lib/skill-hash.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const check = (cond, msg) => {
  if (!cond) problems.push(msg);
};
const isFile = (rel) => {
  try {
    return statSync(join(root, rel)).isFile();
  } catch {
    return false;
  }
};

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
check(pkg.name === '@dsh-local/workbench-skills', 'package name');
check(pkg.type === 'module', 'type must be module');
check(pkg.private === true, 'private must be true');
check(pkg.dsh?.component?.patch === './cordis.patch.yml' && !pkg.dsh?.bundle, 'dsh.component.patch (Workbench component, not a standalone bundle)');
check(!pkg.dependencies && !pkg.peerDependencies, 'the plugin must not declare dependencies');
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
  } else {
    check(isFile(target), 'export ' + key + ' -> missing ' + target);
  }
}
const covered = (rel) => pkg.files.some((pattern) => {
  if (pattern === rel) return true;
  if (pattern.endsWith('/**')) return rel.startsWith(pattern.slice(0, -2));
  if (pattern.includes('*')) {
    const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$');
    return re.test(rel);
  }
  return false;
});
const libFiles = readdirSync(join(root, 'lib')).map((f) => 'lib/' + f);
for (const rel of ['index.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'skills-lock.json', ...libFiles]) {
  check(covered(rel), 'files does not cover ' + rel);
}
for (const dir of readdirSync(join(root, 'third_party'))) check(covered('third_party/' + dir + '/LICENSE'), 'files does not cover third_party/' + dir);
const icon = readFileSync(join(root, 'icon.svg'), 'utf8');
check(icon.startsWith('<svg') && icon.trim().endsWith('</svg>') && icon.length < 256 * 1024, 'icon.svg must be a small SVG');
const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8');
check(patch.includes("name: '" + pkg.name + "'"), 'patch row name must equal the package name');

for (const rel of ['index.js', 'scripts/check.mjs', ...libFiles, ...readdirSync(join(root, 'test')).map((f) => 'test/' + f)]) {
  try {
    execFileSync(process.execPath, ['--check', join(root, rel)], { stdio: 'pipe' });
  } catch (e) {
    problems.push('syntax ' + rel + ': ' + String(e.stderr || e.message).split('\n').slice(0, 3).join(' '));
  }
}

const lock = JSON.parse(readFileSync(join(root, 'skills-lock.json'), 'utf8'));
const skillDirs = readdirSync(join(root, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
check(JSON.stringify(Object.keys(lock.skills).sort()) === JSON.stringify(skillDirs), 'skills-lock.json entries must match skills/ directories');
for (const name of skillDirs) {
  const entry = lock.skills[name];
  if (!entry) continue;
  check(entry.vendoredHash === skillHash(join(root, 'skills', name)), `skills/${name} changed: update vendoredHash in skills-lock.json (and note the local change)`);
  check(typeof entry.source === 'string' && typeof entry.license === 'string', `skills-lock.json ${name}: source and license are required`);
  if (entry.licenseFile) check(existsSync(join(root, entry.licenseFile)), `skills-lock.json ${name}: missing ${entry.licenseFile}`);
  check(isFile(join('skills', name, 'SKILL.md')), `skills/${name}/SKILL.md missing`);
}

if (problems.length) {
  console.error(problems.map((p) => '✖ ' + p).join('\n'));
  process.exit(1);
}
console.log(`package checks passed (${skillDirs.length} skills)`);
