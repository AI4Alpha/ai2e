// Portable paths for settings that are saved and may be synced to another machine: a path under the user's home directory is
// stored as "~/Project/repo" and expanded again on each machine, so "/Users/alice/Project/repo" and "/home/bob/Project/repo" are one setting.
// ES module without imports (copied byte-for-byte into plugins' lib/home-path.js; ui-kit/test/home-path.test.mjs keeps the copies identical);
// the home directory is always passed in (os.homedir()), so it is testable and never read from the environment here.
//
// Accepted input (trimmed, no control characters, no ".." segments):
//   "~", "~/Project/repo"   relative to home
//   "Project/repo"          relative to home as well (a plain relative path means "under home", never "under the process cwd")
//   "/abs/path"             absolute, kept absolute unless it is inside home
// POSIX separators; a Windows drive path ("C:\\x") is treated as absolute and left as it is.

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/;
const BAD = /[\u0000-\u001f\u007f]/;

function cleanSegments(text) {
  const out = [];
  for (const part of text.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') return null;
    out.push(part);
  }
  return out;
}

const homeOf = (home) => (typeof home === 'string' && home.startsWith('/') ? '/' + (cleanSegments(home) || []).join('/') : null);

/** Absolute path for a saved or typed value on this machine; null when it cannot be one. */
export function expandPortablePath(value, home) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || text.length > 1000 || BAD.test(text)) return null;
  if (WINDOWS_DRIVE.test(text)) return text;
  const base = homeOf(home);
  if (text === '~' || text.startsWith('~/')) {
    if (base === null) return null;
    const rest = cleanSegments(text.slice(1));
    return rest === null ? null : (base === '/' ? '' : base) + (rest.length ? '/' + rest.join('/') : '') || '/';
  }
  if (text.startsWith('/')) {
    const parts = cleanSegments(text);
    return parts === null ? null : '/' + parts.join('/');
  }
  if (base === null || text.startsWith('~')) return null;
  const parts = cleanSegments(text);
  return parts === null || parts.length === 0 ? null : (base === '/' ? '' : base) + '/' + parts.join('/');
}

/** The form to save: "~/..." when the path is inside home, otherwise the absolute path unchanged; null when the value is invalid. */
export function toPortablePath(value, home) {
  const absolute = expandPortablePath(value, home);
  if (absolute === null) return null;
  const base = homeOf(home);
  if (base === null || WINDOWS_DRIVE.test(absolute)) return absolute;
  if (absolute === base) return '~';
  const prefix = base === '/' ? '/' : base + '/';
  return absolute.startsWith(prefix) ? '~/' + absolute.slice(prefix.length) : absolute;
}
