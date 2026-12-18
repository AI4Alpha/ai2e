// Archify views of a stored generation: the page list (computed from graph.json, cheap and deterministic) and the
// rendered pages, cached under projects/<key>/views/<generation>/<view>.json. A page is rendered on first request,
// except the first page of each diagram, which a generation renders before it is stored. Renders run one at a time
// per Host (a queue), each in a bounded child process (lib/render.js); identical concurrent requests share one run.
// When Archify rejects a layout the next fallback attempt (lib/archify-input.js RELAX_STEPS) is tried.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { archifyViews, relaxView, RELAX_LEVELS } from './archify-input.js';
import { renderArchify, RenderError } from './render.js';
import { frameHtml } from './frame.js';

const VIEW_RE = /^(?:tree|architecture|class)(?:-[1-9][0-9]{0,3})?$/;
export const isViewId = (value) => typeof value === 'string' && VIEW_RE.test(value);

/** Cache directory name of one generation. */
export function generationId(graph) {
  return createHash('sha256').update(String(graph && graph.generatedAt) + '\u0000' + String(graph && graph.project && graph.project.path)).digest('hex').slice(0, 16);
}

/** Page list sent to the browser: everything but the Archify inputs. */
export function manifest(views) {
  return views.map((v) => ({ id: v.id, kind: v.kind, title: v.title, nodes: v.nodes, edges: v.edges, omittedEdges: v.omittedEdges || 0 }));
}

/**
 * @param {{ root: string, runtime: { get(): Promise<string> }, render?: typeof renderArchify, log?: (m: string) => void, timeoutMs?: number }} deps
 */
export function createViews(deps) {
  const render = deps.render || renderArchify;
  const log = deps.log || (() => {});
  const memo = new Map();
  const inflight = new Map();
  let queue = Promise.resolve();

  const titleOf = (graph) => (graph.project && graph.project.title) || 'project';
  function viewsOf(key, graph) {
    const gen = generationId(graph);
    const cached = memo.get(key);
    if (cached && cached.gen === gen) return cached.views;
    const views = archifyViews(graph, titleOf(graph));
    memo.set(key, { gen, views });
    return views;
  }
  const dirOf = (key, graph) => join(deps.root, 'projects', key, 'views', generationId(graph));

  /** Render one view with the fallback attempts; returns the cache record. */
  async function produce(view, signal) {
    const runtimeDir = await deps.runtime.get();
    let lastError = null;
    for (let level = 0; level < RELAX_LEVELS; level += 1) {
      const attempt = relaxView(view, level);
      if (!attempt) continue;
      try {
        const html = await render({ runtimeDir, kind: view.diagram, input: attempt.input, signal, ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}) });
        return { id: view.id, level, omitted: (view.omittedEdges || 0) + attempt.omitted, html: frameHtml(html) };
      } catch (error) {
        if (!(error instanceof RenderError) || error.code !== 'render/rejected') throw error;
        lastError = error;
      }
    }
    return { id: view.id, level: null, omitted: 0, error: { code: 'render/rejected', message: String(lastError ? lastError.message : '无法渲染').slice(0, 600) } };
  }

  async function writeRecord(dir, id, record) {
    await mkdir(dir, { recursive: true });
    const file = join(dir, id + '.json');
    const tmp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
    await writeFile(tmp, JSON.stringify(record));
    await rename(tmp, file);
  }

  async function readRecord(dir, id) {
    try {
      return JSON.parse(await readFile(join(dir, id + '.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  /** Remove cached generations other than `keep`. */
  async function prune(key, keep) {
    const base = join(deps.root, 'projects', key, 'views');
    let names = [];
    try {
      names = await readdir(base);
    } catch {
      return;
    }
    for (const name of names) if (name !== keep) await rm(join(base, name), { recursive: true, force: true }).catch(() => {});
  }

  function enqueue(job) {
    const next = queue.then(job, job);
    queue = next.catch(() => {});
    return next;
  }

  const api = {
    /** The page list of a stored generation. */
    list(key, graph) {
      return manifest(viewsOf(key, graph));
    },
    /** A rendered page (cached), or null when the generation has no such view. */
    async get(key, graph, viewId, options = {}) {
      if (!isViewId(viewId)) return null;
      const view = viewsOf(key, graph).find((v) => v.id === viewId);
      if (!view) return null;
      const dir = dirOf(key, graph);
      const cached = await readRecord(dir, viewId);
      if (cached) return cached;
      const slot = dir + '/' + viewId;
      if (!inflight.has(slot)) {
        const run = enqueue(async () => {
          const again = await readRecord(dir, viewId);
          if (again) return again;
          const record = await produce(view, options.signal);
          await writeRecord(dir, viewId, record);
          return record;
        }).finally(() => inflight.delete(slot));
        inflight.set(slot, run);
        run.then(() => (options.prune === false ? null : prune(key, generationId(graph)))).catch(() => {});
      }
      return inflight.get(slot);
    },
    /**
     * Render the first page of each diagram of a fresh generation (before it is stored). A runtime failure (digest
     * mismatch, unusable executable) fails the generation; a rejected layout is recorded on that page only.
     */
    async prerender(key, graph, signal) {
      const done = new Set();
      for (const v of viewsOf(key, graph)) {
        if (done.has(v.kind)) continue;
        done.add(v.kind);
        const record = await api.get(key, graph, v.id, { signal, prune: false });
        if (record && record.error) log('architecture-map: ' + key + ' ' + v.id + ' not rendered: ' + record.error.message.slice(0, 200));
      }
    },
    prune,
  };
  return api;
}