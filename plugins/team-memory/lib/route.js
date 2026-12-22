// Browser channel of the 「记忆」 page: POST /api/team-memory behind DSH browser auth and the owner fence.
// The browser sends operation names, dataset/memory/member ids, text, emails and team names. It never
// sends or receives tokens; the service address is shown but only changed through the plugin config.
import { MemoryError, isUuid } from './cognee-client.js'
import { SCOPES, describe } from './scopes.js'

const MAX_BODY = 64 * 1024
const STATUS = {
  IDENTITY_REQUIRED: 401, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, PRINCIPAL_NOT_FOUND: 404,
  SELF_SHARE: 400, TOO_MANY_REQUESTS: 429, NOT_CONFIGURED: 503, UNAVAILABLE: 503, INVALID_RESPONSE: 502, SETTINGS_UNAVAILABLE: 409,
  LAST_ADMIN: 409, LEAVE_UNSUPPORTED: 501,
  NO_DEFAULT_MODEL: 409, MODEL_UNAVAILABLE: 409, EFFORT_UNSUPPORTED: 409, LLM_UNAVAILABLE: 503, TIMEOUT: 504, LLM_ERROR: 502,
}

const reply = (status, payload) => new Response(JSON.stringify(payload), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })
const failure = (status, code) => reply(status, { ok: false, error: { code } })
const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v, max) => typeof v === 'string' && v.length <= max

const scopeView = (s) => ({ id: s.id, scope: s.scope, label: s.label, name: describe(s), owned: s.owned })
const entryView = (e) => e ? ({ id: e.id, title: e.title, description: e.description, createdAt: e.createdAt, updatedAt: e.updatedAt, author: e.author }) : null
const strList = (v, max, n) => (Array.isArray(v) && v.length <= n && v.every((x) => str(x, max)) ? v : undefined)
/** Title, description and body of a page add/edit. */
const fieldsOf = (body) => (str(body.title, 200) && (body.description === undefined || str(body.description, 1000)) && str(body.text, 20000)
  ? { title: body.title, description: body.description ?? '', content: body.text } : null)

/**
 * @param {{ memory: ReturnType<import('./memory.js').createMemoryService>, endpoint: () => string,
 *           saveEndpoint: (value: string) => Promise<string>, log?: (m: string) => void }} deps
 */
export async function handleMemoryRequest({ memory, endpoint, saveEndpoint, log = () => {}, review = () => null, setAutoReview, turnActivity, saveMessage, compose }, request) {
  const type = (request.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase()
  if (type !== 'application/json') return failure(415, 'BAD_REQUEST')
  let body
  try {
    const raw = await request.text()
    if (raw.length > MAX_BODY) return failure(413, 'BAD_REQUEST')
    body = JSON.parse(raw || '{}')
  } catch { return failure(400, 'BAD_REQUEST') }
  if (!isRecord(body)) return failure(400, 'BAD_REQUEST')
  const bad = () => failure(400, 'BAD_REQUEST')
  const ds = isUuid(body.datasetId) ? body.datasetId : null
  try {
    switch (body.op) {
      case 'overview': {
        const base = endpoint()
        if (!base) return reply(200, { ok: true, endpoint: '', configured: false, status: memory.status(), review: review() })
        const { me, scopes } = await memory.load({ fresh: body.fresh === true })
        const order = (s) => SCOPES.indexOf(s.scope)
        return reply(200, {
          ok: true, endpoint: base, configured: true, status: memory.status(), review: review(),
          me: { id: isUuid(me.id) ? me.id : null, email: me.email ?? null },
          scopes: [...scopes].sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label)).map(scopeView),
        })
      }
      case 'summary':
        if (!endpoint()) return failure(400, 'NOT_CONFIGURED')
        return reply(200, { ok: true, scopes: await memory.summary() })
      case 'turn': {
        if (!str(body.sessionId, 200) || !Number.isInteger(body.turn) || body.turn < 0 || typeof turnActivity !== 'function') return bad()
        return reply(200, { ok: true, ...turnActivity(body.sessionId, body.turn) })
      }
      case 'saveMessage': {
        if (!str(body.sessionId, 200) || !str(body.messageId, 200) || typeof saveMessage !== 'function') return bad()
        if (!endpoint()) return failure(400, 'NOT_CONFIGURED')
        return reply(200, { ok: true, ...(await saveMessage(body.sessionId, body.messageId)) })
      }
      case 'setAutoReview': {
        if (typeof body.enabled !== 'boolean' || typeof setAutoReview !== 'function') return bad()
        return reply(200, { ok: true, enabled: await setAutoReview(body.enabled) })
      }
      case 'setEndpoint': {
        if (!str(body.endpoint, 2048)) return bad()
        const saved = await saveEndpoint(body.endpoint)
        memory.invalidate()
        return reply(200, { ok: true, endpoint: saved })
      }
      case 'items':
        if (!ds) return bad()
        return reply(200, { ok: true, items: await memory.items(ds) })
      case 'search': {
        if (!str(body.query, 2000) || !body.query.trim()) return bad()
        const ids = Array.isArray(body.datasetIds) ? body.datasetIds.filter(isUuid).slice(0, 50) : undefined
        const hits = await memory.search(body.query, { datasetIds: ids, topK: 20 })
        return reply(200, { ok: true, results: hits.map((h) => ({ datasetId: h.scope.id, scope: scopeView(h.scope), id: h.dataId, text: h.text, entry: entryView(h.entry) })) })
      }
      case 'compose': {
        if (!ds || !str(body.text, 8000) || !body.text.trim() || typeof compose !== 'function') return bad()
        return reply(200, { ok: true, ...(await compose(ds, body.text)) })
      }
      case 'add': {
        const f = ds && fieldsOf(body)
        if (!f || (body.replaces !== undefined && !isUuid(body.replaces))) return bad()
        if (body.replaces) await memory.edit(ds, body.replaces, f)
        else await memory.add(ds, f)
        return reply(200, { ok: true })
      }
      case 'edit': {
        const f = ds && fieldsOf(body)
        if (!f || !isUuid(body.id)) return bad()
        await memory.edit(ds, body.id, f)
        return reply(200, { ok: true })
      }
      case 'upgradePlan': {
        if (!ds) return bad()
        const { plan } = await memory.upgradePlan(ds)
        return reply(200, { ok: true, plan: plan.map((p) => ({ id: p.id, kind: p.kind, title: p.title, description: p.description, createdAt: p.createdAt, updatedAt: p.updatedAt, sessions: p.sessionIds.length, paths: p.sourcePaths.length, origin: p.origin ? { kind: p.origin.kind, id: p.origin.id ?? null } : null, excerpt: p.body.slice(0, 200) })) })
      }
      case 'upgrade': {
        const ids = strList(body.ids, 36, 500)
        if (!ds || !ids) return bad()
        return reply(200, { ok: true, ...(await memory.upgrade(ds, ids)) })
      }
      case 'delete':
        if (!ds || !isUuid(body.id)) return bad()
        await memory.remove(ds, body.id)
        return reply(200, { ok: true })
      case 'createTeam':
        if (!str(body.name, 60)) return bad()
        await memory.createTeam(body.name)
        return reply(200, { ok: true })
      case 'deleteScope':
        if (!ds) return bad()
        await memory.deleteScope(ds)
        return reply(200, { ok: true })
      case 'members':
        if (!ds) return bad()
        return reply(200, { ok: true, members: await memory.members(ds) })
      case 'addMember':
        if (!ds || !str(body.email, 320)) return bad()
        await memory.addMember(ds, body.email)
        return reply(200, { ok: true, members: await memory.members(ds) })
      case 'removeMember':
        if (!ds || !isUuid(body.userId)) return bad()
        await memory.removeMember(ds, body.userId)
        return reply(200, { ok: true, members: await memory.members(ds) })
      case 'setRole':
        if (!ds || !isUuid(body.userId) || (body.role !== 'admin' && body.role !== 'writer')) return bad()
        await memory.setRole(ds, body.userId, body.role)
        return reply(200, { ok: true, members: await memory.members(ds) })
      case 'leave':
        if (!ds) return bad()
        await memory.leave(ds)
        return reply(200, { ok: true })
      default:
        return bad()
    }
  } catch (error) {
    if (error instanceof MemoryError) return failure(STATUS[error.code] ?? 400, error.code)
    log('team-memory: request failed: ' + String(error?.stack ?? error))
    return failure(500, 'INTERNAL')
  }
}
