// Pure view model of the architecture map Client: frame message validation, page search, file addresses and status lines.
// Inlined into client.js by build.mjs (no imports allowed) and tested directly by test/view-model.test.mjs.

const FILE_ADDRESS_PREFIX = 'dsh-resource://file/';

function encodeSegment(segment) {
  return encodeURIComponent(segment).replace(/%3A/gi, ':');
}

/**
 * The DSH right-sidebar address of a project file, read through the view's Session (same grammar as
 * fileAddressFor in @deepseek-ai/dsh-util-workspace-path): workspace-relative when the project is the Session's
 * working directory, otherwise the absolute path.
 */
export function fileAddress(sessionId, project, path) {
  const rel = String(path || '').replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const target = project && project.current ? rel : String(project.path).replace(/\/+$/, '') + '/' + rel;
  return FILE_ADDRESS_PREFIX + 'session/' + encodeSegment(sessionId) + '/' + target.split('/').map(encodeSegment).join('/');
}

/** A project-relative path that stays inside the project, normalized; null otherwise. */
export function safeProjectPath(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || path.includes('\0') || path.includes('\\')) return null;
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return null;
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}

const FRAME_TYPES = new Set(['archify-ready', 'archify-select', 'archify-open', 'archify-camera']);
const ARCHIFY_ID = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

/**
 * Validate a message from the diagram frame. Accepted only when it comes from that frame's window, has a known type,
 * and names a node of the page being shown; a node's file comes from the page map (never from the message) and must
 * stay inside the project. Returns { type, id, target } / { type, camera } / { type } or null.
 */
export function acceptFrameMessage(event, frameWindow, page) {
  if (!event || !frameWindow || event.source !== frameWindow || !page) return null;
  const data = event.data;
  if (!data || typeof data !== 'object' || !FRAME_TYPES.has(data.type)) return null;
  if (data.type === 'archify-ready') return { type: data.type };
  if (data.type === 'archify-camera') {
    const c = data.camera;
    if (!c || !['scale', 'x', 'y'].every((k) => Number.isFinite(c[k])) || c.scale < 0.25 || c.scale > 3 || Math.abs(c.x) > 1e7 || Math.abs(c.y) > 1e7) return null;
    return { type: data.type, camera: { scale: c.scale, x: c.x, y: c.y, mode: c.mode === 'manual' ? 'manual' : String(c.mode || '').slice(0, 16) } };
  }
  if (data.type === 'archify-select' && data.id === null) return { type: data.type, id: null, target: null };
  if (typeof data.id !== 'string' || !ARCHIFY_ID.test(data.id)) return null;
  const target = page.nodes && Object.prototype.hasOwnProperty.call(page.nodes, data.id) ? page.nodes[data.id] : null;
  if (!target) return null;
  const out = { ...target };
  if (target.path !== undefined) {
    const path = safeProjectPath(target.path);
    if (!path) return null;
    out.path = path;
    out.line = Number.isInteger(target.line) && target.line > 0 ? target.line : 1;
  }
  return { type: data.type, id: data.id, target: out };
}

/** Pages of one diagram kind, in order. */
export function pagesOf(views, kind) {
  return (views || []).filter((v) => v.kind === kind);
}

/** Stored node lookup for one generation. */
export function nodeIndex(graph) {
  const map = new Map();
  for (const d of (graph && graph.diagrams) || []) for (const n of d.nodes || []) map.set(n.id, n);
  return map;
}

/**
 * Search the pages of one kind: every Archify node whose stored label, path or member names contain every term.
 * Pages of an AI-generated diagram carry the label and file in the page map itself (no stored graph node).
 * Returns [{ viewId, id, label, path }] in page order.
 */
export function searchPages(pages, index, query) {
  const terms = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const out = [];
  const seen = new Set();
  for (const page of pages) {
    for (const [id, target] of Object.entries(page.nodes || {})) {
      const n = target.node ? index.get(target.node) : null;
      const key = target.node || target.dir || (target.label !== undefined ? page.id + '#' + id : null);
      if (!key || seen.has(key)) continue;
      const label = n ? n.label : target.label !== undefined ? target.label : target.dir;
      const text = (label + ' ' + ((n && (n.path || n.dir)) || target.dir || target.path || '') + ' ' + ((n && n.members) || []).map((m) => m.name).join(' ')).toLowerCase();
      if (!terms.every((t) => text.includes(t))) continue;
      // A tree directory appears on its parent's page and as its own page root: keep the first.
      seen.add(key);
      out.push({ viewId: page.id, id, label, path: (n && n.path) || target.dir || target.path || '' });
    }
  }
  return out;
}

export function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

/** Local "YYYY-MM-DD HH:mm" of an ISO string or epoch milliseconds; '' when absent or invalid. */
export function formatTime(value) {
  if (value === null || value === undefined || value === '') return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/** Counts shown on a diagram tile. */
export function tileCounts(diagram) {
  const nodes = (diagram.nodes || []).filter((n) => n.kind !== 'group' && n.kind !== 'root' && n.kind !== 'more');
  const edges = diagram.edges || [];
  const inferred = edges.filter((e) => e.evidence === 'inferred').length;
  if (diagram.id === 'tree') {
    return { primary: nodes.filter((n) => n.kind === 'file').length + (diagram.nodes || []).filter((n) => n.kind === 'more').reduce((s, n) => s + n.count, 0), secondary: nodes.filter((n) => n.kind === 'dir').length, inferred };
  }
  return { primary: nodes.length, secondary: edges.length, inferred };
}

/**
 * The single status line of the toolbar.
 * kind: 'running' | 'failed' (last attempt failed; the graph shown, if any, is older) | 'ready' | 'none'
 */
export function statusLine(status, graph) {
  const s = status || {};
  if (s.running) return { kind: 'running' };
  const generatedAt = (graph && graph.generatedAt) || s.generatedAt || null;
  const err = s.lastError;
  if (err && (!s.lastSuccessAt || (err.at || 0) >= s.lastSuccessAt)) return { kind: 'failed', message: err.message || err.code, at: err.at || s.lastAttemptAt, generatedAt };
  if (generatedAt) return { kind: 'ready', generatedAt, durationMs: graph ? graph.durationMs : null, trigger: (graph && graph.trigger) || s.lastTrigger || null };
  return { kind: 'none' };
}
// ---- AI-generated diagrams ----

/** Selection key of an AI diagram in the view (scanned diagrams use their kind: tree / architecture / class). */
export function aiKey(id) {
  return 'ai:' + id;
}

/** Whether two AI lists show the same thing (ids, titles, staleness), so a poll does not re-render needlessly. */
export function sameAiList(a, b) {
  const sig = (list) => (list || []).map((d) => d.id + '|' + d.title + '|' + (d.stale ? 1 : 0) + '|' + d.createdAt).join(',');
  return sig(a) === sig(b);
}

/** The newest AI diagram in `list` that is not in `known` (ids seen when a generation was requested), or null. */
export function newAiDiagram(known, list) {
  const seen = new Set(known || []);
  return (list || []).find((d) => !seen.has(d.id)) || null;
}

/** One page of AI cards: { items, page, pages }; the page is clamped. */
export function aiCardPage(list, page, perPage) {
  const size = Math.max(1, perPage || 8);
  const pages = Math.max(1, Math.ceil((list || []).length / size));
  const p = Math.min(Math.max(0, page || 0), pages - 1);
  return { items: (list || []).slice(p * size, p * size + size), page: p, pages };
}

/** Short commit for display; '' when absent. */
export function shortHead(head) {
  return typeof head === 'string' && /^[0-9a-f]{7,64}$/.test(head) ? head.slice(0, 7) : '';
}
