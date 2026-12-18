// Code version of a project for AI-generated diagrams: the git HEAD commit and whether the working tree has
// uncommitted changes. Read-only git commands with argument arrays, no shell, a time limit and an output cap.
import { execFile } from 'node:child_process';

const TIMEOUT_MS = 10000;
const HEAD_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

function git(cwd, args, maxBuffer, runner) {
  return new Promise((resolve) => {
    runner('git', ['-C', cwd, ...args], { timeout: TIMEOUT_MS, maxBuffer, env: { PATH: '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin', LANG: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }, windowsHide: true }, (error, stdout) => {
      if (error) resolve({ ok: false, overflow: error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stdout: '' });
      else resolve({ ok: true, stdout: String(stdout) });
    });
  });
}

/**
 * { head, dirty } of the project's repository; head is null outside a git repository (or when git is unavailable),
 * dirty is null when it could not be determined.
 * @param {string} path project directory
 */
export async function gitState(path, { runner = execFile } = {}) {
  const head = await git(path, ['rev-parse', '--verify', '--quiet', 'HEAD'], 4096, runner);
  const sha = head.ok ? head.stdout.trim() : '';
  if (!HEAD_RE.test(sha)) return { head: null, dirty: null };
  const status = await git(path, ['status', '--porcelain=v1', '--untracked-files=normal'], 256 * 1024, runner);
  // A status listing larger than the cap means there are (many) changes.
  const dirty = status.ok ? status.stdout.trim() !== '' : status.overflow ? true : null;
  return { head: sha, dirty };
}

/** Current HEAD only (cheap; used to mark AI diagrams generated at an older commit). */
export async function gitHead(path, { runner = execFile } = {}) {
  const head = await git(path, ['rev-parse', '--verify', '--quiet', 'HEAD'], 4096, runner);
  const sha = head.ok ? head.stdout.trim() : '';
  return HEAD_RE.test(sha) ? sha : null;
}

/** An AI diagram may be out of date when the project has a different HEAD than when it was generated. */
export function isStale(diagramHead, currentHead) {
  return typeof diagramHead === 'string' && typeof currentHead === 'string' && diagramHead !== currentHead;
}
