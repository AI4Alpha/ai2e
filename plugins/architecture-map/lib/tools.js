// AI tools of the architecture map: AI-generated diagrams drawn only when the user asks for one.
//   architecture_diagram_types  types, purposes and schema points (from the bundled runtime); saved AI diagrams
//   architecture_diagram_save   validate (archify validate) + render (restricted child) + store one diagram
//   architecture_diagram_delete delete one AI diagram (scanned diagrams cannot be named)
// The project is one the plugin already knows (session working directory, DSH workspaces, scheduled projects);
// default: the calling conversation's working directory.
import { listProjects } from './projects.js';
import { AI_TYPES, describeTypes } from './ai-types.js';
import { AiDiagramError, formatAiError } from './ai-diagrams.js';

const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }];
const OUTPUT = { schema: { type: 'object', additionalProperties: true }, render };

export const TOOL_NAMES = Object.freeze(['architecture_diagram_types', 'architecture_diagram_save', 'architecture_diagram_delete']);

const RULES = 'Generate only when the user asks for a diagram; never on your own initiative, on a schedule, or as a side effect of other work. ' +
  'Read the relevant code first, then draw. Put only what the code supports into the diagram; draw inferred relations with the type\'s dashed variant where it has one and mark their labels 推断 (otherwise mark 推断 in the label or note). ' +
  'Attach source references (sources: node id -> project-relative path:line) to as many nodes as possible.';

export const SKILL_BODY = [
  '# Architecture map: AI-generated diagrams',
  '',
  'The 架构图 view (conversation header) shows three diagrams scanned from the project automatically (directory tree, architecture, classes) and a separate group 「AI 生成」 of diagrams an AI drew on request. The bundled Archify 3.2.0 can draw: ' + AI_TYPES.join(', ') + ' (architecture and class here are AI versions, stored apart from the scanned ones). explainer is not available in the bundled runtime.',
  '',
  '## When',
  '- Only when the user asks for such a diagram (in chat, or through 「让 AI 生成…」 / 「重新生成」 in the view, which opens a conversation with the request). Never generate on your own, on a schedule, or while refreshing the scanned diagrams.',
  '',
  '## How',
  '1. `architecture_diagram_types` (type) — purpose, schema points, the renderer README and a bundled example for that type, plus the AI diagrams already saved in the project.',
  '2. Read the code the diagram is about. Every element must have support in the code; inferred relations use the dashed variant of the type where available and carry 推断 in the label; do not invent components, tables, calls, states or timings. timeline/waterfall: meta.evidence is "illustrative" unless the times come from real logs or traces.',
  '3. `architecture_diagram_save` (project, diagram_type, title, diagram = Archify JSON, sources, request = the user\'s words, replaces when regenerating). The Host fills meta.output, meta.locale (zh-CN) and meta.title when absent; do not use Archify\'s own `sources` fields — give references in the `sources` argument (node id -> "path:line", project-relative, the file must exist). Schema or layout errors come back one per line: fix them and save again.',
  '4. Tell the user the diagram is in the 架构图 view, group 「AI 生成」. A diagram is marked 「可能过时」 after the project gets a new commit.',
  '- `architecture_diagram_delete` (id) deletes an AI diagram; scanned diagrams cannot be deleted.',
  '',
  '## Rules',
  '- Do not write into ~/.dsh/architecture-map with shell or file tools; only these tools change AI diagrams.',
  '- Keep labels short (the renderer rejects layouts whose labels do not fit); write labels in Chinese unless the code identifiers are the point.',
].join('\n');

/** Resolve the project argument (key, absolute path or title) among the projects this conversation may see. */
export async function resolveProject(services, settings, sessionId, value) {
  const { projects, currentKey } = await listProjects(services, settings, sessionId);
  const known = () => projects.map((p) => p.title + '（' + p.path + '）').join('；') || '（无）';
  if (value === undefined || value === null || value === '') {
    const current = projects.find((p) => p.key === currentKey);
    if (!current) throw new AiDiagramError('ai/project', '当前对话没有工作区目录，请用 project 指定项目；可选：' + known());
    return current;
  }
  if (typeof value !== 'string' || value.length > 1024) throw new AiDiagramError('ai/project', 'project 必须是项目路径、标题或 key');
  const v = value.trim().replace(/\/+$/, '');
  const exact = projects.find((p) => p.key === v || p.path === v);
  if (exact) return exact;
  const byTitle = projects.filter((p) => p.title === v);
  if (byTitle.length === 1) return byTitle[0];
  if (byTitle.length > 1) throw new AiDiagramError('ai/project', '有多个项目叫「' + v + '」，请用路径指定：' + byTitle.map((p) => p.path).join('；'));
  throw new AiDiagramError('ai/project', '项目不在插件已知的工作区中：' + v.slice(0, 200) + '；可选：' + known());
}

function sessionOf(exec) {
  const id = exec && exec.agent && exec.agent.id;
  return id === undefined || id === null ? null : String(id);
}

function failure(error) {
  if (error instanceof AiDiagramError) return new Error(formatAiError(error));
  if (error && error.code && String(error.code).startsWith('render/')) return new Error('渲染失败：' + String(error.message).slice(0, 600));
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * @param {{ services: () => object, store: { readSettings(): Promise<object> }, ai: ReturnType<import('./ai-diagrams.js').createAiDiagrams>, runtime: { get(): Promise<string> } }} deps
 */
export function createTools(deps) {
  const project = async (exec, value) => resolveProject(deps.services(), await deps.store.readSettings(), sessionOf(exec), value);
  const projectProp = { type: 'string', description: 'Project: absolute path or title of a workspace project the architecture map knows. Default: this conversation\'s working directory.' };
  return [
    {
      name: 'architecture_diagram_types',
      description: 'Architecture map: list the diagram types an AI may generate on the user\'s request (ERD, data flow, sequence, lifecycle, workflow, timeline, waterfall, and AI versions of architecture / class), with a one-line purpose and schema points read from the bundled Archify runtime. With type: that type\'s schema points, renderer README and a bundled example. Also returns the AI diagrams already saved in the project. ' + RULES,
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: [...AI_TYPES, 'explainer'], description: 'One type for details (schema points, README, example). Omit for the list.' },
          project: projectProp,
        },
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args, exec) {
        try {
          const a = args || {};
          const dir = await deps.runtime.get();
          const types = await describeTypes(dir, a.type);
          let saved = null;
          let target = null;
          try {
            target = await project(exec, a.project);
            saved = await deps.ai.list(target);
          } catch (error) {
            if (a.project) throw error;
          }
          return { ...types, project: target ? { title: target.title, path: target.path } : null, saved };
        } catch (error) {
          throw failure(error);
        }
      },
    },
    {
      name: 'architecture_diagram_save',
      description: 'Architecture map: save one AI-generated diagram into the project\'s 架构图 view (group 「AI 生成」, kept apart from the scanned diagrams; refresh and the schedule never touch it). The Host validates the Archify JSON with the bundled runtime (schema and layout checks; errors come back one per line to fix and retry), renders it in the restricted renderer, checks every source reference (project-relative path, existing file, line in range) and records the type, title, time, git HEAD, uncommitted changes and this conversation. Limits: 256 KiB JSON, 400 references, 40 AI diagrams per project. ' + RULES,
      parameters: {
        type: 'object',
        properties: {
          project: projectProp,
          diagram_type: { type: 'string', enum: AI_TYPES, description: 'Archify diagram type.' },
          title: { type: 'string', description: 'Title shown in the view (Chinese, at most 120 characters).' },
          diagram: { type: 'object', description: 'Archify JSON for diagram_type (schema_version, diagram_type, meta, and the arrays the schema requires; see architecture_diagram_types). meta.output / meta.locale are filled by the Host.', additionalProperties: true },
          sources: { type: 'object', description: 'Source references: { "<node id>": "<project-relative path>:<line>" }. Node ids must be drawn in the diagram; files must exist inside the project.', additionalProperties: { type: 'string' } },
          request: { type: 'string', description: 'The user\'s request in their own words (kept for 「重新生成」).' },
          replaces: { type: 'string', description: 'When regenerating: id of the AI diagram this one replaces (deleted after the new one is saved).' },
        },
        required: ['diagram_type', 'title', 'diagram'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args, exec) {
        try {
          const a = args || {};
          const target = await project(exec, a.project);
          const saved = await deps.ai.save({ project: target, sessionId: sessionOf(exec), type: a.diagram_type, title: a.title, diagram: a.diagram, sources: a.sources, request: a.request, replaces: a.replaces, signal: exec && exec.signal });
          return { saved: true, project: { title: target.title, path: target.path }, diagram: saved, where: '架构图视图（会话顶部「架构图」）→ 项目「' + target.title + '」→「AI 生成」组 →「' + saved.title + '」' };
        } catch (error) {
          throw failure(error);
        }
      },
    },
    {
      name: 'architecture_diagram_delete',
      description: 'Architecture map: delete one AI-generated diagram of the project (only AI diagrams; the scanned directory tree, architecture and class diagrams cannot be deleted). Use the id from architecture_diagram_types (saved) or architecture_diagram_save. Only when the user asks.',
      parameters: {
        type: 'object',
        properties: { project: projectProp, id: { type: 'string', description: 'AI diagram id (16 lowercase letters/digits).' } },
        required: ['id'],
        additionalProperties: false,
      },
      output: OUTPUT,
      async execute(args, exec) {
        try {
          const a = args || {};
          const target = await project(exec, a.project);
          const meta = await deps.ai.meta(target, a.id);
          if (!meta) throw new AiDiagramError('ai/not-found', '该项目没有这张 AI 图：' + String(a.id).slice(0, 40) + '（自动生成的图不能删除）');
          await deps.ai.remove(target, a.id);
          return { deleted: true, id: meta.id, title: meta.title, type: meta.type };
        } catch (error) {
          throw failure(error);
        }
      },
    },
  ];
}
