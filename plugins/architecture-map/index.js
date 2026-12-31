// Host half of the architecture map.
// - Generation (lib/generate.js in a worker thread): bounded offline scan of one project -> directory tree,
//   architecture (module dependencies) and class diagrams, each node tied to a source file and line, each edge marked
//   as a fact read from code or an inferred relation.
// - Storage (lib/store.js): latest successful graph per project; a failed run keeps it and records the reason.
// - Rendering (lib/views.js): the architecture, class and directory-tree diagrams are drawn by the bundled Archify
//   renderers (digest-verified runtime, bounded child process per page); pages are cached per generation and the
//   first page of each diagram is rendered before a generation is stored.
// - Schedule (lib/scheduler.js): the plugin's own timer while DSH runs; overdue projects run once after start;
//   a trigger while the project is generating is skipped.
// - AI-generated diagrams (lib/ai-diagrams.js, lib/tools.js): drawn by an AI only when the user asks, through the
//   architecture_diagram_* tools; validated and rendered by the same runtime, stored apart from the scanned diagrams and
//   never refreshed by the schedule. The view's 「让 AI 生成…」 opens a conversation with the request (lib/session-host.js).
// - Client channel: POST /api/architecture-map on the authenticated Connection bridge. The browser names projects
//   only by key; paths come from DSH workspaces, the session's working directory and remembered schedules.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createStore, INTERVALS, isProjectKey } from './lib/store.js';
import { createScheduler } from './lib/scheduler.js';
import { listProjects } from './lib/projects.js';
import { runInWorker } from './lib/runner.js';
import { createRuntime } from './lib/archify-runtime.js';
import { createViews, isViewId } from './lib/views.js';
import { createAiDiagrams, isDiagramId, requestMessage } from './lib/ai-diagrams.js';
import { AI_TYPES, TYPE_LABELS, isAiType, UNAVAILABLE_TYPES } from './lib/ai-types.js';
import { createTools, SKILL_BODY } from './lib/tools.js';
import { routeKey } from './lib/model-route.js';
import { createSessionHost } from './lib/session-host.js';
import { readSettings, expandSettings, createInstallationSettings, handleSettingsRequest, SETTINGS_ROUTE } from './lib/installation-settings.js';
import { createModelSettings, blockedMessage } from './lib/model-settings.js';
import { withWorkspacePaths } from './lib/workspace-dirs.js';

export const name = 'architecture-map';
export const DEFAULT_ROOT = '~/.dsh/architecture-map';
const ROUTE_PATH = '/api/architecture-map';
const MAX_REQUEST_BYTES = 16 * 1024;

export function expandHome(p) {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

/**
 * Plugin Config (Standard Schema): root (absolute or ~/...; default ~/.dsh/architecture-map),
 * python (optional absolute interpreter path for Python sources; default: DSH's bundled Python, then Homebrew).
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: '@ai4a/architecture-map',
    validate(input) {
      const value = input === undefined || input === null ? {} : input;
      if (typeof value !== 'object' || Array.isArray(value)) return { issues: [{ message: 'config must be an object' }] };
      const root = value.root === undefined ? DEFAULT_ROOT : value.root;
      if (typeof root !== 'string' || !(root.startsWith('/') || root === '~' || root.startsWith('~/'))) {
        return { issues: [{ message: 'root must be an absolute path or start with ~/', path: ['root'] }] };
      }
      const python = value.python === undefined || value.python === null || value.python === '' ? null : value.python;
      if (python !== null && (typeof python !== 'string' || !python.startsWith('/'))) {
        return { issues: [{ message: 'python must be an absolute path', path: ['python'] }] };
      }
      return { value: { root, python } };
    },
  },
};

function services(ctx) {
  const get = (name) => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };
  return { sessions: get('sessions'), workingDirectory: get('workingDirectory'), sessionQuery: get('sessionQuery'), workspaceRegistry: withWorkspacePaths(get('workspaceRegistry')) };
}

export function apply(ctx, config) {
  const resolved = Config['~standard'].validate(config);
  if (resolved.issues) throw new Error('architecture-map: ' + resolved.issues.map((i) => i.message).join('; '));
  // The file holds portable paths ("~/..."); the rest of the plugin uses this machine's absolute path.
  const effective = { ...resolved.value, ...expandSettings(readSettings()) };
  const store = createStore(expandHome(effective.root));
  const python = effective.python;
  const installation = createInstallationSettings({ root: store.root, python });
  const log = (message) => {
    try {
      if (ctx.logger && ctx.logger.warn) ctx.logger.warn(message);
    } catch {
      // logging is best effort
    }
  };
  const runtime = createRuntime({ root: store.root });
  const views = createViews({ root: store.root, runtime, log });
  const scheduler = createScheduler({ store, run: generateAndRender(views, python), log });
  const ai = createAiDiagrams({ root: store.root, runtime });
  const hostGet = (name) => {
    try {
      return typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    } catch {
      return undefined;
    }
  };
  const conversations = createSessionHost(hostGet, { log });
  // The slot's choice and, when following, the ai2e default are read again on every use.
  const model = createModelSettings({
    getLlm: () => hostGet('llm'),
    getGlobalModel: () => ctx.get?.('workbenchModelDefaults')?.read(),
  });
  // The timer lives exactly as long as the plugin: disposal (unload, reload, DSH quitting) clears it and aborts
  // in-flight generations; Cordis awaits the returned promise.
  ctx.effect(() => {
    scheduler.start();
    return () => scheduler.stop();
  }, 'architecture-map: schedule');

  ctx.inject(['tools'], (tctx) => {
    for (const definition of createTools({ services: () => services(ctx), store, ai, runtime })) {
      tctx.effect(() => tctx.tools.register(definition), 'architecture-map: ' + definition.name + ' tool');
    }
  });
  ctx.inject(['skills'], (sctx) => {
    sctx.effect(() => sctx.skills.register({
      name: 'architecture-map',
      description: '架构图：用户要求时由 AI 生成 ERD、数据流、时序、生命周期、工作流、时间线、瀑布图等，加入架构图视图（architecture_diagram_types / _save / _delete）',
      whenToUse: 'When the user asks for an ERD, data-flow, sequence, lifecycle, workflow, timeline, waterfall or an AI architecture / class diagram of a workspace project, or to delete or regenerate one.',
      source: 'runtime',
      content: SKILL_BODY,
    }), 'architecture-map: skill');
  });

  ctx.inject(['connection'], (cctx) => {
    // Exact Connection routes inherit browser auth, Host/Origin checks and its non-owner 403 fence.
    cctx.effect(() => cctx.connection.fetch.register({
      path: SETTINGS_ROUTE, methods: ['POST'], requestBody: 'buffered',
      fetch: (request) => handleSettingsRequest(installation, request, model),
    }), 'architecture-map: installation settings');
    cctx.effect(() => cctx.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: (request) => handleRequest({ services: () => services(ctx), store, scheduler, views, ai, conversations, model, log }, request),
    }), 'architecture-map: route');
  });
}

/** One generation: scan in a worker, then render the first page of each diagram so a stored graph opens at once. */
export function generateAndRender(views, python, generate = runInWorker) {
  return async (project, options = {}) => {
    const result = await generate({ path: project.path, title: project.title, python }, { signal: options.signal });
    const graph = { ...result, project: { key: project.key, path: project.path, title: project.title } };
    await views.prerender(project.key, graph, options.signal);
    return result;
  };
}

/** The route for the plugin's own conversations (settings slot 'diagram'), or why it cannot be used. */
async function resolveModel(deps) {
  return deps.model ? deps.model.resolve('diagram') : { ok: false, code: 'no-route', message: blockedMessage('no-route') };
}

function reply(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

function failure(status, code, message) {
  return reply(status, { ok: false, error: { code, message } });
}

/** Status for the client: in-memory admission decides "running" (a crash cannot leave a stale running flag). */
function publicStatus(status, running, schedule) {
  const s = status || {};
  return {
    running,
    lastAttemptAt: s.lastAttemptAt || null,
    lastSuccessAt: s.lastSuccessAt || null,
    generatedAt: s.generatedAt || null,
    lastTrigger: s.lastTrigger || null,
    lastError: s.lastError || null,
    schedule: schedule || { enabled: false, intervalMinutes: 60 },
  };
}

/**
 * Route handler. Every op takes sessionId (the view's Session) to resolve the current workspace.
 *   { op: 'projects', sessionId }                         -> { projects: [{ key, title, path, source, current, status }], currentKey, intervals, aiTypes }
 *   { op: 'graph', sessionId, key }                       -> { graph | null, views: [page], status }
 *   { op: 'view', sessionId, key, viewId }                -> { view: { id, html, level, omitted } | { id, error } }
 *   { op: 'status', sessionId, key }                      -> { status }
 *   { op: 'refresh', sessionId, key }                     -> { admission: 'started' | 'skipped', reason?, status }
 *   { op: 'schedule', sessionId, key, enabled, intervalMinutes } -> { status }
 *   { op: 'ai-view', sessionId, key, id }                 -> { view: { id, html, nodes, title, type } }
 *   { op: 'ai-delete', sessionId, key, id }               -> { deleted, ai }
 *   { op: 'ai-model', sessionId }                         -> { model: { ready, route, code?, message? } } (the model the plugin's conversations use)
 *   { op: 'ai-request', sessionId, key, type, note?, regenerate? } -> { sessionId } (a new conversation in the project, on the model chosen in the settings; 409 model/* when none is usable)
 * 'graph' and 'status' also return ai: the project's AI-generated diagrams (newest first, with stale = new commits since).
 */
export async function handleRequest(deps, request) {
  const type = (request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') return failure(415, 'bad-request', 'content type must be application/json');
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_REQUEST_BYTES) return failure(413, 'bad-request', 'request too large');
    body = JSON.parse(text || '{}');
  } catch {
    return failure(400, 'bad-request', 'body is not JSON');
  }
  if (!body || typeof body !== 'object') return failure(400, 'bad-request', 'body must be an object');
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
  try {
    if (body.op === 'ai-model') {
      const resolved = await resolveModel(deps);
      return reply(200, { ok: true, model: resolved.ok ? { ready: true, route: routeKey(resolved.route), level: resolved.route.reasoningEffort || null } : { ready: false, code: resolved.code, message: resolved.message, route: resolved.route ? routeKey(resolved.route) : null } });
    }
    const settings = await deps.store.readSettings();
    const { projects, currentKey } = await listProjects(deps.services(), settings, sessionId);
    const aiOf = async (project) => (deps.ai ? deps.ai.list(project) : []);
    const statusOf = async (key) => publicStatus(await deps.store.readStatus(key), deps.scheduler.isRunning(key), settings.projects[key] && settings.projects[key].schedule);
    if (body.op === 'projects') {
      const rows = [];
      for (const p of projects) rows.push({ ...p, current: p.key === currentKey, status: await statusOf(p.key) });
      return reply(200, { ok: true, projects: rows, currentKey, intervals: INTERVALS, aiTypes: AI_TYPES.map((type) => ({ type, ...TYPE_LABELS[type] })) });
    }
    if (!isProjectKey(body.key)) return failure(400, 'bad-request', 'invalid project key');
    const project = projects.find((p) => p.key === body.key);
    if (!project) return failure(404, 'project/not-found', '项目不在当前可见的工作区列表中');
    switch (body.op) {
      case 'graph': {
        const graph = await deps.store.readGraph(project.key);
        return reply(200, { ok: true, graph, views: graph ? deps.views.list(project.key, graph) : [], status: await statusOf(project.key), ai: await aiOf(project) });
      }
      case 'view': {
        if (!isViewId(body.viewId)) return failure(400, 'bad-request', 'invalid view id');
        const graph = await deps.store.readGraph(project.key);
        if (!graph) return failure(404, 'view/not-found', '还没有生成过架构图');
        try {
          const view = await deps.views.get(project.key, graph, body.viewId);
          if (!view) return failure(404, 'view/not-found', '该图页不存在，请刷新');
          return reply(200, { ok: true, view });
        } catch (error) {
          return reply(200, { ok: true, view: { id: body.viewId, error: { code: (error && error.code) || 'render/failed', message: String((error && error.message) || error).slice(0, 300) } } });
        }
      }
      case 'status':
        return reply(200, { ok: true, status: await statusOf(project.key), ai: await aiOf(project) });
      case 'ai-view': {
        if (!deps.ai || !isDiagramId(body.id)) return failure(400, 'bad-request', 'invalid diagram id');
        const view = await deps.ai.view(project, body.id);
        if (!view) return failure(404, 'view/not-found', '这张 AI 图已不存在');
        return reply(200, { ok: true, view });
      }
      case 'ai-delete': {
        if (!deps.ai || !isDiagramId(body.id)) return failure(400, 'bad-request', 'invalid diagram id');
        const deleted = await deps.ai.remove(project, body.id);
        return reply(200, { ok: true, deleted, ai: await aiOf(project) });
      }
      case 'ai-request': {
        if (!deps.ai || !deps.conversations) return failure(503, 'ai/unavailable', '当前环境不能开启对话');
        let previous = null;
        if (body.regenerate !== undefined && body.regenerate !== null) {
          if (!isDiagramId(body.regenerate)) return failure(400, 'bad-request', 'invalid diagram id');
          previous = await deps.ai.meta(project, body.regenerate);
          if (!previous) return failure(404, 'view/not-found', '这张 AI 图已不存在');
        }
        const type = previous ? previous.type : body.type;
        if (Object.prototype.hasOwnProperty.call(UNAVAILABLE_TYPES, type)) return failure(400, 'ai/type', UNAVAILABLE_TYPES[type]);
        if (!isAiType(type)) return failure(400, 'bad-request', 'unsupported diagram type');
        if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500)) return failure(400, 'bad-request', '说明最多 500 字');
        const message = requestMessage({ project, type, note: body.note, previous });
        // Without a usable route for the saved choice nothing is created and nothing is sent.
        const resolved = await resolveModel(deps);
        if (!resolved.ok) return failure(409, 'model/' + resolved.code, resolved.message);
        try {
          // Remembered before the message is sent, so a fast save in that conversation already finds the request.
          const { sessionId: created } = await deps.conversations.create({ cwd: project.path, title: message.title, route: resolved.route });
          await deps.ai.recordRequest(project, created, { type, request: message.request, replaces: previous ? previous.id : null });
          await deps.conversations.deliver(created, message.text);
          return reply(200, { ok: true, sessionId: created });
        } catch (error) {
          deps.log('architecture-map: ai request failed: ' + String(error && error.stack ? error.stack : error));
          return failure(502, (error && error.code) || 'session/failed', String((error && error.message) || error).slice(0, 300));
        }
      }
      case 'refresh': {
        const admission = deps.scheduler.trigger(project, 'manual');
        return reply(200, { ok: true, admission: admission.status, reason: admission.reason || null, status: await statusOf(project.key) });
      }
      case 'schedule': {
        if (typeof body.enabled !== 'boolean') return failure(400, 'bad-request', 'enabled must be a boolean');
        if (body.intervalMinutes !== undefined && !INTERVALS.includes(body.intervalMinutes)) return failure(400, 'bad-request', 'unsupported interval');
        await deps.store.setSchedule(project, { enabled: body.enabled, ...(body.intervalMinutes !== undefined ? { intervalMinutes: body.intervalMinutes } : {}) });
        const fresh = await deps.store.readSettings();
        return reply(200, { ok: true, status: publicStatus(await deps.store.readStatus(project.key), deps.scheduler.isRunning(project.key), fresh.projects[project.key].schedule) });
      }
      default:
        return failure(400, 'bad-request', 'unknown op');
    }
  } catch (error) {
    deps.log('architecture-map: request failed: ' + String(error && error.stack ? error.stack : error));
    return failure(500, 'internal', 'internal error');
  }
}