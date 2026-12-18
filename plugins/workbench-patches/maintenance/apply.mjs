#!/usr/bin/env node
// Explicit local maintenance only. Importing this module never writes installed plugins.
import fs from 'node:fs';
import { planHostTarget, authorizeCliTarget } from './host-targets.mjs';
import { HOST_PACKAGE } from './isolated-host.mjs';
import { processHostCollection, HOST_COLLECTION_PACKAGES } from './host-collection.mjs';
// No executable host patch is registered until its contract and output hashes are verified.
export const HOST_PATCHES = [];
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
export const hashes = JSON.parse(fs.readFileSync(join(here, 'hashes.json'), 'utf8'));
// One entry per package AND version; hashes.json is keyed "<pkg>@<version>" so versions never share hashes.
const withHashes = e => {
  const key = e.pkg + '@' + e.version + (e.variant ? '#' + e.variant : '');
  if (!hashes[key]) throw Error('missing hashes for ' + key);
  return { ...e, hashes: hashes[key], files: Object.keys(hashes[key]) };
};
export const PATCHES = [
  { pkg: '@etony668/dsh-task-board', title: '任务看板', version: '1.1.5', file: 'dsh-task-board-1.1.5.patch', variants: [
    withHashes({ pkg: '@etony668/dsh-task-board', title: '任务看板', version: '1.1.5', variant: 'fixed-upstream', file: 'dsh-task-board-1.1.5-upstream.patch' }),
  ] },
  { pkg: 'dsh-context', title: '上下文', version: '0.85.1', file: 'dsh-context-0.85.1.replace.json' },
  { pkg: 'dsh-ide-git', title: 'Git', version: '0.27.4', file: 'dsh-ide-git-0.27.4.patch' },
  { pkg: 'dsh-ide-git', title: 'Git', version: '0.34.3', file: 'dsh-ide-git-0.34.3.patch' },
  { pkg: 'dsh-git-worktree', title: 'Worktree', version: '0.12.5', file: 'dsh-git-worktree-0.12.5.patch' },
  { pkg: 'dsh-ssh-ops', title: 'SSH', version: '0.4.10', file: 'dsh-ssh-ops-0.4.10.patch' },
].map(withHashes);
const variantsOf = e => [e, ...(e.variants ?? [])];
function validateEntries(entries) {
  const seen = new Set();
  for (const entry of entries) for (const variant of variantsOf(entry)) {
    const key = variant.pkg + '@' + variant.version + '#' + (variant.variant ?? 'default');
    if (seen.has(key)) throw Error('duplicate pkg@version#variant');
    if (variant.pkg !== entry.pkg || variant.version !== entry.version || !equal(variant.files, entry.files)) throw Error('variant scope');
    seen.add(key);
  }
}

// Never included in bulk maintenance or the Host's default status scan.
// One entry per (version, profile): 1.9.0 is the desktop package, 1.12.0 the web package. A profile only ever sees its own entry.
const TOOLBOX_PKG = 'dsh-toolbox-ui';
const TOOLBOX = [
  withHashes({ pkg: TOOLBOX_PKG, title: '工具箱', version: '1.9.0', file: 'dsh-toolbox-ui-1.9.0.replace.json', optional: true, profile: 'desktop' }),
  withHashes({ pkg: TOOLBOX_PKG, title: '工具箱', version: '1.12.0', file: 'dsh-toolbox-ui-1.12.0.replace.json', optional: true, profile: 'web' }),
];
function isLocalPath(path, regularFile = false) {
  try {
    const stat = fs.lstatSync(path);
    const expected = regularFile ? stat.isFile() && stat.nlink === 1 : stat.isDirectory();
    return expected && fs.realpathSync(path) === path;
  } catch (error) {
    if (error.code === 'ENOENT') return true; // Normal not-installed / missing-source handling follows.
    throw error;
  }
}
function isLocalPackage(root, dir, manifest, files) {
  const paths = files.map(file => join(dir, file));
  const folders = [dirname(root), root, dirname(dir), dir, join(dir, '.workbench-patches-backups'), ...paths.map(dirname)];
  return folders.every(path => isLocalPath(path)) && [manifest, ...paths].every(path => isLocalPath(path, true));
}
export const sha256 = data => createHash('sha256').update(data).digest('hex');
const run = (bin, args, cwd) => spawnSync(bin, args, { cwd, encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const digestState = (dir, e) => e.files.map(file => {
  try { const hash = sha256(fs.readFileSync(join(dir, file))); return hash === e.hashes[file].sha256 ? 'original' : hash === e.hashes[file].patchedSha256 ? 'patched' : [e.hashes[file].previousPatchedSha256].flat().includes(hash) ? 'previous' : 'conflict'; }
  catch { return 'missing'; }
});
const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
validateEntries(PATCHES);
function pristineBackup(dir, entry) {
  const storage = join(dir, '.workbench-patches-backups');
  if (!isLocalPath(storage) || !fs.existsSync(storage)) return;
  for (const record of fs.readdirSync(storage, { withFileTypes: true })) {
    if (!record.isDirectory()) continue;
    const candidate = join(storage, record.name);
    if (!isLocalPath(candidate) || !entry.files.every(file => isLocalPath(join(candidate, dirname(file))) && isLocalPath(join(candidate, file), true))) continue;
    if (digestState(candidate, entry).every(state => state === 'original')) return candidate;
  }
}
function transform(temp, e, reverse, definitionDir) {
  const patch = join(definitionDir, e.file);
  if (e.file.endsWith('.replace.json')) {
    const spec = JSON.parse(fs.readFileSync(patch, 'utf8'));
    if (!e.files.includes(spec.file)) throw Error('definition');
    let text = fs.readFileSync(join(temp, spec.file), 'utf8');
    for (const r of spec.replacements) {
      const [from, to] = reverse ? [r.to, r.from] : [r.from, r.to];
      const index = text.indexOf(from);
      if (index < 0 || text.indexOf(from, index + 1) !== -1) throw Error('definition');
      text = text.slice(0, index) + to + text.slice(index + from.length);
    }
    fs.writeFileSync(join(temp, spec.file), text);
  } else if (run('patch', ['-p1', '-f', '-s', '--fuzz=0', '-d', temp, '-i', patch, ...(reverse ? ['-R'] : [])]).status !== 0) throw Error('patch');
}
const groupByPackage = entries => {
  const groups = new Map();
  for (const e of entries) groups.set(e.pkg, [...(groups.get(e.pkg) ?? []), e]);
  return [...groups.values()];
};
/** One result row per package per root: the entry whose version equals the installed one is selected; no such entry is a version-mismatch.
 * Atomic per package: preflight all files, stage & syntax-check all output, backup all, commit or restore all.
 * Ports are for isolated regression fixtures, never exposed through a Host route/tool.
 */
export function processPatches({ roots, mode = 'apply', entries = PATCHES, definitionDir = here, writeTarget = fs.writeFileSync, syntaxCheck = file => run(process.execPath, ['--check', file]).status === 0 }) {
  if (!['check', 'apply', 'revert'].includes(mode)) throw Error('invalid mode');
  const results = [];
  validateEntries(entries);
  const groups = groupByPackage(entries);
  for (const root of roots) for (const group of groups) {
    let e = group[0];
    const dir = join(root, 'node_modules', e.pkg);
    const base = { pkg: e.pkg, title: e.title, version: group.map(x => x.version).join(', '), root, label: e.pkg + ' @ ' + root };
    let temp, backup, lock;
    try {
      if (HOST_COLLECTION_PACKAGES.includes(e.pkg)) { results.push({ ...base, state: 'scope-mismatch' }); continue; }
      const manifest = join(dir, 'package.json');
      if (e.optional && !isLocalPackage(root, dir, manifest, [...new Set(group.flatMap(x => x.files))])) {
        results.push({ ...base, state: 'scope-mismatch' }); continue;
      }
      if (!fs.existsSync(manifest)) { results.push({ ...base, state: 'not-installed' }); continue; }
      const { name, version: installed } = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      base.installed = installed;
      if (e.optional && name !== e.pkg) { results.push({ ...base, state: 'package-mismatch' }); continue; }
      e = group.find(x => x.version === installed);
      if (!e) { results.push({ ...base, state: 'version-mismatch' }); continue; }
      base.version = e.version;
      if (e.variants?.length) {
        // A source is a whole-package hash vector, never an individual-file fallback.
        const candidates = variantsOf(e).map(entry => ({ entry, states: digestState(dir, entry) }));
        const exact = candidates.filter(({ states }) => states.every(s => s === 'original') || states.every(s => s === 'patched') || (states.includes('previous') && states.every(s => s === 'previous' || s === 'patched')));
        const partial = candidates.filter(({ states }) => states.every(s => s === 'original' || s === 'patched'));
        const matches = exact.length ? exact : partial;
        if (matches.length !== 1) { results.push({ ...base, state: 'conflict', reason: 'source-variant' }); continue; }
        e = matches[0].entry;
        base.variant = e.variant ?? 'default';
      }
      const states = digestState(dir, e);
      const applied = states.every(s => s === 'patched'), pending = states.every(s => s === 'original');
      const upgrade = states.includes('previous') && states.every(s => s === 'previous' || s === 'patched');
      if (!applied && !pending && !upgrade) { results.push({ ...base, state: states.every(s => ['original', 'patched'].includes(s)) ? 'partial' : 'conflict', files: e.files.map((file, i) => ({ file, state: states[i] })) }); continue; }
      const originalDir = upgrade ? pristineBackup(dir, e) : undefined;
      if (upgrade && (!originalDir || !isLocalPackage(root, dir, manifest, e.files))) { results.push({ ...base, state: 'conflict', reason: 'upgrade-baseline' }); continue; }
      if (mode === 'check') { results.push({ ...base, state: applied ? 'applied' : 'pending' }); continue; }
      const reverse = mode === 'revert';
      if (reverse ? pending : applied) { results.push({ ...base, state: reverse ? 'not-applied' : 'applied' }); continue; }
      const lockPath = join(dir, '.workbench-patches-lock');
      try { fs.mkdirSync(lockPath, { mode: 0o700 }); lock = lockPath; } catch (error) {
        if (error.code === 'EEXIST') throw Error('locked');
        if (error.code === 'EACCES' || error.code === 'EPERM') throw Error('permission');
        throw error;
      }
      temp = fs.mkdtempSync(join(tmpdir(), 'workbench-patch-'));
      fs.writeFileSync(join(temp, 'package.json'), JSON.stringify({ type: 'module' }));
      for (const file of e.files) { fs.mkdirSync(dirname(join(temp, file)), { recursive: true }); fs.copyFileSync(join(originalDir ?? dir, file), join(temp, file)); }
      if (upgrade && !digestState(temp, e).every(s => s === 'original')) throw Error('output-hash');
      if (!upgrade || !reverse) transform(temp, e, reverse, definitionDir);
      const expected = reverse ? 'original' : 'patched';
      if (!digestState(temp, e).every(s => s === expected)) throw Error('output-hash');
      if (!e.files.every(file => syntaxCheck(join(temp, file)))) throw Error('syntax');
      if (!equal(digestState(dir, e), states)) throw Error('changed-before-backup');
      backup = join(dir, '.workbench-patches-backups', new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID());
      fs.mkdirSync(backup, { recursive: true, mode: 0o700 });
      for (const file of e.files) { fs.mkdirSync(dirname(join(backup, file)), { recursive: true, mode: 0o700 }); fs.copyFileSync(join(dir, file), join(backup, file)); fs.chmodSync(join(backup, file), 0o600); }
      fs.writeFileSync(join(backup, 'manifest.json'), JSON.stringify({ pkg: e.pkg, version: e.version, mode, files: e.files.map(file => ({ file, sha256: sha256(fs.readFileSync(join(backup, file))) })) }), { mode: 0o600 });
      if (!equal(digestState(dir, e), states)) throw Error('changed-before-write');
      try {
        for (const file of e.files) writeTarget(join(dir, file), fs.readFileSync(join(temp, file)));
        if (!digestState(dir, e).every(s => s === expected) || !e.files.every(file => syntaxCheck(join(dir, file)))) throw Error('verify');
      } catch {
        let restored = true;
        for (const file of e.files) try { fs.copyFileSync(join(backup, file), join(dir, file)); } catch { restored = false; }
        results.push({ ...base, state: 'failed', reason: restored && equal(digestState(dir, e), states) ? 'rolled-back' : 'rollback-failed', backup });
        continue;
      }
      results.push({ ...base, state: 'done', backup });
    } catch (error) {
      results.push({ ...base, state: 'failed', reason: ['locked', 'permission', 'patch', 'definition', 'output-hash', 'syntax', 'changed-before-backup', 'changed-before-write'].includes(error.message) ? error.message : 'io', ...(backup ? { backup } : {}) });
    } finally { if (temp) fs.rmSync(temp, { recursive: true, force: true }); if (lock) fs.rmdirSync(lock); }
  }
  return results;
}
export function main(args) {
  if(args.includes('--host-target')) {
    if(args.length !== 3 || args[0] !== '--host-target' || args[2] !== '--plan') throw Error('实际宿主入口当前只接受 --host-target cli-web/desktop-asar --plan');
    const plan=planHostTarget(args[1]);
    if(plan.target==='cli-web'){const targetGrant=authorizeCliTarget({target:'cli-web',optIn:true});plan.collection=processHostCollection({root:plan.root,mode:'check',targetGrant});}
    console.log(JSON.stringify(plan)); return plan.collection?.state==='failed'?1:0;
  }
  const profiles = [], roots = []; let mode = 'apply', selected, isolated, explicitHome = false, home = process.env.DSH_HOME || join(homedir(), '.dsh');
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--check' || arg === '--revert') { if (mode !== 'apply') throw Error('只选check或revert'); mode = arg === '--check' ? 'check' : 'revert'; }
    else if (['--profile', '--root', '--dsh-home', '--patch', '--isolated-host'].includes(arg)) {
      const value = args[++i]; if (!value || value.startsWith('--')) throw Error('参数缺值');
      if (arg === '--profile') { if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) throw Error('profile无效'); profiles.push(value); }
      else if (arg === '--root') roots.push(resolve(value));
      else if (arg === '--isolated-host') { if (isolated) throw Error('重复隔离目标'); isolated = resolve(value); }
      else if (arg === '--patch') { if (selected || ![TOOLBOX_PKG, HOST_PACKAGE].includes(value)) throw Error('未知或重复的可选补丁'); selected = value === HOST_PACKAGE ? HOST_PATCHES : TOOLBOX; }
      else { explicitHome = true; home = resolve(value); }
    } else throw Error('未知参数');
  }
  if (selected === HOST_PATCHES || isolated) {
    if (selected !== HOST_PATCHES || !isolated || roots.length || profiles.length || explicitHome) throw Error('宿主补丁只接受 --isolated-host，禁止 --root/profile/dsh-home');
    throw Error('三包宿主维护尚未finalize；仅测试API可用');
  } else if (selected) {
    if (roots.length || profiles.length !== 1 || !TOOLBOX.some(e => e.profile === profiles[0])) throw Error('工具箱补丁只接受显式 --profile desktop 或 --profile web（不支持 --root）');
    selected = TOOLBOX.filter(e => e.profile === profiles[0]);
    // Normalize the DSH home (e.g. macOS /var), but not its profiles or package paths.
    home = fs.realpathSync(home);
  }
  if (!profiles.length && !roots.length) profiles.push('desktop');
  roots.push(...profiles.map(p => join(home, 'profiles', p)));
  const rows = processPatches({ roots: [...new Set(roots)], mode, ...(selected ? { entries: selected } : {}) });
  for (const row of rows) console.log(JSON.stringify(row));
  return rows.some(r => ['pending', 'conflict', 'partial', 'failed', 'version-mismatch', 'scope-mismatch', 'package-mismatch'].includes(r.state)) ? 1 : 0;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 2; }
}
