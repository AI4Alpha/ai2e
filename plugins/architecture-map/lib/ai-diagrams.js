// AI-generated diagrams of a project: diagrams an AI draws on the user's request (architecture_diagram_save), kept
// apart from the scanned diagrams and never touched by refresh or the schedule.
//   projects/<key>/ai/<id>/meta.json    { version, id, type, title, request, createdAt, git: { head, dirty }, sessionId, nodes, replaced }
//   projects/<key>/ai/<id>/source.json  the validated Archify source
//   projects/<key>/ai/<id>/view.json    the rendered page ({ id, level, omitted, html } as for scanned pages)
//   projects/<key>/ai-requests.json     generation requests opened from the view: { <sessionId>: { type, request, replaces, at } }
// A save validates the source with the runtime's own checks (archify validate, bounded child process), renders it with
// the same restricted renderer, checks every source reference (inside the project, an existing regular file, line in
// range), then publishes the directory atomically (staging directory + rename).
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isProjectKey } from './store.js';
import { AI_TYPES, TYPE_LABELS, UNAVAILABLE_TYPES, isAiType } from './ai-types.js';
import { excludedName } from './rules.js';
import { frameHtml } from './frame.js';
import { renderArchify, validateArchify, RenderError } from './render.js';
import { gitHead as readGitHead, gitState as readGitState, isStale } from './git.js';

export const AI_LIMITS = Object.freeze({
  sourceBytes: 256 * 1024, // Archify JSON as saved
  title: 120,
  request: 2000,
  note: 500,
  sources: 400, // source references per diagram
  perProject: 40, // AI diagrams kept per project
  lineCheckBytes: 8 * 1024 * 1024, // files larger than this are not scanned for the line count
  requests: 50, // remembered view-opened requests per project
});

const ID_RE = /^[0-9a-z]{16}$/;
const NODE_ID_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
export const isDiagramId = (value) => typeof value === 'string' && ID_RE.test(value);

/** Platform business-object id: 16 random characters from digits and lowercase letters. */
export function newDiagramId(random = randomBytes) {
  const bytes = random(32);
  let out = '';
  for (const b of bytes) {
    if (b >= 252) continue; // 252 = 7 * 36: keep the distribution uniform
    out += ALPHABET[b % 36];
    if (out.length === 16) return out;
  }
  return out.length === 16 ? out : newDiagramId(random);
}

export class AiDiagramError extends Error {
  /** @param {string} code @param {string} message @param {{ path?: string, message: string, fix?: string }[]} [errors] */
  constructor(code, message, errors) {
    super(message);
    this.code = code;
    this.errors = errors || [];
  }
}

/** Human-readable failure for a tool: summary line plus one line per error. */
export function formatAiError(error) {
  const lines = [String(error.message || error)];
  for (const e of (error.errors || []).slice(0, 60)) lines.push('- ' + (e.path ? e.path + ': ' : '') + e.message + (e.fix ? '（修正：' + e.fix + '）' : ''));
  if ((error.errors || []).length > 60) lines.push('- …另有 ' + (error.errors.length - 60) + ' 条');
  return lines.join('\n');
}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

/** Parse the diagram argument (object or JSON text) and complete the fields the Host owns. */
export function prepareSource(diagram, { type, title }) {
  let value = diagram;
  if (typeof value === 'string') {
    if (Buffer.byteLength(value) > AI_LIMITS.sourceBytes) throw new AiDiagramError('ai/too-large', 'Archify JSON 超过 ' + AI_LIMITS.sourceBytes / 1024 + ' KiB 上限');
    try {
      value = JSON.parse(value);
    } catch (error) {
      throw new AiDiagramError('ai/invalid-json', 'diagram 不是合法的 JSON：' + String(error.message).slice(0, 200));
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AiDiagramError('ai/invalid-json', 'diagram 必须是 Archify JSON 对象');
  const input = JSON.parse(JSON.stringify(value));
  if (input.diagram_type === undefined) input.diagram_type = type;
  if (input.diagram_type !== type) throw new AiDiagramError('ai/type-mismatch', 'diagram.diagram_type（' + String(input.diagram_type).slice(0, 40) + '）与 diagram_type（' + type + '）不一致');
  if (input.meta === undefined) input.meta = {};
  if (!input.meta || typeof input.meta !== 'object' || Array.isArray(input.meta)) throw new AiDiagramError('ai/invalid-json', 'diagram.meta 必须是对象');
  if (typeof input.meta.title !== 'string' || !input.meta.title.trim()) input.meta.title = title;
  // The page is written by the Host into its own directory; an authored output path has no meaning here.
  input.meta.output = 'diagram.html';
  if (input.meta.locale === undefined) input.meta.locale = 'zh-CN';
  const bytes = Buffer.byteLength(JSON.stringify(input));
  if (bytes > AI_LIMITS.sourceBytes) throw new AiDiagramError('ai/too-large', 'Archify JSON 超过 ' + AI_LIMITS.sourceBytes / 1024 + ' KiB 上限（' + Math.ceil(bytes / 1024) + ' KiB）');
  return { input, bytes };
}

/** A project-relative file path that stays inside the project (syntax only), normalized; null otherwise. */
export function safeRelativePath(path) {
  if (typeof path !== 'string' || !path || path.length > 1024 || path.includes('\0') || path.includes('\\')) return null;
  if (path.startsWith('/') || path.startsWith('~') || /^[a-zA-Z]:/.test(path)) return null;
  const parts = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') return null;
    parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}

/** Parse the sources argument: { nodeId: "path:line" | "path" | { path, line } } -> [{ id, path, line }] and format errors. */
export function parseSourceRefs(sources) {
  const refs = [];
  const errors = [];
  if (sources === undefined || sources === null) return { refs, errors };
  if (typeof sources !== 'object' || Array.isArray(sources)) return { refs, errors: [{ path: 'sources', message: '必须是对象：节点 id → "相对路径:行"' }] };
  const entries = Object.entries(sources);
  if (entries.length > AI_LIMITS.sources) errors.push({ path: 'sources', message: '最多 ' + AI_LIMITS.sources + ' 条源码引用（收到 ' + entries.length + ' 条）' });
  for (const [id, raw] of entries.slice(0, AI_LIMITS.sources)) {
    const where = 'sources.' + String(id).slice(0, 64);
    if (!NODE_ID_RE.test(id)) {
      errors.push({ path: where, message: '节点 id 格式无效' });
      continue;
    }
    let path;
    let line = 1;
    if (typeof raw === 'string') {
      const m = /^(.*?)(?::(\d+))?$/.exec(raw.trim());
      path = m[1];
      if (m[2] !== undefined) line = Number(m[2]);
    } else if (raw && typeof raw === 'object' && typeof raw.path === 'string') {
      path = raw.path;
      if (raw.line !== undefined) line = raw.line;
    } else {
      errors.push({ path: where, message: '应为 "相对路径:行" 或 { path, line }' });
      continue;
    }
    const rel = safeRelativePath(String(path).replace(/^\.\//, ''));
    if (!rel) {
      errors.push({ path: where, message: '只接受项目内的相对路径：' + String(path).slice(0, 200), fix: '用相对于项目根目录的路径，不要用绝对路径或 ..' });
      continue;
    }
    if (!Number.isInteger(line) || line < 1) {
      errors.push({ path: where, message: '行号必须是正整数' });
      continue;
    }
    refs.push({ id, path: rel, line });
  }
  return { refs, errors };
}

async function lineCount(file, size) {
  if (size > AI_LIMITS.lineCheckBytes) return Infinity;
  const bytes = await readFile(file);
  let n = 1;
  for (const b of bytes) if (b === 10) n += 1;
  return bytes.length && bytes[bytes.length - 1] === 10 ? n - 1 : n;
}

/** Check references against the project directory: inside it (after resolving links), a regular file, not a secret, line in range. */
export async function checkSourceRefs(projectPath, refs) {
  const errors = [];
  let root;
  try {
    root = await realpath(projectPath);
  } catch {
    return [{ path: 'sources', message: '项目目录无法访问' }];
  }
  for (const ref of refs) {
    const where = 'sources.' + ref.id;
    const parts = ref.path.split('/');
    if (parts.includes('.git') || excludedName(parts[parts.length - 1], false)) {
      errors.push({ path: where, message: '不能引用版本库元数据或可能含密钥的文件：' + ref.path });
      continue;
    }
    let real;
    try {
      real = await realpath(join(root, ref.path));
    } catch {
      errors.push({ path: where, message: '文件不存在：' + ref.path });
      continue;
    }
    if (!real.startsWith(root + '/')) {
      errors.push({ path: where, message: '路径解析后在项目之外：' + ref.path });
      continue;
    }
    const info = await stat(real).catch(() => null);
    if (!info || !info.isFile()) {
      errors.push({ path: where, message: '不是文件：' + ref.path });
      continue;
    }
    const lines = await lineCount(real, info.size).catch(() => Infinity);
    if (ref.line > lines) errors.push({ path: where, message: ref.path + ' 只有 ' + lines + ' 行，引用的是第 ' + ref.line + ' 行' });
  }
  return errors;
}

/** Node ids drawn in a rendered page (literal data-node-id attributes of the SVG). */
export function renderedNodeIds(html) {
  const ids = new Set();
  for (const hit of String(html).matchAll(/data-node-id="([a-zA-Z][a-zA-Z0-9_-]{0,63})"/g)) {
    ids.add(hit[1]);
    if (ids.size >= 5000) break;
  }
  return ids;
}

/** Labels of the identified elements of an Archify source (any object with an id and a label / name / title). */
export function elementLabels(input) {
  const labels = new Map();
  const walk = (value, depth) => {
    if (depth > 6 || labels.size >= 5000) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (typeof value.id === 'string' && NODE_ID_RE.test(value.id) && !labels.has(value.id)) {
      const label = [value.label, value.name, value.title].find((v) => typeof v === 'string' && v.trim());
      labels.set(value.id, label ? label.trim().slice(0, 200) : value.id);
    }
    for (const [key, child] of Object.entries(value)) if (key !== 'meta' && child && typeof child === 'object') walk(child, depth + 1);
  };
  walk(input, 0);
  return labels;
}

/** The node map of a page: Archify id -> { label, path?, line? } (drawn nodes only). */
export function nodeMap(drawn, labels, refs) {
  const nodes = {};
  for (const id of drawn) nodes[id] = { label: labels.get(id) || id };
  for (const ref of refs) if (nodes[ref.id]) Object.assign(nodes[ref.id], { path: ref.path, line: ref.line });
  return nodes;
}

/** Summary shown in the view and returned by the tools. */
export function summary(meta, currentHead) {
  return {
    id: meta.id,
    type: meta.type,
    name: (TYPE_LABELS[meta.type] || {}).name || meta.type,
    title: meta.title,
    request: meta.request || null,
    createdAt: meta.createdAt,
    head: meta.git ? meta.git.head : null,
    dirty: meta.git ? meta.git.dirty : null,
    sessionId: meta.sessionId || null,
    stale: isStale(meta.git && meta.git.head, currentHead),
    nodes: Object.keys(meta.nodes || {}).length,
    sources: Object.values(meta.nodes || {}).filter((n) => n.path).length,
  };
}

/**
 * The message that asks a conversation to generate a diagram (from the view's "让 AI 生成…" or "重新生成").
 * @param {{ project: { title: string, path: string }, type: string, note?: string, previous?: { id, title, type, request } }} options
 * @returns {{ text: string, request: string, title: string }}
 */
export function requestMessage({ project, type, note, previous }) {
  const name = (TYPE_LABELS[type] || {}).name || type;
  const cleanNote = text(note, AI_LIMITS.note);
  const request = previous ? (previous.request || previous.title) + (cleanNote ? '；补充：' + cleanNote : '') : cleanNote || '生成' + name;
  const lines = [];
  if (previous) {
    lines.push('请为项目「' + project.title + '」（' + project.path + '）重新生成 AI 图「' + previous.title + '」：' + name + '（Archify `' + type + '`）。');
    lines.push('原标题：' + previous.title);
    lines.push('原始请求：' + (previous.request || '（未记录，按原标题理解）'));
    if (cleanNote) lines.push('这次补充：' + cleanNote);
    lines.push('保存时传 replaces: "' + previous.id + '"，新图保存成功后旧图会被删除。');
  } else {
    lines.push('请为项目「' + project.title + '」（' + project.path + '）生成一张' + name + '（Archify `' + type + '`）。');
    lines.push('用户说明：' + (cleanNote || '（无，按项目代码选择最有代表性的内容）'));
  }
  lines.push('');
  lines.push('步骤：');
  lines.push('1. 调用 architecture_diagram_types（type: "' + type + '"）查看 schema 要点、README 与示例。');
  lines.push('2. 先阅读相关代码再画；图里只写能在代码中找到依据的内容。推断出的关系用该类型支持的虚线变体（如 dashed）表达，并在标签里标「推断」；没有虚线变体的类型只在标签或说明里标「推断」。');
  lines.push('3. 尽量给节点附源码引用（sources：节点 id → 项目内相对路径:行）。');
  lines.push('4. 用 architecture_diagram_save 保存：project "' + project.path + '"，diagram_type "' + type + '"，title' + (previous ? '（可沿用原标题）' : '') + '，request 填下面「原始请求」原文' + (previous ? '，replaces "' + previous.id + '"' : '') + '。校验失败会逐条返回错误，修正后重试。');
  lines.push('5. 保存成功后告诉用户：图在「架构图」视图的「AI 生成」一组。');
  lines.push('');
  lines.push('原始请求：' + request);
  return { text: lines.join('\n'), request: request.slice(0, AI_LIMITS.request), title: previous ? '重新生成「' + previous.title.slice(0, 40) + '」' : '生成' + name };
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error instanceof SyntaxError)) return null;
    throw error;
  }
}

async function writeAtomic(file, value) {
  const tmp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
  await writeFile(tmp, JSON.stringify(value));
  try {
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/**
 * @param {{ root: string, runtime: { get(): Promise<string> }, validate?: typeof validateArchify, render?: typeof renderArchify,
 *           gitState?: typeof readGitState, gitHead?: typeof readGitHead, now?: () => number, newId?: () => string, perProject?: number }} deps
 */
export function createAiDiagrams(deps) {
  const validate = deps.validate || validateArchify;
  const render = deps.render || renderArchify;
  const gitState = deps.gitState || readGitState;
  const gitHead = deps.gitHead || readGitHead;
  const now = deps.now || Date.now;
  const newId = deps.newId || newDiagramId;
  const perProject = deps.perProject || AI_LIMITS.perProject;
  const chains = new Map();
  const serial = (key, fn) => {
    const next = (chains.get(key) || Promise.resolve()).then(fn, fn);
    chains.set(key, next.catch(() => {}));
    return next;
  };
  const dirOf = (key) => {
    if (!isProjectKey(key)) throw new AiDiagramError('ai/project', 'invalid project key');
    return join(deps.root, 'projects', key, 'ai');
  };

  async function metas(key) {
    const dir = dirOf(key);
    let names = [];
    try {
      names = await readdir(dir);
    } catch {
      return [];
    }
    const out = [];
    for (const name of names) {
      if (!isDiagramId(name)) continue;
      const meta = await readJson(join(dir, name, 'meta.json'));
      if (meta && meta.id === name && isAiType(meta.type)) out.push(meta);
    }
    return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || a.id.localeCompare(b.id));
  }

  async function removeDir(key, id) {
    const dir = dirOf(key);
    const trash = join(dir, '.trash-' + id + '-' + randomBytes(4).toString('hex'));
    try {
      await rename(join(dir, id), trash);
    } catch (error) {
      if (error && error.code === 'ENOENT') return false;
      throw error;
    }
    await rm(trash, { recursive: true, force: true });
    return true;
  }

  async function readRequests(key) {
    const raw = await readJson(join(deps.root, 'projects', key, 'ai-requests.json'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  }

  const api = {
    /** Summaries newest first, with "may be out of date" against the project's current HEAD. */
    async list(project) {
      const all = await metas(project.key);
      const head = all.length ? await gitHead(project.path) : null;
      return all.map((m) => summary(m, head));
    },

    async meta(project, id) {
      if (!isDiagramId(id)) return null;
      const meta = await readJson(join(dirOf(project.key), id, 'meta.json'));
      return meta && meta.id === id ? meta : null;
    },

    /** The rendered page and its node map, or null. */
    async view(project, id) {
      const meta = await api.meta(project, id);
      if (!meta) return null;
      const record = await readJson(join(dirOf(project.key), id, 'view.json'));
      if (!record || typeof record.html !== 'string') return null;
      return { id: 'ai-' + id, level: 0, omitted: 0, html: record.html, nodes: meta.nodes || {}, title: meta.title, type: meta.type };
    },

    /** Delete one AI diagram (AI diagrams only: scanned diagrams live elsewhere and cannot be named here). */
    remove(project, id) {
      if (!isDiagramId(id)) return Promise.resolve(false);
      return serial(project.key, () => removeDir(project.key, id));
    },

    /** Remember a generation request opened from the view, so the saved diagram keeps the original request. */
    recordRequest(project, sessionId, request) {
      return serial(project.key, async () => {
        const all = await readRequests(project.key);
        all[sessionId] = { type: request.type, request: text(request.request, AI_LIMITS.request), replaces: isDiagramId(request.replaces) ? request.replaces : null, at: new Date(now()).toISOString() };
        const keep = Object.entries(all).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, AI_LIMITS.requests);
        await mkdir(join(deps.root, 'projects', project.key), { recursive: true });
        await writeAtomic(join(deps.root, 'projects', project.key, 'ai-requests.json'), Object.fromEntries(keep));
      });
    },

    /**
     * Validate, render and store one AI diagram.
     * @param {{ project: { key, path, title }, sessionId?: string|null, type: string, title: string, diagram: unknown,
     *           sources?: unknown, request?: string, replaces?: string, signal?: AbortSignal }} args
     */
    async save(args) {
      const { project } = args;
      if (Object.prototype.hasOwnProperty.call(UNAVAILABLE_TYPES, args.type)) throw new AiDiagramError('ai/type', args.type + ' 不可用：' + UNAVAILABLE_TYPES[args.type]);
      if (!isAiType(args.type)) throw new AiDiagramError('ai/type', '不支持的图类型：' + String(args.type).slice(0, 40) + '；可选 ' + AI_TYPES.join(', '));
      const title = text(args.title, 1000);
      if (!title) throw new AiDiagramError('ai/title', 'title 不能为空');
      if (title.length > AI_LIMITS.title) throw new AiDiagramError('ai/title', 'title 最多 ' + AI_LIMITS.title + ' 字');
      if (args.request !== undefined && args.request !== null && typeof args.request !== 'string') throw new AiDiagramError('ai/request', 'request 必须是字符串');
      if (typeof args.request === 'string' && args.request.length > AI_LIMITS.request) throw new AiDiagramError('ai/request', 'request 最多 ' + AI_LIMITS.request + ' 字');
      const pending = args.sessionId ? (await readRequests(project.key))[args.sessionId] : null;
      const replaces = args.replaces !== undefined && args.replaces !== null && args.replaces !== '' ? args.replaces : pending && pending.type === args.type ? pending.replaces : null;
      if (replaces !== null && !isDiagramId(replaces)) throw new AiDiagramError('ai/replaces', 'replaces 不是 AI 图 id');
      if (replaces && !(await api.meta(project, replaces))) throw new AiDiagramError('ai/replaces', '要替换的 AI 图不存在：' + replaces);
      const { input, bytes } = prepareSource(args.diagram, { type: args.type, title });
      const parsed = parseSourceRefs(args.sources);
      if (parsed.errors.length) throw new AiDiagramError('ai/sources', '源码引用有 ' + parsed.errors.length + ' 处问题', parsed.errors);
      const existing = await metas(project.key);
      if (existing.filter((m) => m.id !== replaces).length >= perProject) throw new AiDiagramError('ai/limit', '该项目已有 ' + existing.length + ' 张 AI 图（上限 ' + perProject + '），请先删除不需要的图');

      const runtimeDir = await deps.runtime.get();
      const report = await validate({ runtimeDir, kind: args.type, input, signal: args.signal });
      if (!report.ok) {
        const errors = (report.diagnostics || []).map((d) => ({ path: d.subject && d.subject.path ? d.subject.path : '', message: String(d.message || d.code).slice(0, 400), fix: Array.isArray(d.supportedFixes) && d.supportedFixes.length ? d.supportedFixes.join('；').slice(0, 200) : undefined }));
        if (!errors.length) errors.push({ message: String(report.error || '校验失败').slice(0, 2000) });
        throw new AiDiagramError('ai/invalid', 'Archify 校验未通过（' + (report.stage || 'validate') + '），共 ' + errors.length + ' 处', errors);
      }
      let html;
      try {
        html = await render({ runtimeDir, kind: args.type, input, signal: args.signal });
      } catch (error) {
        if (error instanceof RenderError && error.code === 'render/rejected') {
          const errors = (error.diagnostics || []).map((d) => ({ path: d.subject && d.subject.path ? d.subject.path : '', message: String(d.message || d.code).slice(0, 400) }));
          throw new AiDiagramError('ai/invalid', 'Archify 渲染被拒绝：' + String(error.message).slice(0, 600), errors);
        }
        throw error;
      }
      const drawn = renderedNodeIds(html);
      const refErrors = [];
      for (const ref of parsed.refs) if (!drawn.has(ref.id)) refErrors.push({ path: 'sources.' + ref.id, message: '图中没有这个节点 id', fix: '可引用的 id：' + [...drawn].slice(0, 40).join(', ') });
      refErrors.push(...(await checkSourceRefs(project.path, parsed.refs.filter((r) => drawn.has(r.id)))));
      if (refErrors.length) throw new AiDiagramError('ai/sources', '源码引用有 ' + refErrors.length + ' 处问题', refErrors);
      const framed = frameHtml(html);
      const git = await gitState(project.path).catch(() => ({ head: null, dirty: null }));
      const request = pending && pending.request ? pending.request : text(args.request, AI_LIMITS.request) || null;

      return serial(project.key, async () => {
        const all = await metas(project.key);
        if (all.filter((m) => m.id !== replaces).length >= perProject) throw new AiDiagramError('ai/limit', '该项目的 AI 图已达上限 ' + perProject + ' 张');
        let id = newId();
        while (all.some((m) => m.id === id)) id = newId();
        const meta = {
          version: 1,
          id,
          type: args.type,
          title,
          request,
          createdAt: new Date(now()).toISOString(),
          git: { head: git.head, dirty: git.dirty },
          sessionId: typeof args.sessionId === 'string' && args.sessionId ? args.sessionId.slice(0, 200) : null,
          nodes: nodeMap(drawn, elementLabels(input), parsed.refs),
          sourceBytes: bytes,
          ...(replaces ? { replaced: replaces } : {}),
        };
        const dir = dirOf(project.key);
        await mkdir(dir, { recursive: true });
        const staging = join(dir, '.staging-' + id + '-' + randomBytes(4).toString('hex'));
        try {
          await mkdir(staging);
          await writeFile(join(staging, 'source.json'), JSON.stringify(input));
          await writeFile(join(staging, 'view.json'), JSON.stringify({ html: framed }));
          await writeFile(join(staging, 'meta.json'), JSON.stringify(meta, null, 2));
          await rename(staging, join(dir, id));
        } catch (error) {
          await rm(staging, { recursive: true, force: true });
          throw error;
        }
        if (replaces) await removeDir(project.key, replaces);
        return { ...summary(meta, git.head), replaced: replaces || null };
      });
    },
  };
  return api;
}
