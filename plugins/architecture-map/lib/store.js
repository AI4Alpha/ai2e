// Local persistence under the plugin root (default ~/.dsh/architecture-map):
//   settings.json                    { version: 1, projects: { <key>: { path, title, schedule: { enabled, intervalMinutes } } } }
//   projects/<key>/graph.json        the latest successful generation (a failed run never replaces it)
//   projects/<key>/status.json       { lastAttemptAt, lastSuccessAt, lastError, lastTrigger }
// <key> is derived from the project's canonical path (a cache key for derived data, not a business identity).
// Every write is atomic (temporary file + rename).
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const INTERVALS = [15, 30, 60, 180, 360, 720, 1440];
export const DEFAULT_INTERVAL = 60;
const KEY_RE = /^[0-9a-f]{16}$/;

export function projectKey(path) {
  return createHash('sha256').update(String(path)).digest('hex').slice(0, 16);
}

export function isProjectKey(value) {
  return typeof value === 'string' && KEY_RE.test(value);
}

async function writeAtomic(file, text) {
  const tmp = file + '.' + randomBytes(6).toString('hex') + '.tmp';
  await writeFile(tmp, text, 'utf8');
  try {
    await rename(tmp, file);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export function normalizeSchedule(value) {
  const v = value && typeof value === 'object' ? value : {};
  const interval = INTERVALS.includes(v.intervalMinutes) ? v.intervalMinutes : DEFAULT_INTERVAL;
  return { enabled: v.enabled === true, intervalMinutes: interval };
}

export function createStore(root) {
  const projectsDir = join(root, 'projects');
  let chain = Promise.resolve();
  const serial = (fn) => {
    const next = chain.then(fn, fn);
    chain = next.catch(() => {});
    return next;
  };

  async function readSettings() {
    const raw = await readJson(join(root, 'settings.json'));
    const projects = {};
    if (raw && raw.projects && typeof raw.projects === 'object') {
      for (const [key, p] of Object.entries(raw.projects)) {
        if (!isProjectKey(key) || !p || typeof p.path !== 'string' || !p.path.startsWith('/')) continue;
        projects[key] = { path: p.path, title: typeof p.title === 'string' ? p.title : '', schedule: normalizeSchedule(p.schedule) };
      }
    }
    return { version: 1, projects };
  }

  return {
    root,
    readSettings,
    /** Update one project's schedule; remembers its path so the Host can run it without a browser. */
    setSchedule(project, schedule) {
      return serial(async () => {
        const settings = await readSettings();
        const current = settings.projects[project.key];
        settings.projects[project.key] = { path: project.path, title: project.title, schedule: normalizeSchedule({ ...(current && current.schedule), ...schedule }) };
        await mkdir(root, { recursive: true });
        await writeAtomic(join(root, 'settings.json'), JSON.stringify(settings, null, 2));
        return settings.projects[project.key].schedule;
      });
    },
    async readGraph(key) {
      if (!isProjectKey(key)) return null;
      return readJson(join(projectsDir, key, 'graph.json'));
    },
    async readStatus(key) {
      if (!isProjectKey(key)) return null;
      return readJson(join(projectsDir, key, 'status.json'));
    },
    async writeGraph(key, graph) {
      if (!isProjectKey(key)) throw new Error('invalid project key');
      await mkdir(join(projectsDir, key), { recursive: true });
      await writeAtomic(join(projectsDir, key, 'graph.json'), JSON.stringify(graph));
    },
    async writeStatus(key, status) {
      if (!isProjectKey(key)) throw new Error('invalid project key');
      await mkdir(join(projectsDir, key), { recursive: true });
      await writeAtomic(join(projectsDir, key, 'status.json'), JSON.stringify(status, null, 2));
    },
  };
}
