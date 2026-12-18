// The three diagrams, projected from one capture + analysis. Every node that stands for code carries the file and
// line it was read from; every edge carries evidence: 'fact' (read from code / the file system) or 'inferred'.
import { LIMITS, MANIFESTS } from './rules.js';
import { dirOf } from './resolve.js';

const base = (p) => p.slice(p.lastIndexOf('/') + 1);

/** Directory tree: directories and files, file leaves folded into per-directory summaries past the node budget. */
export function treeDiagram(capture, analysis, title, limits = LIMITS) {
  const nodes = [{ id: 'd:', label: title, kind: 'root' }];
  const edges = [];
  const truncated = [];
  const dirs = capture.entries.filter((e) => e.dir);
  const files = capture.entries.filter((e) => !e.dir);
  const keptDirs = dirs.slice(0, Math.max(0, limits.treeNodes - 1));
  if (keptDirs.length < dirs.length) truncated.push('treeNodes');
  const dirSet = new Set(keptDirs.map((d) => d.path));
  for (const d of keptDirs) {
    const parent = dirOf(d.path);
    if (parent && !dirSet.has(parent)) continue;
    nodes.push({ id: 'd:' + d.path, label: base(d.path), kind: 'dir', path: d.path });
    edges.push({ id: 'e:d:' + d.path, source: 'd:' + parent, target: 'd:' + d.path, kind: 'contains', evidence: 'fact' });
  }
  let budget = limits.treeNodes - nodes.length;
  const folded = new Map();
  for (const f of files) {
    const parent = dirOf(f.path);
    if (parent && !dirSet.has(parent)) continue;
    if (budget <= 0) {
      folded.set(parent, (folded.get(parent) || 0) + 1);
      continue;
    }
    budget -= 1;
    const info = analysis.files.get(f.path);
    const node = { id: 'f:' + f.path, label: base(f.path), kind: 'file', path: f.path, line: 1 };
    if (info && info.status === 'invalid') node.status = 'invalid';
    if (info && info.error) node.error = info.error;
    nodes.push(node);
    edges.push({ id: 'e:f:' + f.path, source: 'd:' + parent, target: 'f:' + f.path, kind: 'contains', evidence: 'fact' });
  }
  if (folded.size) truncated.push('treeNodes');
  for (const [parent, count] of folded) {
    nodes.push({ id: 'x:' + parent, label: '+' + count, kind: 'more', count, path: parent });
    edges.push({ id: 'e:x:' + parent, source: 'd:' + parent, target: 'x:' + parent, kind: 'contains', evidence: 'fact' });
  }
  return { id: 'tree', nodes, edges, truncated };
}

/** The package a directory belongs to: nearest ancestor (or itself) with a manifest, else its top-level directory. */
function packageResolver(capture) {
  const manifests = new Set(capture.entries.filter((e) => !e.dir && MANIFESTS.has(base(e.path))).map((e) => dirOf(e.path)));
  const cache = new Map();
  return (dir) => {
    if (cache.has(dir)) return cache.get(dir);
    let d = dir;
    let found = null;
    for (;;) {
      if (manifests.has(d) && d !== '') {
        found = d;
        break;
      }
      if (!d) break;
      d = dirOf(d);
    }
    if (found === null) found = dir.includes('/') ? dir.slice(0, dir.indexOf('/')) : dir;
    cache.set(dir, found);
    return found;
  };
}

const ENTRY = /^(?:index|main|mod|__init__|app|server|client|cli)\.[a-z]+$/i;

/** Architecture: source directories as modules grouped by package, edges aggregated from resolved imports. */
export function architectureDiagram(capture, analysis, title, limits = LIMITS) {
  const packageOf = packageResolver(capture);
  const modules = new Map();
  for (const file of analysis.files.values()) {
    const dir = dirOf(file.path);
    if (!modules.has(dir)) modules.set(dir, { dir, files: [], langs: new Set(), out: 0, inn: 0 });
    const m = modules.get(dir);
    m.files.push(file.path);
    m.langs.add(file.lang);
  }
  const links = new Map();
  for (const file of analysis.files.values()) {
    const from = dirOf(file.path);
    for (const imp of file.imports) {
      if (!imp.target || !analysis.files.has(imp.target)) continue;
      const to = dirOf(imp.target);
      if (to === from) continue;
      const key = from + '\u0000' + to;
      if (!links.has(key)) links.set(key, { from, to, count: 0, fact: false, refs: [] });
      const link = links.get(key);
      link.count += 1;
      if (imp.evidence === 'fact') link.fact = true;
      if (link.refs.length < limits.refs) link.refs.push({ path: file.path, line: imp.line, target: imp.target, evidence: imp.evidence });
    }
  }
  for (const link of links.values()) {
    modules.get(link.from).out += 1;
    modules.get(link.to).inn += 1;
  }
  let kept = [...modules.values()];
  const truncated = [];
  if (kept.length > limits.modules) {
    kept = kept.sort((a, b) => b.out + b.inn - (a.out + a.inn) || b.files.length - a.files.length).slice(0, limits.modules);
    truncated.push('modules');
  }
  const keptDirs = new Set(kept.map((m) => m.dir));
  const nodes = [];
  const groups = new Map();
  for (const m of kept.sort((a, b) => (a.dir < b.dir ? -1 : 1))) {
    const pkg = packageOf(m.dir);
    if (!groups.has(pkg)) {
      groups.set(pkg, true);
      nodes.push({ id: 'g:' + pkg, label: pkg || title, kind: 'group', path: pkg });
    }
    const files = m.files.slice().sort();
    const entry = files.find((f) => ENTRY.test(base(f))) || files[0];
    const label = m.dir === pkg ? (base(m.dir) || title) : m.dir.slice(pkg ? pkg.length + 1 : 0);
    nodes.push({
      id: 'm:' + m.dir, label, kind: 'module', parent: 'g:' + pkg, path: entry, line: 1, dir: m.dir,
      files: files.length, langs: [...m.langs].sort(), fileList: files.slice(0, 40),
    });
  }
  const edges = [];
  for (const link of links.values()) {
    if (!keptDirs.has(link.from) || !keptDirs.has(link.to)) continue;
    edges.push({
      id: 'e:m:' + link.from + '>' + link.to, source: 'm:' + link.from, target: 'm:' + link.to, kind: 'import',
      evidence: link.fact ? 'fact' : 'inferred', count: link.count, refs: link.refs,
    });
  }
  const external = new Map();
  for (const file of analysis.files.values()) for (const imp of file.imports) if (imp.external) external.set(imp.external, (external.get(imp.external) || 0) + 1);
  const externals = [...external.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([name, count]) => ({ name, count }));
  return { id: 'architecture', nodes, edges, truncated, externals };
}

/** Classes, interfaces and enums with members; extends / implements edges. */
export function classDiagram(analysis, limits = LIMITS) {
  const all = [];
  for (const file of analysis.files.values()) for (const d of file.declarations) all.push({ path: file.path, lang: file.lang, decl: d });
  const linked = new Set();
  for (const item of all) {
    for (const h of item.decl.heritage) {
      if (!h.target) continue;
      linked.add(item.path + '#' + item.decl.name);
      linked.add(h.target.path + '#' + h.target.name);
    }
  }
  const truncated = [];
  let kept = all;
  if (all.length > limits.classes) {
    kept = all.filter((i) => linked.has(i.path + '#' + i.decl.name)).concat(all.filter((i) => !linked.has(i.path + '#' + i.decl.name))).slice(0, limits.classes);
    truncated.push('classes');
  }
  const ids = new Set(kept.map((i) => 'c:' + i.path + '#' + i.decl.name));
  const nodes = kept.map((i) => ({
    id: 'c:' + i.path + '#' + i.decl.name,
    label: i.decl.name,
    kind: i.decl.kind,
    lang: i.lang,
    path: i.path,
    line: i.decl.line,
    members: i.decl.members.slice(0, limits.members).map((m) => ({ name: m.name, kind: m.kind, line: m.line, static: !!m.static })),
    membersMore: Math.max(0, i.decl.members.length - limits.members),
    heritage: i.decl.heritage.map((h) => ({ name: h.name, kind: h.kind, line: h.line, resolved: !!h.target, evidence: h.evidence || null })),
  }));
  const edges = [];
  for (const i of kept) {
    for (const h of i.decl.heritage) {
      if (!h.target) continue;
      const source = 'c:' + i.path + '#' + i.decl.name;
      const target = 'c:' + h.target.path + '#' + h.target.name;
      if (!ids.has(target) || source === target) continue;
      edges.push({ id: 'e:' + h.kind + ':' + source + '>' + target, source, target, kind: h.kind, evidence: h.evidence, refs: [{ path: i.path, line: h.line }] });
    }
  }
  return { id: 'class', nodes, edges, truncated };
}
