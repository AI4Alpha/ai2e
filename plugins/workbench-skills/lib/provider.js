// Skill provider over the plugin's own skills directory: one skill per `<root>/<name>/SKILL.md`, the directory being
// the skill's resource base (references/, assets/, scripts/ resolve against it). Listing parses only frontmatter;
// every load re-reads the current file. Entries whose real path leaves the root (symlinks) are ignored.
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { parseSkill } from './frontmatter.js';

export const PROVIDER_NAME = 'workbench-skills';
export const SOURCE = 'plugin';
/** Same rank as DSH's packaged/bundled skill roots: project and user skill directories win a same-name skill. */
export const RANK = 600;

function inside(root, path) {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function isAbsent(error) {
  return error && (error.code === 'ENOENT' || error.code === 'ENOTDIR');
}

const noopLogger = { warn() {} };

/**
 * @param {object} options
 * @param {string} options.root - absolute skills directory.
 * @param {string} [options.name] - provider name registered on ctx.skills.
 * @param {{ warn(message: string): void }} [options.logger]
 */
export function createSkillProvider({ root, name = PROVIDER_NAME, logger = noopLogger }) {
  let realRootPromise;
  const realRoot = () => (realRootPromise ??= realpath(root).catch((error) => {
    realRootPromise = undefined;
    throw error;
  }));

  /** Resolve `<root>/<dir>/SKILL.md`, refusing anything whose real path is not inside the root. */
  async function resolveSkillFile(dir) {
    const base = await realRoot();
    const directory = await realpath(join(root, dir));
    if (!inside(base, directory) || relative(base, directory).includes(sep)) return undefined;
    const file = await realpath(join(directory, 'SKILL.md'));
    if (!inside(directory, file)) return undefined;
    const info = await stat(file);
    if (!info.isFile()) return { notFile: true };
    return { directory, file };
  }

  async function readSkill(dir, signal) {
    let located;
    try {
      located = await resolveSkillFile(dir);
    } catch (error) {
      if (isAbsent(error)) return { skipped: true };
      throw error;
    }
    if (!located) {
      logger.warn(`workbench-skills: skill entry "${dir}" ignored: it resolves outside the skills directory`);
      return { skipped: true };
    }
    if (located.notFile) {
      logger.warn(`workbench-skills: skill entry "${dir}" ignored: SKILL.md is not a file`);
      return { skipped: true };
    }
    const raw = await readFile(located.file, { encoding: 'utf8', signal });
    let skill;
    try {
      skill = parseSkill(raw);
    } catch (error) {
      logger.warn(`workbench-skills: skill "${dir}" ignored: ${error.message}`);
      return { skipped: true };
    }
    if (skill.name !== dir) {
      logger.warn(`workbench-skills: skill directory "${dir}" ignored: frontmatter name is "${skill.name}"`);
      return { skipped: true };
    }
    return { skill, ...located };
  }

  return {
    name,

    /** Catalog of every valid skill, sorted by name. */
    async list(options = {}) {
      const entries = await readdir(root, { withFileTypes: true });
      const dirs = entries
        .filter((entry) => !entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink()))
        .map((entry) => entry.name)
        .sort();
      const candidates = [];
      let complete = true;
      for (const dir of dirs) {
        options.signal?.throwIfAborted();
        let read;
        try {
          read = await readSkill(dir, options.signal);
        } catch (error) {
          options.signal?.throwIfAborted();
          complete = false;
          logger.warn(`workbench-skills: skill "${dir}" unreadable: ${error.message}`);
          continue;
        }
        if (read.skipped) continue;
        const { skill, directory, file } = read;
        candidates.push({
          name: skill.name,
          description: skill.description,
          ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
          invocation: skill.invocation,
          provider: name,
          source: SOURCE,
          rank: RANK,
          locator: { dir },
          resourceBase: { kind: 'directory', path: directory },
          path: file,
          ...(skill.metadata !== undefined ? { metadata: skill.metadata } : {}),
        });
      }
      return complete ? candidates : { candidates, complete };
    },

    /** Full skill for a candidate returned by list(), re-read from disk; undefined when it vanished or broke. */
    async get(candidate, options = {}) {
      const dir = candidate?.locator?.dir;
      if (typeof dir !== 'string' || dir === '' || dir.includes('/') || dir.includes('\\') || dir.startsWith('.')) return undefined;
      const read = await readSkill(dir, options.signal);
      if (read.skipped) return undefined;
      const { skill, directory, file } = read;
      return {
        name: skill.name,
        description: skill.description,
        ...(skill.whenToUse !== undefined ? { whenToUse: skill.whenToUse } : {}),
        invocation: skill.invocation,
        source: SOURCE,
        provider: name,
        resourceBase: { kind: 'directory', path: directory },
        path: file,
        ...(skill.metadata !== undefined ? { metadata: skill.metadata } : {}),
        content: skill.content,
      };
    },
  };
}
