// Local copy of the last resident memory read from the service ($DSH_HOME/team-memory/resident-<endpoint hash>.json).
// Used when the service does not answer in time (e.g. the first turn after DSH starts, or while away from the
// network the service is on), so the user's personal rules still reach every turn.
// One file per service address; it holds only what that account could already read, and is readable by this OS user only.
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

const VERSION = 1
const MAX_ITEMS = 200

export function defaultRoot(env = process.env) {
  const home = env.DSH_HOME && isAbsolute(env.DSH_HOME) ? env.DSH_HOME : join(homedir(), '.dsh')
  return join(home, 'team-memory')
}

const fileFor = (root, endpoint) => join(root, 'resident-' + createHash('sha256').update(endpoint).digest('hex').slice(0, 16) + '.json')

/**
 * @param {{ root?: string, endpoint: () => string, now?: () => number }} options
 * @returns {{ load(): null | { userId: string|null, savedAt: string, scope: object|null, items: Array<{ id: string, text: string }> },
 *             save(value: { userId?: string|null, scope: object|null, items: Array<{ id: string, text: string }> }): void }}
 */
export function createResidentStore({ root = defaultRoot(), endpoint, now = Date.now }) {
  return {
    load() {
      const base = endpoint()
      if (!base) return null
      let data
      try { data = JSON.parse(fs.readFileSync(fileFor(root, base), 'utf8')) } catch { return null }
      if (data?.version !== VERSION || data.endpoint !== base || !Array.isArray(data.items)) return null
      const items = data.items
        .filter((i) => typeof i?.id === 'string' && typeof i.text === 'string' && i.text.trim())
        .slice(0, MAX_ITEMS)
        .map((i) => ({ id: i.id, text: i.text }))
      return { userId: typeof data.userId === 'string' ? data.userId : null, savedAt: String(data.savedAt ?? ''), scope: data.scope ?? null, items }
    },
    save({ userId = null, scope, items }) {
      const base = endpoint()
      if (!base) return
      const file = fileFor(root, base)
      const body = JSON.stringify({
        version: VERSION, endpoint: base, userId, savedAt: new Date(now()).toISOString(),
        scope: scope ? { id: scope.id, name: scope.name, scope: scope.scope, label: scope.label, owned: scope.owned } : null,
        items: items.slice(0, MAX_ITEMS).map((i) => ({ id: i.id, text: i.text })),
      })
      fs.mkdirSync(root, { recursive: true, mode: 0o700 })
      const tmp = file + '.' + randomUUID() + '.tmp'
      try {
        fs.writeFileSync(tmp, body, { mode: 0o600 })
        fs.renameSync(tmp, file)
      } catch (error) {
        try { fs.rmSync(tmp, { force: true }) } catch { /* ignore */ }
        throw error
      }
    },
  }
}
