// One Archify render (or schema/layout validation) in a bounded child process: the Host's own executable (process.execPath; inside DSH this is the
// Electron binary, run as Node through ELECTRON_RUN_AS_NODE=1) runs archify/renderers/<kind>/render-<kind>.mjs on a
// JSON file in a private temporary directory (also its TMPDIR); validation runs archify/bin/archify.mjs validate the same way. Argument array, no shell, minimal environment, its own process group,
// a time limit (SIGTERM, then SIGKILL), a diagnostics cap and an output-size cap. The produced HTML must carry exactly
// the pinned viewer scripts (runtime/pin.cjs) and nothing else executable.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PIN } from './archify-runtime.js';

/** Diagram types with a renderer in the bundled runtime (explainer is not shipped: its explainer/*.mjs modules are absent). */
export const KINDS = new Set(['architecture', 'class', 'tree', 'erd', 'dataflow', 'sequence', 'lifecycle', 'workflow', 'timeline', 'waterfall']);
export const DEFAULT_TIMEOUT_MS = 60000;
export const MAX_INPUT_BYTES = 2 * 1024 * 1024;
export const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;
export const MAX_DIAGNOSTIC_BYTES = 256 * 1024;

export class RenderError extends Error {
  constructor(code, message, diagnostics) {
    super(message);
    this.code = code;
    if (diagnostics) this.diagnostics = diagnostics;
  }
}

export const scriptDigest = (text) => 'sha256-' + createHash('sha256').update(text).digest('base64');

/** Executable inline scripts must be exactly the pinned viewer scripts; JSON data blocks are allowed. */
export function verifyHtml(html, scripts = PIN.scripts) {
  if (typeof html !== 'string' || !html.includes('<head>') || !html.includes('</body>')) throw new RenderError('render/invalid-output', '架构图渲染结果格式无效');
  let executable = 0;
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/giu)) {
    if (/^\s+id="archify-(?:i18n|source-evidence)-data"\s+type="application\/json"\s*$/u.test(match[1])) {
      JSON.parse(match[2]);
      continue;
    }
    if (match[1].trim() || !scripts.includes(scriptDigest(match[2]))) throw new RenderError('render/invalid-output', '架构图渲染结果包含未知脚本');
    executable += 1;
  }
  if (executable !== scripts.length) throw new RenderError('render/invalid-output', '架构图交互脚本不完整');
  return html;
}

function aborted() {
  return new RenderError('render/aborted', '渲染已中止');
}

/**
 * @param {{ runtimeDir: string, kind: string, input: object, signal?: AbortSignal, timeoutMs?: number,
 *           maxOutputBytes?: number, executable?: string, launch?: typeof spawn, scripts?: string[] }} options
 * @returns {Promise<string>} verified HTML
 */
export async function renderArchify(options) {
  const { runtimeDir, kind, input, signal } = options;
  if (!KINDS.has(kind)) throw new RenderError('render/kind', '不支持的图类型');
  const text = JSON.stringify(input);
  if (Buffer.byteLength(text) > MAX_INPUT_BYTES) throw new RenderError('render/input-too-large', '架构图源超出大小限制');
  if (signal && signal.aborted) throw aborted();
  const dir = await mkdtemp(join(tmpdir(), 'architecture-map-render-'));
  try {
    const source = join(dir, 'input.json');
    const output = join(dir, 'diagram.html');
    await writeFile(source, text, { mode: 0o600, flag: 'wx' });
    const script = join(runtimeDir, 'archify', 'renderers', kind, 'render-' + kind + '.mjs');
    await run({ ...options, args: [script, source, output], cwd: dir });
    const maxOutput = options.maxOutputBytes || MAX_OUTPUT_BYTES;
    const info = await stat(output).catch(() => null);
    if (!info || !info.isFile()) throw new RenderError('render/no-output', '渲染器没有产出结果');
    if (info.size > maxOutput) throw new RenderError('render/output-too-large', '架构图渲染结果超出大小限制');
    const html = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(output));
    if (signal && signal.aborted) throw aborted();
    return verifyHtml(html, options.scripts);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Validate an Archify source with the runtime's own checks (`archify validate <type> input.json --json`: schema, then
 * the renderer's layout constraints), in the same bounded child process as a render.
 * @returns {Promise<{ ok: true } | { ok: false, stage: string, error: string, diagnostics: object[] }>}
 */
export async function validateArchify(options) {
  const { runtimeDir, kind, input, signal } = options;
  if (!KINDS.has(kind)) throw new RenderError('render/kind', '不支持的图类型');
  const text = JSON.stringify(input);
  if (Buffer.byteLength(text) > MAX_INPUT_BYTES) throw new RenderError('render/input-too-large', '架构图源超出大小限制');
  if (signal && signal.aborted) throw aborted();
  const dir = await mkdtemp(join(tmpdir(), 'architecture-map-validate-'));
  try {
    const source = join(dir, 'input.json');
    await writeFile(source, text, { mode: 0o600, flag: 'wx' });
    const script = join(runtimeDir, 'archify', 'bin', 'archify.mjs');
    let stdout;
    try {
      stdout = await run({ ...options, args: [script, 'validate', kind, source, '--json'], cwd: dir, acceptExit: [0, 1] });
    } catch (error) {
      if (error instanceof RenderError && error.code === 'render/rejected') return { ok: false, stage: 'validate', error: error.message, diagnostics: error.diagnostics || [] };
      throw error;
    }
    let report = null;
    try {
      report = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.lastIndexOf('}') + 1));
    } catch {
      report = null;
    }
    if (!report || typeof report.ok !== 'boolean') throw new RenderError('render/invalid-output', 'Archify 校验没有给出结果');
    if (report.ok) return { ok: true };
    const scrub = (value) => String(value || '').split(dir).join('<临时目录>');
    return {
      ok: false,
      stage: String(report.stage || 'validate'),
      error: scrub(report.error).slice(0, 4000),
      diagnostics: (Array.isArray(report.diagnostics) ? report.diagnostics : []).slice(0, 100).map((d) => JSON.parse(scrub(JSON.stringify(d)))),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Run the executable on `args` in `cwd`; resolves with its stdout text on an accepted exit code. */
function run({ executable = process.execPath, launch = spawn, args, cwd, signal, timeoutMs = DEFAULT_TIMEOUT_MS, acceptExit = [0] }) {
  return new Promise((resolve, reject) => {
    const grouped = process.platform !== 'win32';
    const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', ELECTRON_RUN_AS_NODE: '1', ARCHIFY_DIAGNOSTIC_FORMAT: 'json', NODE_OPTIONS: '', TMPDIR: cwd };
    let child;
    let failed = null;
    let hard = null;
    let bytes = 0;
    const chunks = [];
    const stdout = [];
    const kill = (sig) => {
      try {
        if (child && child.pid) {
          if (grouped) process.kill(-child.pid, sig);
          else child.kill(sig);
        }
      } catch (error) {
        if (error.code !== 'ESRCH' && !failed) failed = error;
      }
    };
    const stop = (error) => {
      if (!failed) failed = error;
      kill('SIGTERM');
      if (!hard) hard = setTimeout(() => kill('SIGKILL'), 1000);
    };
    const onAbort = () => stop(aborted());
    const timer = setTimeout(() => stop(new RenderError('render/timeout', '架构图渲染超时（超过 ' + Math.round(timeoutMs / 1000) + ' 秒）')), timeoutMs);
    const clean = () => {
      clearTimeout(timer);
      clearTimeout(hard);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    try {
      child = launch(executable, ['--max-old-space-size=512', ...args], { cwd, env, detached: grouped, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      clean();
      reject(new RenderError('render/spawn', '无法启动渲染进程：' + String(error && error.message || error).slice(0, 200)));
      return;
    }
    const collect = (chunk, out) => {
      bytes += chunk.length;
      if (bytes > MAX_DIAGNOSTIC_BYTES) {
        stop(new RenderError('render/diagnostics-too-large', '渲染诊断输出超出大小限制'));
        return;
      }
      chunks.push(chunk);
      if (out) stdout.push(chunk);
    };
    child.stdout.on('data', (chunk) => collect(chunk, true));
    child.stderr.on('data', (chunk) => collect(chunk, false));
    child.once('error', (error) => {
      if (!failed) failed = new RenderError('render/spawn', '无法启动渲染进程：' + String(error && error.message || error).slice(0, 200));
    });
    child.once('close', (code) => {
      clean();
      if (failed) return reject(failed);
      if (!acceptExit.includes(code)) {
        const text = Buffer.concat(chunks).toString('utf8').split(cwd).join('<临时目录>');
        let diagnostics = null;
        let message = text.trim();
        const start = text.indexOf('{"schemaVersion"');
        if (start >= 0) {
          try {
            const report = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1));
            diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics : [];
            message = String(report.error || message);
          } catch {
            // plain text diagnostics
          }
        }
        return reject(new RenderError('render/rejected', message.slice(0, 2000) || '架构图源无法渲染', diagnostics));
      }
      resolve(Buffer.concat(stdout).toString('utf8'));
    });
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    }
  });
}
