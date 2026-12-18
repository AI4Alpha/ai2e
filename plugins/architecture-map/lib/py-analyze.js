// Python facts through the standard-library ast module in a child Python process (lib/py_extract.py).
// Argument array, no shell, a timeout and an output cap. Project code is parsed, never imported or run.
import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./py_extract.py', import.meta.url));
const TIMEOUT_MS = 60000;
const MAX_OUTPUT = 64 * 1024 * 1024;

/**
 * Interpreter candidates in order: an explicit config value, the Python shipped with the DSH desktop runtime, then
 * common package-manager locations. /usr/bin/python3 is probed last and only off macOS: there, without the command line
 * tools, it is a stub that opens an installer dialog.
 */
export function pythonCandidates(configured, platform = process.platform) {
  const list = [];
  if (configured) list.push(configured);
  const runtime = homedir() + '/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/';
  list.push(runtime + 'python3', runtime + 'python', '/opt/homebrew/bin/python3', '/usr/local/bin/python3');
  if (platform !== 'darwin') list.push('/usr/bin/python3');
  return list;
}

export async function findPython(configured) {
  for (const candidate of pythonCandidates(configured)) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // next candidate
    }
  }
  return null;
}

/**
 * Analyze Python sources.
 * @param {{ path: string, text: string }[]} files
 * @param {{ python?: string|null, signal?: AbortSignal }} [options]
 * @returns {Promise<{ ok: true, files: Record<string, object> } | { ok: false, reason: string }>}
 */
export async function analyzePython(files, options = {}) {
  if (!files.length) return { ok: true, files: {} };
  const python = await findPython(options.python);
  if (!python) return { ok: false, reason: 'no-python' };
  const input = JSON.stringify({ files: files.map((f) => ({ path: f.path, text: f.text })) });
  return new Promise((resolve) => {
    const child = execFile(python, ['-I', '-S', '-B', SCRIPT], {
      timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, encoding: 'utf8', windowsHide: true, signal: options.signal,
      env: { PATH: '/usr/bin:/bin', PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' },
    }, (error, stdout) => {
      if (error) {
        resolve({ ok: false, reason: error.killed ? 'timeout' : 'python-failed' });
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        resolve({ ok: true, files: parsed.files || {} });
      } catch {
        resolve({ ok: false, reason: 'python-output' });
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
