import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { checkRoute, normalizeRoute, readModelCatalog } from './model-route.js'

export const MODEL_DEFAULTS_ROUTE = '/api/workbench/model-defaults'
const FORMAT = 'workbench-model-defaults@1'
const MAX_BYTES = 8192
const keys = new Set(['provider', 'model', 'reasoningEffort'])

function parseRoute(value) {
  if (!value || Object.keys(value).some(key => !keys.has(key))) return null
  if (Object.hasOwn(value, 'reasoningEffort') && typeof value.reasoningEffort !== 'string') return null
  return normalizeRoute(value)
}

export function createModelDefaults(file) {
  return {
    read() {
      try {
        const stat = lstatSync(file)
        if (!stat.isFile() || stat.size > MAX_BYTES) return null
        const doc = JSON.parse(readFileSync(file, 'utf8'))
        return doc?.format === FORMAT ? parseRoute(doc.route) : null
      } catch { return null }
    },
    write(route) {
      const normalized = route === null ? null : parseRoute(route)
      if (route !== null && !normalized) throw new Error('invalid route')
      const dir = dirname(file)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      if (!lstatSync(dir).isDirectory()) throw new Error('invalid settings directory')
      const tmp = file + '.' + randomUUID() + '.tmp'
      writeFileSync(tmp, JSON.stringify({ format: FORMAT, route: normalized }) + '\n', { mode: 0o600, flag: 'wx' })
      try { renameSync(tmp, file) } finally { rmSync(tmp, { force: true }) }
      return normalized
    },
  }
}

const fail = (code, status) => Response.json({ ok: false, code }, { status, headers: { 'cache-control': 'no-store' } })
const result = (body) => Response.json({ ok: true, ...body }, { headers: { 'cache-control': 'no-store' } })

// Exact Connection routes inherit the Host's browser authentication and non-owner fence.
export function modelDefaultsHandler(store, getLlm) {
  return async (request) => {
    try {
      if (request.method === 'GET') {
        const route = store.read()
        const catalog = await readModelCatalog(getLlm)
        return result({ route, catalog, available: Boolean(route && checkRoute(catalog, route).ok) })
      }
      if (request.method !== 'POST') return fail('method-not-allowed', 405)
      if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return fail('invalid-input', 400)
      const text = await request.text()
      let body
      try { if (Buffer.byteLength(text) <= MAX_BYTES) body = JSON.parse(text) } catch {}
      if (!body || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'route')) return fail('invalid-input', 400)
      if (body.route === null) return result({ route: store.write(null), available: false })
      const route = parseRoute(body.route)
      if (!route) return fail('invalid-input', 400)
      const checked = checkRoute(await readModelCatalog(getLlm), route)
      if (!checked.ok) return fail(checked.code, 422)
      return result({ route: store.write(checked.route), available: true })
    } catch { return fail('unavailable', 500) }
  }
}
