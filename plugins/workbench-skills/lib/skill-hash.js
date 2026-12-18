// Content hash of one skill directory, the same algorithm as the `computedHash` field the skills CLI writes into
// skills-lock.json: sha256 over every file in sorted relative-path order, each contributing its POSIX path then bytes.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

function files(dir, base) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...files(path, base));
    else out.push(relative(base, path));
  }
  return out;
}

/** @param {string} dir - skill directory. @returns {string} hex sha256 */
export function skillHash(dir) {
  const hash = createHash('sha256');
  for (const rel of files(dir, dir)) {
    hash.update(rel.split(sep).join('/'));
    hash.update(readFileSync(join(dir, rel)));
  }
  return hash.digest('hex');
}
