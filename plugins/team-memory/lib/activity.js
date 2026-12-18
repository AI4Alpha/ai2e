// What each turn read from and wrote to Workbench memory, for the memory bar under each reply.
// Kept in Host memory per session (bounded); after a DSH restart earlier turns show no bar.
import { describe } from './scopes.js'

const MAX_SESSIONS = 300
const MAX_TURNS = 200
const MAX_ITEMS = 30
const MAX_TEXT = 500

const cut = (text) => {
  const value = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  return value.length > MAX_TEXT ? value.slice(0, MAX_TEXT) + '…' : value
}
export const scopeRef = (scope) => scope ? { datasetId: scope.id, scope: scope.scope, name: describe(scope) } : null

export function createActivityLog() {
  const sessions = new Map() // sessionId -> Map(turn -> activity)

  function entry(sessionId, turn) {
    if (typeof sessionId !== 'string' || !sessionId || !Number.isInteger(turn)) return null
    let turns = sessions.get(sessionId)
    if (!turns) {
      turns = new Map()
      sessions.set(sessionId, turns)
      if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value)
    } else {
      sessions.delete(sessionId) // keep recently used sessions last
      sessions.set(sessionId, turns)
    }
    let activity = turns.get(turn)
    if (!activity) {
      activity = { turn, resident: 0, recalled: [], searches: 0, writes: [] }
      turns.set(turn, activity)
      if (turns.size > MAX_TURNS) turns.delete(turns.keys().next().value)
    }
    return activity
  }

  return {
    /** Context added on the turn's first step. */
    context(sessionId, turn, { resident = [], recalled = [], residentScope = null, residentSavedAt = null }) {
      const activity = entry(sessionId, turn)
      if (!activity) return
      activity.resident = resident.length
      activity.residentScope = scopeRef(residentScope)
      activity.residentCopy = residentSavedAt && resident.length ? residentSavedAt : null
      activity.recalled = recalled.slice(0, MAX_ITEMS).map((h) => ({ ...scopeRef(h.scope), memoryId: h.dataId ?? null, text: cut(h.text) }))
    },
    search(sessionId, turn) {
      const activity = entry(sessionId, turn)
      if (activity) activity.searches += 1
    },
    /** kind: save | forget; via: conversation | review | button */
    write(sessionId, turn, { kind, scope, text, via = 'conversation' }) {
      const activity = entry(sessionId, turn)
      if (!activity || activity.writes.length >= MAX_ITEMS) return
      activity.writes.push({ kind, via, ...(scope ?? {}), text: cut(text) })
    },
    get(sessionId, turn) {
      return sessions.get(sessionId)?.get(turn) ?? null
    },
    /** The latest turn recorded for a session (review results land there). */
    lastTurn(sessionId) {
      const turns = sessions.get(sessionId)
      if (!turns?.size) return null
      return Math.max(...turns.keys())
    },
  }
}
