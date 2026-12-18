// Archify inputs (JSON IR, schema_version 1) projected from the stored diagrams. Each stored diagram becomes one or
// more views (pages) small enough for Archify's layout checks and for reading:
//   tree         -> diagram_type "tree"          a page per directory whose subtree does not fit its parent's page
//   architecture -> diagram_type "architecture"  modules on a grid; large projects get an overview of directory
//                                                aggregates plus a page per aggregate
//   class        -> diagram_type "class"         types with attributes / methods; extends / implements; pages keep
//                                                inheritance-connected types together
// Every view carries the map from its Archify ids back to stored node / edge ids, and to the page an aggregate or a
// folded directory opens. Facts and inferences: an inferred import is a dashed connection labelled 推断; an inferred
// extends / implements keeps its UML notation and is labelled 推断. Pure functions.

export const LOCALE = 'zh-CN';
export const TREE_PAGE = 90;
export const ARCH_PAGE = 36;
export const ARCH_EDGES = 80;
export const CLASS_PAGE = 48;
const CLASS_COLS = 6;
const TYPES = ['backend', 'frontend', 'database', 'messagebus', 'cloud', 'security', 'external'];
const MEMBER_LIMIT = 12;

const textWidth = (text) => [...String(text || '')].reduce((n, ch) => n + (ch.codePointAt(0) > 0x2e7f ? 2 : 1), 0);
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

function idMap() {
  const byKey = new Map();
  const nodes = {};
  return {
    nodes,
    /** Archify id for a key (stored node id or aggregate key), registering what it stands for on first use. */
    of(key, target) {
      if (!byKey.has(key)) {
        const id = 'n' + (byKey.size + 1).toString(36);
        byKey.set(key, id);
        nodes[id] = target || { node: key };
      }
      return byKey.get(key);
    },
    has: (key) => byKey.has(key),
  };
}

const meta = (title, output, extra) => ({ title, output, locale: LOCALE, quality_profile: 'standard', ...extra });

// ---------------------------------------------------------------- tree

/** Tree pages: [{ id, title, rootId, nodeIds:Set, stubs: Map<dirId, pageId>, parentPage }] */
export function treePages(diagram, budget = TREE_PAGE) {
  const children = new Map();
  for (const e of diagram.edges) {
    if (!children.has(e.source)) children.set(e.source, []);
    children.get(e.source).push(e.target);
  }
  const size = new Map();
  const sizeOf = (id) => {
    if (size.has(id)) return size.get(id);
    let n = 1;
    for (const c of children.get(id) || []) n += sizeOf(c);
    size.set(id, n);
    return n;
  };
  const root = diagram.nodes[0] ? diagram.nodes[0].id : null;
  if (!root) return [];
  const pages = [];
  const queue = [{ dir: root, parentPage: null }];
  while (queue.length) {
    const { dir, parentPage } = queue.shift();
    const id = pages.length ? 'tree-' + (pages.length + 1) : 'tree';
    const page = { id, rootId: dir, nodeIds: new Set([dir]), stubs: new Map(), parentPage };
    pages.push(page);
    const kids = children.get(dir) || [];
    for (const c of kids) page.nodeIds.add(c);
    let total = page.nodeIds.size;
    const branches = kids.filter((c) => (children.get(c) || []).length).sort((a, b) => sizeOf(a) - sizeOf(b));
    for (const b of branches) {
      if (total + sizeOf(b) - 1 <= budget) {
        const stack = [...(children.get(b) || [])];
        while (stack.length) {
          const x = stack.pop();
          page.nodeIds.add(x);
          stack.push(...(children.get(x) || []));
        }
        total += sizeOf(b) - 1;
      } else page.stubs.set(b, null);
    }
    for (const b of kids) if (page.stubs.has(b)) queue.push({ dir: b, parentPage: page });
  }
  // Resolve stub targets now that every page has its id.
  for (const p of pages) if (p.parentPage) p.parentPage.stubs.set(p.rootId, p.id);
  return pages.map((p) => ({ ...p, parentPage: p.parentPage ? p.parentPage.id : null }));
}

export function treeViews(diagram, title) {
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const parentOf = new Map(diagram.edges.map((e) => [e.target, e.source]));
  const childCount = new Map();
  for (const e of diagram.edges) childCount.set(e.source, (childCount.get(e.source) || 0) + 1);
  const pages = treePages(diagram);
  return pages.map((page, index) => {
    const map = idMap();
    const rootNode = byId.get(page.rootId);
    const nodes = [];
    for (const n of diagram.nodes) {
      if (!page.nodeIds.has(n.id)) continue;
      const isRoot = n.id === page.rootId;
      const target = { node: n.id };
      if (n.kind === 'file') Object.assign(target, { path: n.path, line: 1 });
      if (page.stubs.has(n.id)) target.page = page.stubs.get(n.id);
      if (isRoot && page.parentPage) target.page = page.parentPage;
      const item = { id: map.of(n.id, target), label: isRoot && n.path ? n.path : n.kind === 'more' ? '+' + n.count + ' 个文件' : n.label };
      if (!isRoot) item.parent = map.of(parentOf.get(n.id));
      if (page.stubs.has(n.id)) item.sublabel = childCount.get(n.id) + ' 项 · 展开分页';
      else if (n.kind === 'dir' || n.kind === 'root') item.sublabel = (childCount.get(n.id) || 0) + ' 项';
      if (isRoot && page.parentPage) item.sublabel = '返回上级';
      if (n.status === 'invalid') item.sublabel = '语法错误';
      if (n.kind === 'more') item.sublabel = '超出上限未列出';
      nodes.push(item);
    }
    const pageTitle = rootNode && rootNode.path ? rootNode.path : title;
    return {
      id: page.id, diagram: 'tree', kind: 'tree', title: index ? pageTitle : title,
      input: { schema_version: 1, diagram_type: 'tree', meta: meta(title + ' · 目录树' + (index ? ' · ' + pageTitle : ''), 'tree.html'), layout: { direction: 'down' }, nodes },
      nodes: map.nodes, edges: {},
    };
  });
}

// ---------------------------------------------------------------- architecture

/** Middle-truncate a long label (the full path stays in the details panel). */
export function shorten(text, max) {
  const s = String(text);
  if ([...s].length <= max) return s;
  const chars = [...s];
  const head = Math.ceil((max - 1) / 2);
  return chars.slice(0, head).join('') + '…' + chars.slice(chars.length - (max - 1 - head)).join('');
}

/**
 * Grid cells for one architecture page: dependency layers top to bottom (importers above what they import, cycles
 * broken in visiting order), each layer ordered by the mean column of its importers and wrapped at `cols`.
 */
export function placeModules(items, edges, itemOf, cols) {
  const keys = new Set(items);
  const out = new Map(items.map((i) => [i, []]));
  for (const e of edges) {
    const a = itemOf.get(e.source);
    const b = itemOf.get(e.target);
    if (a && b && a !== b && keys.has(a) && keys.has(b) && !out.get(a).includes(b)) out.get(a).push(b);
  }
  // Drop back edges (DFS) so the rest is acyclic.
  const state = new Map();
  const dag = new Map(items.map((i) => [i, []]));
  const visit = (x) => {
    state.set(x, 1);
    for (const y of out.get(x)) {
      if (state.get(y) === 1) continue;
      dag.get(x).push(y);
      if (!state.has(y)) visit(y);
    }
    state.set(x, 2);
  };
  for (const i of items) if (!state.has(i)) visit(i);
  const rank = new Map();
  const rankOf = (x) => {
    if (rank.has(x)) return rank.get(x);
    rank.set(x, 0);
    let r = 0;
    for (const [p, ys] of dag) if (ys.includes(x)) r = Math.max(r, rankOf(p) + 1);
    rank.set(x, r);
    return r;
  };
  for (const i of items) rankOf(i);
  const layers = [];
  for (const i of items) {
    const r = rank.get(i);
    while (layers.length <= r) layers.push([]);
    layers[r].push(i);
  }
  const placed = new Map();
  let row = 0;
  for (const layer of layers) {
    const score = (i) => {
      const cs = [...dag.entries()].filter(([, ys]) => ys.includes(i)).map(([p]) => placed.get(p)).filter(Boolean).map((p) => p.col);
      return cs.length ? cs.reduce((s, c) => s + c, 0) / cs.length : cols;
    };
    const ordered = layer.map((i, k) => ({ i, s: score(i), k })).sort((a, b) => a.s - b.s || a.k - b.k).map((x) => x.i);
    ordered.forEach((i, k) => placed.set(i, { row: row + Math.floor(k / cols), col: k % cols }));
    row += Math.ceil(ordered.length / cols);
  }
  return placed;
}

function prefix(dir, depth) {
  return dir.split('/').slice(0, depth).join('/');
}
const depthOf = (dir) => (dir ? dir.split('/').length : 0);

/** Pages: [{ id, scope, items: [{ key, modules, dir }], parentPage }] where an item with one module is that module. */
export function architecturePages(modules, budget = ARCH_PAGE) {
  const pages = [];
  const build = (mods, scope, parentPage) => {
    const id = pages.length ? 'architecture-' + (pages.length + 1) : 'architecture';
    const page = { id, scope, items: [], parentPage };
    pages.push(page);
    if (mods.length <= budget) {
      page.items = mods.map((m) => ({ key: m.id, modules: [m], dir: m.dir }));
      return page;
    }
    const base = depthOf(scope);
    const maxDepth = Math.max(...mods.map((m) => depthOf(m.dir)));
    let chosen = null;
    for (let d = base + 1; d <= maxDepth; d += 1) {
      const count = new Set(mods.map((m) => prefix(m.dir, d))).size;
      if (count > budget) break;
      if (count >= 2) chosen = d;
    }
    const groups = new Map();
    if (chosen === null) {
      // No directory level fits: consecutive chunks in path order.
      const sorted = mods.slice().sort((a, b) => (a.dir < b.dir ? -1 : 1));
      const per = Math.ceil(sorted.length / Math.min(budget, Math.ceil(sorted.length / budget)));
      for (let i = 0; i < sorted.length; i += per) groups.set(sorted[i].dir + ' …', sorted.slice(i, i + per));
    } else {
      for (const m of mods) {
        const k = prefix(m.dir, chosen);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(m);
      }
    }
    for (const [dir, list] of groups) {
      if (list.length === 1) page.items.push({ key: list[0].id, modules: list, dir: list[0].dir });
      else page.items.push({ key: 'a:' + dir, modules: list, dir, aggregate: true });
    }
    for (const item of page.items) if (item.aggregate) item.page = build(item.modules, item.dir.endsWith(' …') ? scope : item.dir, page).id;
    return page;
  };
  if (modules.length) build(modules, '', null);
  return pages.map((p) => ({ ...p, parentPage: p.parentPage ? p.parentPage.id : null }));
}

export function architectureViews(diagram, title) {
  const modules = diagram.nodes.filter((n) => n.kind === 'module');
  const groupOf = new Map();
  const groups = diagram.nodes.filter((n) => n.kind === 'group');
  groups.forEach((g, i) => groupOf.set(g.id, { label: g.label || title, type: TYPES[i % TYPES.length] }));
  const pages = architecturePages(modules);
  return pages.map((page, index) => {
    const map = idMap();
    const itemOf = new Map();
    for (const item of page.items) for (const m of item.modules) itemOf.set(m.id, item);
    const n = page.items.length;
    const cols = Math.max(1, Math.min(6, Math.ceil(Math.sqrt(n * 1.5))));
    const labelOf = (item) => {
      if (!item.aggregate) {
        const m = item.modules[0];
        return page.scope && m.dir.startsWith(page.scope + '/') ? m.dir.slice(page.scope.length + 1) : m.label;
      }
      return page.scope && item.dir.startsWith(page.scope + '/') ? item.dir.slice(page.scope.length + 1) : item.dir;
    };
    const items = page.items.slice().sort((a, b) => {
      const ga = a.modules[0].parent || '';
      const gb = b.modules[0].parent || '';
      return ga < gb ? -1 : ga > gb ? 1 : a.dir < b.dir ? -1 : 1;
    });
    const labels = new Map(items.map((i) => [i, shorten(labelOf(i), 48)]));
    const cellW = Math.ceil(Math.min(440, Math.max(180, ...items.map((i) => textWidth(labels.get(i)) * 7.4 + 40))));
    const gridOrder = new Map(items.map((item, i) => [item, { row: Math.floor(i / cols), col: i % cols }]));
    const layered = placeModules(items, diagram.edges, itemOf, cols);
    const legend = {};
    const components = items.map((item) => {
      const first = item.modules[0];
      const group = groupOf.get(first.parent) || { label: title, type: TYPES[0] };
      if (!legend[group.type]) legend[group.type] = { label: group.label.slice(0, 80) };
      const files = item.modules.reduce((s, m) => s + (m.files || 0), 0);
      const target = item.aggregate ? { node: null, dir: item.dir.replace(/ …$/, ''), page: item.page, modules: item.modules.length } : { node: first.id, path: first.path, line: first.line || 1 };
      const langs = [...new Set(item.modules.flatMap((m) => m.langs || []).map((l) => (l === 'py' ? 'Python' : l === 'ts' ? 'TS' : 'JS')))];
      return {
        id: map.of(item.key, target), type: group.type, label: labels.get(item),
        sublabel: item.aggregate ? item.modules.length + ' 个模块 · ' + files + ' 个文件' : files + ' 个文件',
        ...(langs.length ? { tag: langs.join('/') } : {}), icon: 'none', row: gridOrder.get(item).row, col: gridOrder.get(item).col, size: [cellW - 20, 56],
      };
    });
    const links = new Map();
    for (const e of diagram.edges) {
      const a = itemOf.get(e.source);
      const b = itemOf.get(e.target);
      if (!a || !b || a === b) continue;
      const k = a.key + '\u0000' + b.key;
      if (!links.has(k)) links.set(k, { from: a.key, to: b.key, count: 0, fact: false, edges: [] });
      const l = links.get(k);
      l.count += e.count || 1;
      if (e.evidence === 'fact') l.fact = true;
      l.edges.push(e.id);
    }
    const sorted = [...links.values()].sort((x, y) => y.count - x.count);
    const kept = sorted.slice(0, ARCH_EDGES);
    const edges = {};
    const connections = kept.map((l, i) => {
      const id = 'e' + (i + 1).toString(36);
      edges[id] = l.edges;
      const count = l.count > 1 ? '×' + l.count : '';
      const label = l.fact ? count : '推断' + (count ? ' ' + count : '');
      return { id, from: map.of(l.from), to: map.of(l.to), ...(label ? { label } : {}), ...(l.fact ? {} : { variant: 'dashed' }) };
    });
    const usedTypes = new Set(components.map((c) => c.type));
    const scopeTitle = page.scope || title;
    return {
      id: page.id, diagram: 'architecture', kind: 'architecture', title: index ? scopeTitle : title,
      omittedEdges: sorted.slice(ARCH_EDGES).reduce((s, l) => s + l.edges.length, 0),
      input: {
        schema_version: 1, diagram_type: 'architecture',
        meta: meta(title + ' · 架构' + (index ? ' · ' + scopeTitle : ''), 'architecture.html', {
          legend: groups.length > TYPES.length ? { mode: 'hidden' } : { mode: 'auto', entries: Object.fromEntries(Object.entries(legend).filter(([t]) => usedTypes.has(t))) },
        }),
        layout: { mode: 'grid', origin: [80, 80], cols, cellW, cellH: 96, gapX: 160, gapY: 120 },
        components,
        ...(connections.length ? { connections } : {}),
      },
      nodes: map.nodes, edges,
      // Second placement tried when the path-order grid cannot be routed cleanly.
      placements: [null, Object.fromEntries(items.map((item) => [map.of(item.key), layered.get(item)]))],
    };
  });
}

// ---------------------------------------------------------------- class

function members(n) {
  const attributes = [];
  const methods = [];
  for (const m of n.members || []) {
    if (m.kind === 'method' || m.kind === 'constructor') methods.push({ name: m.name, ...(m.static ? { static: true } : {}) });
    else attributes.push({ name: m.name, ...(m.static ? { static: true } : {}) });
  }
  const keepA = attributes.slice(0, Math.min(attributes.length, MEMBER_LIMIT / 2, MEMBER_LIMIT - Math.min(methods.length, MEMBER_LIMIT / 2)));
  const keepM = methods.slice(0, MEMBER_LIMIT - keepA.length);
  const more = (n.membersMore || 0) + attributes.length - keepA.length + methods.length - keepM.length;
  if (more > 0) keepM.push({ name: '… +' + more });
  return { ...(keepA.length ? { attributes: keepA } : {}), ...(keepM.length ? { methods: keepM } : {}) };
}

const isInterface = (n) => n.kind === 'interface';

/** Inheritance edges in the notation Archify accepts (realization class -> interface, inheritance on one side of the interface boundary, no cycles). */
export function classRelationships(diagram) {
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const out = [];
  const supers = new Map();
  const reaches = (from, to) => {
    const stack = [from];
    const seen = new Set();
    while (stack.length) {
      const x = stack.pop();
      if (x === to) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      for (const y of supers.get(x) || []) stack.push(y);
    }
    return false;
  };
  for (const e of diagram.edges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b || a === b) continue;
    let kind;
    if (!isInterface(a) && isInterface(b)) kind = 'realization';
    else if (isInterface(a) === isInterface(b) && a.kind !== 'enum' && b.kind !== 'enum') kind = 'inheritance';
    else kind = 'dependency';
    if (kind === 'inheritance' || kind === 'realization') {
      if (reaches(e.target, e.source)) continue;
      if (!supers.has(e.source)) supers.set(e.source, []);
      supers.get(e.source).push(e.target);
    }
    const label = [kind === 'dependency' ? e.kind : '', e.evidence === 'inferred' ? '推断' : ''].filter(Boolean).join(' · ');
    out.push({ edge: e, kind, label });
  }
  return out;
}

function commonDir(paths) {
  if (!paths.length) return '';
  let parts = dirOf(paths[0]).split('/');
  for (const p of paths.slice(1)) {
    const q = dirOf(p).split('/');
    let i = 0;
    while (i < parts.length && i < q.length && parts[i] === q[i]) i += 1;
    parts = parts.slice(0, i);
  }
  return parts.join('/');
}

/** Pages of at most `limit` types; inheritance-connected types stay together, pages follow source path order. */
export function classPages(diagram, limit = CLASS_PAGE) {
  const parent = new Map(diagram.nodes.map((n) => [n.id, n.id]));
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  for (const e of diagram.edges) if (parent.has(e.source) && parent.has(e.target)) parent.set(find(e.source), find(e.target));
  const comps = new Map();
  for (const n of diagram.nodes) {
    const r = find(n.id);
    if (!comps.has(r)) comps.set(r, []);
    comps.get(r).push(n);
  }
  const key = (n) => n.path + '\u0000' + String(n.line).padStart(8, '0');
  const ordered = [...comps.values()].map((c) => c.sort((a, b) => (key(a) < key(b) ? -1 : 1))).sort((a, b) => (key(a[0]) < key(b[0]) ? -1 : 1));
  const pages = [];
  let current = [];
  for (const comp of ordered) {
    for (let i = 0; i < comp.length; i += limit) {
      const chunk = comp.slice(i, i + limit);
      if (current.length + chunk.length > limit && current.length) {
        pages.push(current);
        current = [];
      }
      current.push(...chunk);
    }
  }
  if (current.length) pages.push(current);
  return pages.map((nodes) => ({ scope: commonDir(nodes.map((n) => n.path)), nodeIds: nodes.map((n) => n.id) }));
}

/** Supertypes above subtypes (row = depth in the hierarchy); unrelated types fill the rows below. */
function placeTypes(nodes, rels) {
  const inPage = new Set(nodes.map((n) => n.id));
  const up = new Map();
  for (const r of rels) {
    if (r.kind === 'dependency' || !inPage.has(r.edge.source) || !inPage.has(r.edge.target)) continue;
    if (!up.has(r.edge.source)) up.set(r.edge.source, []);
    up.get(r.edge.source).push(r.edge.target);
  }
  const linked = new Set();
  for (const r of rels) {
    linked.add(r.edge.source);
    linked.add(r.edge.target);
  }
  const level = new Map();
  const levelOf = (id, guard = 0) => {
    if (level.has(id)) return level.get(id);
    const ups = guard > 40 ? [] : up.get(id) || [];
    const v = ups.length ? 1 + Math.max(...ups.map((x) => levelOf(x, guard + 1))) : 0;
    level.set(id, v);
    return v;
  };
  const rows = [];
  for (const n of nodes) if (linked.has(n.id)) {
    const l = levelOf(n.id);
    while (rows.length <= l) rows.push([]);
    rows[l].push(n.id);
  }
  const pos = new Map();
  let row = 0;
  for (const lv of rows) {
    lv.forEach((id, i) => pos.set(id, { row: row + Math.floor(i / CLASS_COLS), col: i % CLASS_COLS }));
    row += Math.ceil(lv.length / CLASS_COLS);
  }
  nodes.filter((n) => !linked.has(n.id)).forEach((n, i) => pos.set(n.id, { row: row + Math.floor(i / CLASS_COLS), col: i % CLASS_COLS }));
  if ([...pos.values()].some((p) => p.row > 12)) {
    const cols = Math.max(CLASS_COLS, Math.ceil(nodes.length / 13));
    nodes.forEach((n, i) => pos.set(n.id, { row: Math.floor(i / cols), col: i % cols }));
  }
  return pos;
}

export function classViews(diagram, title) {
  if (!diagram.nodes.length) return [];
  const all = classRelationships(diagram);
  const pages = classPages(diagram);
  return pages.map((page, index) => {
    const map = idMap();
    const keep = new Set(page.nodeIds);
    const nodes = diagram.nodes.filter((n) => keep.has(n.id));
    const rels = all.filter((r) => keep.has(r.edge.source) && keep.has(r.edge.target));
    const pos = placeTypes(nodes, rels);
    const incoming = new Map();
    for (const r of rels) incoming.set(r.edge.target, (incoming.get(r.edge.target) || 0) + 1);
    const types = nodes.map((n) => {
      const p = pos.get(n.id);
      const fan = incoming.get(n.id) || 0;
      return {
        id: map.of(n.id, { node: n.id, path: n.path, line: n.line }), label: n.label,
        kind: ['class', 'abstract', 'interface', 'enum'].includes(n.kind) ? n.kind : 'class',
        sublabel: n.path + ':' + n.line, row: p.row, col: p.col, ...members(n),
        // Room for every relationship marker arriving on one side (Archify needs 16px each).
        ...(fan >= 6 ? { width: Math.min(1200, Math.max(300, fan * 22 + 40)) } : {}),
      };
    });
    const edges = {};
    const relationships = rels.map((r, i) => {
      const id = 'r' + (i + 1).toString(36);
      edges[id] = [r.edge.id];
      return { id, from: map.of(r.edge.source), to: map.of(r.edge.target), kind: r.kind, ...(r.label ? { label: r.label } : {}) };
    });
    const id = index ? 'class-' + (index + 1) : 'class';
    const scope = page.scope || title;
    return {
      id, diagram: 'class', kind: 'class', title: pages.length > 1 ? scope : title,
      omittedEdges: all.filter((r) => keep.has(r.edge.source) !== keep.has(r.edge.target) && keep.has(r.edge.source)).length,
      input: {
        schema_version: 1, diagram_type: 'class',
        meta: meta(title + ' · 类' + (pages.length > 1 ? ' · ' + scope : ''), 'class.html'),
        layout: { mode: 'grid' },
        types,
        ...(relationships.length ? { relationships } : {}),
      },
      nodes: map.nodes, edges,
    };
  });
}

/** Every Archify view of one stored generation, in display order. */
export function archifyViews(graph, title) {
  const out = [];
  for (const d of graph.diagrams || []) {
    if (d.id === 'tree') out.push(...treeViews(d, title));
    else if (d.id === 'architecture') out.push(...architectureViews(d, title));
    else if (d.id === 'class') out.push(...classViews(d, title));
  }
  return out;
}



/**
 * Fallback attempts after Archify rejects a layout (its checks are strict about crossings, label room and markers):
 * each placement as built, then without relationship labels (an inferred import stays dashed), then only the 24 /
 * 10 heaviest relationships, then boxes only.
 */
export const RELAX_STEPS = [
  { placement: 0, keep: Infinity, labels: true }, { placement: 0, keep: Infinity, labels: false },
  { placement: 1, keep: Infinity, labels: true }, { placement: 1, keep: Infinity, labels: false },
  { placement: 0, keep: 24, labels: false }, { placement: 1, keep: 24, labels: false },
  { placement: 0, keep: 10, labels: false }, { placement: 1, keep: 10, labels: false },
  { placement: 0, keep: 0, labels: false },
];
export const RELAX_LEVELS = RELAX_STEPS.length;

/** The input for attempt `level` as { input, omitted }, or null when that attempt does not apply to this view. */
export function relaxView(view, level) {
  const step = RELAX_STEPS[level];
  if (!step) return null;
  const input = JSON.parse(JSON.stringify(view.input));
  if (level === 0) return { input, omitted: 0 };
  if (view.kind === 'tree') return null;
  const key = view.kind === 'architecture' ? 'connections' : 'relationships';
  const list = input[key] || [];
  const placement = view.placements && view.placements[step.placement];
  if (step.placement && !placement) return null;
  if (!list.length) return null;
  if (step.keep !== Infinity && list.length <= step.keep) return null;
  if (placement) for (const c of input.components || []) Object.assign(c, placement[c.id]);
  if (!step.labels) for (const c of list) delete c.label;
  const keep = Math.min(list.length, step.keep);
  input[key] = list.slice(0, keep);
  if (!input[key].length) delete input[key];
  return { input, omitted: list.length - keep };
}
