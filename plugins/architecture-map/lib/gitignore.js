// A deliberately small .gitignore matcher: enough to keep ignored data and output directories out of a scan.
// Supported: blank/comment lines, trailing "/" (directories only), leading or inner "/" (anchored to the .gitignore's
// directory), "*", "?", "**", character classes. Negations ("!pattern") are ignored, which only ever excludes more
// than Git would never less — a negated file is simply not scanned. No repository configuration or program is run.

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end === -1) re += '\\[';
      else {
        let body = glob.slice(i + 1, end);
        if (body.startsWith('!')) body = '^' + body.slice(1);
        re += '[' + body.replace(/\\/g, '\\\\') + ']';
        i = end;
      }
    } else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
  }
  return re;
}

/**
 * Parse one .gitignore file.
 * @param {string} text - file content
 * @param {string} base - directory of the file relative to the scan root ('' for the root)
 * @returns {{ base: string, rules: { re: RegExp, dirOnly: boolean }[] }}
 */
export function parseGitignore(text, base) {
  const rules = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '');
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    if (line.startsWith('\\#') || line.startsWith('\\!')) line = line.slice(1);
    let dirOnly = false;
    if (line.endsWith('/')) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    if (!line) continue;
    const anchored = line.startsWith('/') || line.slice(0, -1).includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    const body = globToRegExp(line);
    const re = new RegExp('^' + (anchored ? '' : '(?:.*/)?') + body + '$');
    rules.push({ re, dirOnly });
  }
  return { base, rules };
}

/**
 * Whether a path is ignored by any of the loaded rule sets (each applies to paths below its base).
 * @param {{ base: string, rules: { re: RegExp, dirOnly: boolean }[] }[]} sets
 * @param {string} path - path relative to the scan root
 * @param {boolean} isDirectory
 */
export function ignored(sets, path, isDirectory) {
  for (const set of sets) {
    let rel = path;
    if (set.base) {
      if (!path.startsWith(set.base + '/')) continue;
      rel = path.slice(set.base.length + 1);
    }
    for (const rule of set.rules) {
      if (rule.dirOnly && !isDirectory) continue;
      if (rule.re.test(rel)) return true;
    }
  }
  return false;
}
