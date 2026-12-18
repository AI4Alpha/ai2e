#!/usr/bin/env node
// Offline bounded snapshot reader. No mutation, network, execution or archive authority.
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { pathToFileURL } from 'node:url'
const STATES = new Set(['pending','approved','ai_approved','rejected','executed','execution_failed','withdrawn'])
const ACTIVE = new Set(['pending','approved','ai_approved','execution_failed'])
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)
export function auditReviews(input) {
  const rows = Array.isArray(input?.reviews) ? input.reviews : input?.review ? [input] : []
  if (!rows.length || rows.length > 1000) throw Error('expected-1-to-1000-full-reviews')
  const counts = Object.fromEntries([...STATES].map(state => [state,0])), sessions = new Map(), decisions = []
  const identities = new Set(), missingFields = []
  for (const item of rows) {
    const row = item?.review ? { ...item.review, workspaceId: item.review.workspaceId ?? item.workspace?.id } : item
    if (item?.review?.workspaceId && item.workspace?.id && item.review.workspaceId !== item.workspace.id) throw Error('workspace-identity-conflict')
    if (!id(row?.id) || !id(row?.workspaceId) || !STATES.has(row?.status) || !Array.isArray(row?.rounds) || !row.rounds.length) throw Error('invalid-or-summary-only-review')
    const key = row.workspaceId + '/' + row.id
    if (identities.has(key)) throw Error('duplicate-review-identity')
    identities.add(key); counts[row.status]++
    const link = (sessionId, created) => {
      if (!id(sessionId)) return
      let entry = sessions.get(sessionId)
      if (!entry) { entry = { sessionId, created: false, references: [], blockers: [] }; sessions.set(sessionId,entry) }
      entry.created ||= created === true
      if (!entry.references.includes(key)) entry.references.push(key)
      if (ACTIVE.has(row.status)) entry.blockers.push({ review: key, status: row.status })
    }
    link(row.source?.sessionId, false)
    for (const round of row.rounds) {
      if (!Number.isSafeInteger(round?.n) || !Array.isArray(round.decisions)) throw Error('invalid-round')
      if (!Object.hasOwn(round, 'notify')) missingFields.push({ review: key, round: round.n, field: 'notify' })
      for (const receipt of [round.notify, round.rework]) if (receipt) link(receipt.sessionId, receipt.created)
      for (const decision of round.decisions) {
        if (decision?.decision !== 'rejected') continue
        const gate = round.reworkChoice ?? (round.gate?.decision === 'rejected' ? round.gate : decision.authorization?.gate)
        const startAi = typeof gate?.startAi === 'boolean' ? gate.startAi : null
        decisions.push({ review: key, round: round.n, decision: 'rejected', startAi, reworkMode: ['auto','new','original','none'].includes(decision.rework) ? decision.rework : null, dispatched: !!round.rework?.sessionId })
      }
    }
  }
  return { format: 'review-policy-audit@1', partial: missingFields.length > 0, missingFields, counts, rejected: decisions, sessions: [...sessions.values()].map(entry => ({ ...entry, eligibility: !entry.created ? 'not-owned' : entry.blockers.length ? 'protected-review' : 'needs-live-idle-permission-and-revision-check', canArchive: false })), limitations: ['snapshot-only','no-live-activity-or-archive-check','does-not-execute-or-authorize'] }
}
export async function main(argv = process.argv.slice(2)) {
  if (argv.length !== 1 || argv[0].startsWith('--')) throw Error('usage: node audit-reviews.mjs <snapshot.json>')
  const handle = await open(argv[0], constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error('snapshot-must-be-regular-file-at-most-8MiB')
    const bytes = Buffer.alloc(8 * 1024 * 1024 + 1)
    let length = 0, count
    do { count = (await handle.read(bytes, length, bytes.length-length, null)).bytesRead; length += count } while (count && length < bytes.length)
    if (length > 8 * 1024 * 1024) throw Error('snapshot-too-large')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0,length))
    return auditReviews(JSON.parse(text))
  } finally { await handle.close() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(value => process.stdout.write(JSON.stringify(value,null,2)+'\n')).catch(() => { process.stderr.write('review-policy-audit: invalid input; use one bounded full review snapshot\n'); process.exitCode=1 })
}
