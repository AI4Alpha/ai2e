// Bounded, read-only capture of one project directory: no symbolic links followed, excluded and secret-bearing
// names never read, .gitignore respected, per-file and total size limits. Only source files have their text read.
import { lstat, opendir, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { LIMITS, excludedName, sourceLanguage } from './rules.js';
import { ignored, parseGitignore } from './gitignore.js';

export class CaptureError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Walk a project directory.
 * @param {string} directory - absolute project path
 * @param {{ limits?: typeof LIMITS, signal?: AbortSignal }} [options]
 * @returns {Promise<{ root: string, entries: { path: string, dir: boolean, size: number }[], sources: { path: string, lang: string, text: string, size: number }[],
 *   skipped: { path: string, reason: string }[], bytes: number, truncated: string[] }>}
 */
export async function captureProject(directory, options = {}) {
  const limits = { ...LIMITS, ...(options.limits || {}) };
  const signal = options.signal;
  if (typeof directory !== 'string' || !directory.startsWith('/') || directory.includes('\0')) throw new CaptureError('capture/invalid-root', '项目路径无效');
  let root;
  try {
    root = await realpath(directory);
    const info = await lstat(root);
    if (!info.isDirectory()) throw new Error('not a directory');
  } catch {
    throw new CaptureError('capture/missing-root', '项目目录不存在或无法访问');
  }
  const entries = [];
  const sources = [];
  const skipped = [];
  const truncated = new Set();
  const ignoreSets = [];
  let visited = 0;
  let bytes = 0;

  async function loadGitignore(dirAbs, rel) {
    try {
      const info = await lstat(join(dirAbs, '.gitignore'));
      if (!info.isFile() || info.size > 256 * 1024) return;
      ignoreSets.push(parseGitignore(await readFile(join(dirAbs, '.gitignore'), 'utf8'), rel));
    } catch {
      // no .gitignore here
    }
  }

  async function visit(dirAbs, rel, depth) {
    if (signal && signal.aborted) throw new CaptureError('capture/aborted', '生成已中止');
    if (depth > limits.depth) {
      truncated.add('depth');
      return;
    }
    await loadGitignore(dirAbs, rel);
    const names = [];
    let handle;
    try {
      handle = await opendir(dirAbs);
    } catch {
      if (depth === 0) throw new CaptureError('capture/unreadable-root', '项目目录无法读取（没有读取权限）');
      skipped.push({ path: rel || '.', reason: 'unreadable' });
      return;
    }
    for await (const dirent of handle) {
      if (++visited > limits.entries) {
        truncated.add('entries');
        break;
      }
      names.push(dirent.name);
    }
    names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const dirs = [];
    for (const name of names) {
      const childRel = rel ? rel + '/' + name : name;
      const childAbs = join(dirAbs, name);
      let info;
      try {
        info = await lstat(childAbs);
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) {
        if (!excludedName(name, false)) skipped.push({ path: childRel, reason: 'symlink' });
        continue;
      }
      const isDir = info.isDirectory();
      if (!isDir && !info.isFile()) continue;
      if (excludedName(name, isDir)) continue;
      if (ignored(ignoreSets, childRel, isDir)) continue;
      if (isDir) {
        entries.push({ path: childRel, dir: true, size: 0 });
        dirs.push([childAbs, childRel]);
        continue;
      }
      entries.push({ path: childRel, dir: false, size: info.size });
      const lang = sourceLanguage(childRel);
      if (!lang) continue;
      if (sources.length >= limits.sourceFiles) {
        truncated.add('sourceFiles');
        skipped.push({ path: childRel, reason: 'file-limit' });
        continue;
      }
      if (info.size > limits.fileBytes) {
        skipped.push({ path: childRel, reason: 'too-large' });
        continue;
      }
      if (bytes + info.size > limits.totalBytes) {
        truncated.add('totalBytes');
        skipped.push({ path: childRel, reason: 'byte-limit' });
        continue;
      }
      let text;
      try {
        const buffer = await readFile(childAbs);
        if (buffer.length > limits.fileBytes) {
          skipped.push({ path: childRel, reason: 'too-large' });
          continue;
        }
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch {
        skipped.push({ path: childRel, reason: 'not-utf8' });
        continue;
      }
      if (text.includes('\0')) {
        skipped.push({ path: childRel, reason: 'binary' });
        continue;
      }
      bytes += info.size;
      sources.push({ path: childRel, lang, text, size: info.size });
    }
    for (const [abs, r] of dirs) await visit(abs, r, depth + 1);
  }

  await visit(root, '', 0);
  return { root, entries, sources, skipped, bytes, truncated: [...truncated] };
}
