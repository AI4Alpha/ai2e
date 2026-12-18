// One generation: capture -> analysis -> three diagrams. No side effects: storing the result is the caller's job.
import { captureProject } from './capture.js';
import { analyzeProject } from './analyze.js';
import { architectureDiagram, classDiagram, treeDiagram } from './diagrams.js';
import { LIMITS } from './rules.js';

export const SCHEMA = 'architecture-map@1';

/**
 * @param {{ path: string, title: string, python?: string|null, limits?: Partial<typeof LIMITS>, now?: () => number }} input
 * @returns {Promise<object>} the stored result shape
 */
export async function generate(input) {
  const limits = { ...LIMITS, ...(input.limits || {}) };
  const now = input.now || Date.now;
  const started = now();
  const capture = await captureProject(input.path, { limits });
  const analysis = await analyzeProject(capture, { python: input.python || null });
  const title = input.title || capture.root.slice(capture.root.lastIndexOf('/') + 1);
  const diagrams = [treeDiagram(capture, analysis, title, limits), architectureDiagram(capture, analysis, title, limits), classDiagram(analysis, limits)];
  let invalid = 0;
  const langs = {};
  for (const f of analysis.files.values()) {
    if (f.status === 'invalid') invalid += 1;
    langs[f.lang] = (langs[f.lang] || 0) + 1;
  }
  const skipped = {};
  for (const s of capture.skipped) skipped[s.reason] = (skipped[s.reason] || 0) + 1;
  return {
    schema: SCHEMA,
    generatedAt: new Date(now()).toISOString(),
    durationMs: now() - started,
    stats: {
      entries: capture.entries.length,
      files: capture.entries.filter((e) => !e.dir).length,
      sources: analysis.files.size,
      invalid,
      bytes: capture.bytes,
      langs,
      skipped,
    },
    truncated: [...new Set(capture.truncated.concat(...diagrams.map((d) => d.truncated)))],
    notes: analysis.notes,
    diagrams: diagrams.map((d) => ({ ...d, counts: { nodes: d.nodes.length, edges: d.edges.length } })),
  };
}
