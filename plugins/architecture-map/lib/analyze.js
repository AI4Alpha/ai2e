// Combine per-language syntax facts into one project model: resolved imports with evidence, import bindings,
// and type declarations with heritage resolved to project declarations (fact) or by unique name (inferred).
import { analyzeJs } from './js-analyze.js';
import { analyzePython } from './py-analyze.js';
import { resolveJs, resolvePy } from './resolve.js';

/**
 * @param {Awaited<ReturnType<import('./capture.js').captureProject>>} capture
 * @param {{ python?: string|null, signal?: AbortSignal }} [options]
 */
export async function analyzeProject(capture, options = {}) {
  const allFiles = new Set(capture.entries.filter((e) => !e.dir).map((e) => e.path));
  const notes = [];
  const files = new Map();
  for (const src of capture.sources) {
    if (src.lang === 'py') continue;
    const facts = analyzeJs(src);
    const imports = [];
    const bindings = new Map();
    for (const imp of facts.imports) {
      const r = resolveJs(allFiles, src.path, imp.spec);
      const entry = { line: imp.line, kind: imp.kind, spec: imp.spec, typeOnly: !!imp.typeOnly };
      if (r.target) Object.assign(entry, { target: r.target, evidence: r.evidence });
      else if (r.external) entry.external = r.external;
      imports.push(entry);
      if (r.target) for (const n of imp.names || []) if (n.local) bindings.set(n.local, { target: r.target, imported: n.imported, evidence: r.evidence });
      if (r.target && imp.kind === 'export') entry.reexport = true;
    }
    files.set(src.path, {
      path: src.path, lang: src.lang, status: facts.status, error: facts.error || null, imports, bindings, values: new Set(facts.values || []),
      declarations: facts.declarations.map((d) => ({
        name: d.name, kind: d.kind, line: d.line, members: d.members,
        heritage: d.extends.map((h) => ({ ...h, kind: 'extends' })).concat(d.implements.map((h) => ({ ...h, kind: 'implements' }))),
      })),
    });
  }
  const pySources = capture.sources.filter((s) => s.lang === 'py');
  if (pySources.length) {
    const py = await analyzePython(pySources, options);
    if (!py.ok) notes.push({ code: 'python/' + py.reason, count: pySources.length });
    for (const src of pySources) {
      const facts = py.ok ? py.files[src.path] : null;
      if (!facts) {
        files.set(src.path, { path: src.path, lang: 'py', status: 'skipped', error: null, imports: [], bindings: new Map(), declarations: [] });
        continue;
      }
      const imports = [];
      const bindings = new Map();
      for (const imp of facts.imports || []) {
        const r = resolvePy(allFiles, src.path, imp);
        const spec = '.'.repeat(imp.level || 0) + (imp.module || '');
        const entry = { line: imp.line, kind: imp.kind, spec };
        if (r.module.target) Object.assign(entry, { target: r.module.target, evidence: r.module.evidence });
        else if (r.module.external) entry.external = r.module.external;
        imports.push(entry);
        for (const n of r.names) {
          bindings.set(n.local, { target: n.target, imported: n.imported, evidence: n.evidence });
          if (n.target && n.target !== r.module.target) imports.push({ line: imp.line, kind: imp.kind, spec: spec + '.' + n.imported, target: n.target, evidence: n.evidence });
        }
      }
      files.set(src.path, {
        path: src.path, lang: 'py', status: facts.status, error: facts.error || null, imports, bindings,
        declarations: (facts.classes || []).map((c) => ({
          name: c.name, kind: 'class', line: c.line, members: c.members,
          heritage: c.bases.filter((b) => b.name !== 'object').map((b) => ({ ...b, kind: 'extends' })),
        })),
      });
    }
  }
  resolveHeritage(files);
  return { files, notes };
}

/** Find a declaration named `name` in `path`, following re-exports (export * / export {..} from) a few levels. */
function findDeclaration(files, path, name, depth = 0) {
  const file = files.get(path);
  if (!file || depth > 3) return null;
  const own = file.declarations.find((d) => d.name === name);
  if (own) return { path, decl: own };
  for (const imp of file.imports) {
    if (!imp.reexport || !imp.target) continue;
    const found = findDeclaration(files, imp.target, name, depth + 1);
    if (found) return found;
  }
  const bound = file.bindings.get(name);
  if (bound && bound.imported !== '*' && bound.imported !== '*module*') return findDeclaration(files, bound.target, bound.imported === 'default' ? name : bound.imported, depth + 1);
  return null;
}

function resolveHeritage(files) {
  const byName = new Map();
  for (const file of files.values()) {
    for (const d of file.declarations) {
      const simple = d.name.slice(d.name.lastIndexOf('.') + 1);
      if (!byName.has(simple)) byName.set(simple, []);
      byName.get(simple).push({ path: file.path, decl: d });
    }
  }
  for (const file of files.values()) {
    for (const d of file.declarations) {
      for (const h of d.heritage) {
        const parts = h.name.split('.');
        let found = null;
        let evidence = 'fact';
        if (parts.length === 1) {
          const local = file.declarations.find((x) => x.name === h.name && x !== d);
          if (local) found = { path: file.path, decl: local };
          else {
            const bound = file.bindings.get(h.name);
            if (bound) {
              const target = bound.imported === '*module*' || bound.imported === '*' ? null : findDeclaration(files, bound.target, bound.imported === 'default' ? h.name : bound.imported);
              const viaDefault = bound.imported === 'default' && !target ? (files.get(bound.target) || { declarations: [] }).declarations : null;
              found = target || (viaDefault && viaDefault.length === 1 ? { path: bound.target, decl: viaDefault[0] } : null);
              if (found && bound.evidence !== 'fact') evidence = 'inferred';
            }
          }
        } else {
          const bound = file.bindings.get(parts[0]);
          if (bound && (bound.imported === '*' || bound.imported === '*module*' || bound.imported === 'default')) {
            found = findDeclaration(files, bound.target, parts.slice(1).join('.'));
            if (found && bound.evidence !== 'fact') evidence = 'inferred';
          }
        }
        // A base bound to a parameter or variable of this file is a runtime value: never guessed by name.
        if (!found && !(file.values && file.values.has(parts[0]) && !file.bindings.has(parts[0]))) {
          const candidates = byName.get(parts[parts.length - 1]) || [];
          const others = candidates.filter((c) => c.decl !== d);
          if (others.length === 1) {
            found = others[0];
            evidence = 'inferred';
          }
        }
        if (found) {
          h.target = { path: found.path, name: found.decl.name };
          h.evidence = evidence;
        }
      }
    }
  }
}
