// Module resolution over the captured file set only (nothing outside the project is consulted).
// evidence 'fact': the import statement names a project file unambiguously by relative path.
// evidence 'inferred': the target was guessed by matching a module name to project paths (depends on runtime paths).
import { posix } from 'node:path';

const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];

export function dirOf(path) {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

function join(dir, rel) {
  const joined = posix.normalize(dir ? dir + '/' + rel : rel);
  if (joined.startsWith('../') || joined === '..' || joined.startsWith('/')) return null;
  return joined === '.' ? '' : joined.replace(/\/$/, '');
}

/**
 * Resolve a JS/TS import specifier from a file.
 * @param {Set<string>} files - every captured file path
 * @returns {{ target: string, evidence: 'fact' } | { external: string } | { unresolved: true }}
 */
export function resolveJs(files, from, spec) {
  if (!spec.startsWith('.')) {
    if (spec.startsWith('/')) return { unresolved: true };
    const parts = spec.replace(/^node:/, '').split('/');
    return { external: spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0] };
  }
  const base = join(dirOf(from), spec.replace(/[?#].*$/, ''));
  if (base === null) return { unresolved: true };
  const candidates = [base];
  const ext = posix.extname(base);
  if (/^\.[cm]?js$|^\.jsx$/.test(ext)) {
    const stem = base.slice(0, -ext.length);
    for (const e of ext === '.mjs' ? ['.mts'] : ext === '.cjs' ? ['.cts'] : ['.ts', '.tsx']) candidates.push(stem + e);
  }
  for (const e of JS_EXTS) candidates.push(base + e);
  for (const e of JS_EXTS) candidates.push((base ? base + '/' : '') + 'index' + e);
  for (const c of candidates) if (files.has(c)) return { target: c, evidence: 'fact' };
  return { unresolved: true };
}

function pyModuleFile(files, dir, dotted) {
  const rel = dotted ? dotted.split('.').join('/') : '';
  const base = dir ? (rel ? dir + '/' + rel : dir) : rel;
  if (!base) return files.has('__init__.py') ? '__init__.py' : null;
  for (const c of [base + '.py', base + '.pyi', base + '/__init__.py', base + '/__init__.pyi']) if (files.has(c)) return c;
  return null;
}

/** Candidate import roots for absolute Python imports: the project root, src/, then the importing file's ancestors. */
function pyRoots(from) {
  const roots = ['', 'src'];
  let d = dirOf(from);
  while (d) {
    if (!roots.includes(d)) roots.push(d);
    d = dirOf(d);
  }
  return roots;
}

/**
 * Resolve one Python import statement into per-name targets.
 * @returns {{ module: { target?: string, evidence?: string, external?: string }, names: { local: string, imported: string, target?: string, evidence?: string }[] }}
 */
export function resolvePy(files, from, imp) {
  const out = { module: {}, names: [] };
  if (imp.level > 0) {
    let dir = dirOf(from);
    for (let i = 1; i < imp.level; i++) {
      if (!dir) return out;
      dir = dirOf(dir);
    }
    const target = pyModuleFile(files, dir, imp.module);
    if (target) out.module = { target, evidence: 'fact' };
    for (const n of imp.names || []) {
      const sub = imp.module ? pyModuleFile(files, dir, imp.module + '.' + n.name) : pyModuleFile(files, dir, n.name);
      const local = n.asname || n.name;
      if (sub) out.names.push({ local, imported: '*module*', target: sub, evidence: 'fact' });
      else if (target) out.names.push({ local, imported: n.name, target, evidence: 'fact' });
    }
    if (!target && out.names.length) out.module = { target: out.names[0].target, evidence: 'fact' };
    return out;
  }
  const mod = imp.module;
  let target = null;
  let root = null;
  for (const r of pyRoots(from)) {
    const t = pyModuleFile(files, r, mod);
    if (t && t !== from) {
      target = t;
      root = r;
      break;
    }
  }
  if (!target) {
    out.module = { external: mod.split('.')[0] };
    return out;
  }
  out.module = { target, evidence: 'inferred' };
  for (const n of imp.names || []) {
    if (imp.kind === 'import') {
      out.names.push({ local: n.asname || n.name.split('.')[0], imported: '*module*', target, evidence: 'inferred' });
      continue;
    }
    const sub = pyModuleFile(files, root, mod + '.' + n.name);
    out.names.push({ local: n.asname || n.name, imported: sub ? '*module*' : n.name, target: sub || target, evidence: 'inferred' });
  }
  return out;
}
