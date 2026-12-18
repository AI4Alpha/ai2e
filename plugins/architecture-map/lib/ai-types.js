// Diagram types an AI may generate on request (architecture_diagram_types / architecture_diagram_save). The schema
// points, README and example of each type are read from the bundled, digest-verified Archify runtime
// (archify/schemas/*.schema.json, archify/renderers/<type>/README.md, archify/examples/*.<type>.json), never copied.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** Types generated only on request. architecture and class here are AI versions, stored apart from the scanned ones. */
export const AI_TYPES = Object.freeze(['erd', 'dataflow', 'sequence', 'lifecycle', 'workflow', 'timeline', 'waterfall', 'architecture', 'class']);
/** Types Archify describes but the bundled runtime cannot render, with the reason. */
export const UNAVAILABLE_TYPES = Object.freeze({ explainer: '打包的 Archify 运行时不含 explainer 渲染所需的 explainer/prepare.mjs、render.mjs，无法渲染' });

/** Readable names and one-line purposes (product labels; the schema itself comes from the runtime). */
export const TYPE_LABELS = Object.freeze({
  erd: { name: '实体关系图', purpose: '数据表或实体、字段，以及它们之间的外键/引用关系与基数。' },
  dataflow: { name: '数据流图', purpose: '数据从来源经过各处理阶段流向存储或消费方的路径。' },
  sequence: { name: '时序图', purpose: '一次请求或操作中，各参与者之间按先后顺序的调用与返回。' },
  lifecycle: { name: '生命周期图', purpose: '一个对象（任务、订单、会话等）的状态与状态之间的转换条件。' },
  workflow: { name: '工作流图', purpose: '按泳道和阶段组织的步骤、分支、交接与异步回调。' },
  timeline: { name: '时间线', purpose: '按发生时间排列的事件（发布、事故、迁移等），可分泳道。' },
  waterfall: { name: '瀑布图', purpose: '一次执行中各步骤（span）的起止时间、嵌套与耗时。' },
  architecture: { name: '架构图（AI）', purpose: '按职责组织的组件、边界与连接；与扫描生成的模块依赖图分开存放。' },
  class: { name: '类图（AI）', purpose: '选定范围内的类型、成员与继承/实现/依赖关系；与扫描生成的类图分开存放。' },
  explainer: { name: '解释图', purpose: '图文混排的解释页。' },
});

export const isAiType = (value) => typeof value === 'string' && AI_TYPES.includes(value);

const README_MAX = 18000;

function resolver(schema, common) {
  return (node) => {
    let n = node;
    for (let i = 0; i < 4 && n && typeof n.$ref === 'string'; i += 1) {
      const m = /^(common\.schema\.json)?#\/\$defs\/([A-Za-z0-9_]+)$/.exec(n.$ref);
      if (!m) break;
      n = ((m[1] ? common : schema).$defs || {})[m[2]];
    }
    return n || {};
  };
}

function typeOf(node, resolve) {
  const n = resolve(node);
  if (n.const !== undefined) return JSON.stringify(n.const);
  if (Array.isArray(n.enum)) return n.enum.map((v) => JSON.stringify(v)).join(' | ');
  if (n.type) return Array.isArray(n.type) ? n.type.join(' | ') : n.type;
  if (n.oneOf || n.anyOf) return (n.oneOf || n.anyOf).map((x) => typeOf(x, resolve)).join(' | ');
  if (n.properties) return 'object';
  return 'any';
}

/** Fields of one object schema: { name: 'type [required] — description' }. */
function fields(node, resolve, depth) {
  const n = resolve(node);
  const required = new Set(n.required || []);
  const out = {};
  for (const [name, raw] of Object.entries(n.properties || {})) {
    if (name === 'views') continue; // retired guided views: accepted by the schemas, ignored by the renderers
    const p = resolve(raw);
    let text = typeOf(p, resolve) + (required.has(name) ? ' (required)' : '');
    if (p.pattern) text += ' pattern ' + p.pattern;
    if (p.minItems) text += ' minItems ' + p.minItems;
    if (p.description) text += ' — ' + String(p.description).slice(0, 200);
    if (depth > 0 && p.type === 'array' && p.items) {
      const item = resolve(p.items);
      if (item.properties) out[name] = { summary: text, items: fields(item, resolve, depth - 1) };
      else out[name] = 'array of ' + typeOf(item, resolve) + (required.has(name) ? ' (required)' : '');
      continue;
    }
    if (depth > 0 && p.properties && name !== 'meta') {
      out[name] = { summary: text, fields: fields(p, resolve, depth - 1) };
      continue;
    }
    out[name] = text;
  }
  return out;
}

/** Schema points of one type, derived from the bundled schema. */
export function schemaPoints(schema, common) {
  const resolve = resolver(schema, common);
  const meta = resolve(schema.properties && schema.properties.meta);
  return {
    schema_version: resolve(schema.properties && schema.properties.schema_version).const ?? resolve(schema.properties && schema.properties.schema_version).enum ?? null,
    required: schema.required || [],
    meta: { required: meta.required || [], fields: fields(meta, resolve, 0) },
    fields: Object.fromEntries(Object.entries(fields(schema, resolve, 2)).filter(([k]) => !['schema_version', 'diagram_type', 'meta'].includes(k))),
    idPattern: resolve((common.$defs || {}).id).pattern || null,
  };
}

async function readJson(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}

/**
 * Describe the types: without `type`, a short list; with `type`, its schema points, renderer README and bundled example.
 * @param {string} runtimeDir verified runtime directory (contains archify/)
 */
export async function describeTypes(runtimeDir, type) {
  const archify = join(runtimeDir, 'archify');
  const common = await readJson(join(archify, 'schemas', 'common.schema.json'));
  const one = async (t) => {
    const schema = await readJson(join(archify, 'schemas', t + '.schema.json'));
    return { type: t, ...TYPE_LABELS[t], points: schemaPoints(schema, common), schemaTitle: schema.title || null };
  };
  if (type === undefined || type === null || type === '') {
    const types = [];
    for (const t of AI_TYPES) {
      const d = await one(t);
      types.push({ type: t, name: d.name, purpose: d.purpose, schema_version: d.points.schema_version, required: d.points.required.filter((k) => !['schema_version', 'diagram_type', 'meta'].includes(k)), metaRequired: d.points.meta.required });
    }
    return { types, unavailable: Object.entries(UNAVAILABLE_TYPES).map(([t, reason]) => ({ type: t, name: TYPE_LABELS[t].name, reason })) };
  }
  if (Object.prototype.hasOwnProperty.call(UNAVAILABLE_TYPES, type)) throw Object.assign(new Error(type + ' 不可用：' + UNAVAILABLE_TYPES[type]), { code: 'ai/type' });
  if (!isAiType(type)) throw Object.assign(new Error('不支持的图类型：' + String(type).slice(0, 40) + '；可选 ' + AI_TYPES.join(', ')), { code: 'ai/type' });
  const detail = await one(type);
  let readme = null;
  try {
    readme = (await readFile(join(archify, 'renderers', type, 'README.md'), 'utf8')).slice(0, README_MAX);
  } catch {
    readme = null;
  }
  let example = null;
  try {
    const name = (await readdir(join(archify, 'examples'))).find((f) => f.endsWith('.' + type + '.json'));
    if (name) {
      example = await readJson(join(archify, 'examples', name));
      if (example && example.meta) delete example.meta.views;
    }
  } catch {
    example = null;
  }
  return { ...detail, readme, example };
}
