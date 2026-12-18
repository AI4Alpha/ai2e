import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { inspect } from 'node:util'
import { createLinearApi, GRAPHQL_URL } from '../lib/linear-api.js'
import { LinearError } from '../lib/errors.js'
import { calendarWeek, weeklyMarker, isWeeklyUpdate, markWeeklyBody, findExistingWeeklyUpdate } from '../lib/weekly-dedup.js'

const projectId = 'project-1'
const now = new Date(2026, 10, 25, 12).getTime()
const week = calendarWeek(now)
const createdAt = new Date(now).toISOString()
const marker = '<!-- dsh-weekly-report:v1 project=project-1 week=2026-11-23 -->'
const token = 'test-only-token-never-expose'
const rawError = 'upstream-private-diagnostic'
const entry = (overrides = {}) => ({ id: 'update-1', body: 'Ordinary project progress', createdAt, projectId, ...overrides })
const page = (updates = [], hasNextPage = false, endCursor = null) => ({ updates, pageInfo: { hasNextPage, endCursor } })
const invalidResponse = error => error instanceof LinearError && error.code === 'invalid-response'

function fakeRequest(responses) {
  const calls = []
  return {
    calls,
    request: async req => {
      calls.push(req)
      assert.ok(responses.length, 'unexpected extra request')
      const next = responses.shift()
      if (next instanceof Error) throw next
      return { status: next.status ?? 200, text: typeof next.body === 'string' ? next.body : JSON.stringify(next.body) }
    },
  }
}

function providerBody(nodes = [], pageInfo = { hasNextPage: false, endCursor: null }, id = projectId) {
  return { data: { project: { id, projectUpdates: { nodes, pageInfo } } } }
}

function finder(pages) {
  const calls = []
  const api = { projectUpdates: async (actualToken, options) => {
    assert.equal(actualToken, token)
    calls.push(options)
    assert.ok(pages.length, 'unexpected extra page')
    const next = pages.shift()
    if (next instanceof Error) throw next
    return next
  } }
  return { calls, run: () => findExistingWeeklyUpdate({ api, call: fn => fn(token), projectId, now }) }
}

function safeError(error) {
  assert.ok(error instanceof Error, 'read failure must reject, never look like an empty scan')
  const exposed = inspect(error, { depth: 8 })
  assert.ok(!exposed.includes(token), 'error must not expose the authorization token')
  assert.ok(!exposed.includes(rawError), 'error must not expose raw upstream diagnostics')
  return true
}

test('projectUpdates uses official nested project connection, pagination, archived entries and normalized records', async () => {
  const node = { id: 'update-1', body: '# Weekly report', createdAt, url: 'https://linear.app/ai4e/project/project-1/activity#project-update-1', project: { id: projectId }, user: { id: 'human', isMe: false } }
  const { request, calls } = fakeRequest([
    { body: providerBody([node], { hasNextPage: true, endCursor: 'next-1' }) },
    { body: providerBody() },
  ])
  const api = createLinearApi({ request })
  const result = await api.projectUpdates(token, { projectId, first: 100, after: 'previous' })
  assert.deepEqual(result, page([entry({ body: node.body, url: node.url })], true, 'next-1'), 'the link lets the page open the report that blocked a new one')
  assert.equal(calls[0].url, GRAPHQL_URL)
  assert.equal(calls[0].headers.authorization, `Bearer ${token}`)
  const payload = JSON.parse(calls[0].body)
  assert.match(payload.query, /project\s*\(\s*id\s*:\s*\$projectId\s*\)\s*\{/)
  assert.match(payload.query, /projectUpdates\s*\([^)]*first\s*:\s*\$first/)
  assert.match(payload.query, /projectUpdates\s*\([^)]*after\s*:\s*\$after/)
  assert.match(payload.query, /projectUpdates\s*\([^)]*includeArchived\s*:\s*true/)
  assert.match(payload.query, /nodes\s*\{[^}]*\burl\b/)
  assert.doesNotMatch(payload.query, /author|isMe|creator|user\s*\{|filter\s*:/i, 'all authors participate in deduplication')
  assert.deepEqual(payload.variables, { projectId, first: 100, after: 'previous' })
  assert.ok(!calls[0].body.includes(token), 'token belongs only in Authorization')
  await api.projectUpdates(token, { projectId })
  assert.deepEqual(JSON.parse(calls[1].body).variables, { projectId, first: 100 })
})

test('projectUpdates rejects invalid project connections and malformed records rather than dropping them', async t => {
  const node = { id: 'update-1', body: '', createdAt, project: { id: projectId } }
  const bodies = {
    'missing project': { data: { project: null } },
    'wrong project': providerBody([], undefined, 'other-project'),
    'missing nodes': providerBody(null),
    'missing page info': providerBody([], null),
    'non-boolean continuation': providerBody([], { hasNextPage: 'false' }),
    'null entry': providerBody([null]),
    'missing id': providerBody([{ ...node, id: '' }]),
    'missing body': providerBody([{ ...node, body: null }]),
    'invalid creation time': providerBody([{ ...node, createdAt: 'not-a-date' }]),
    'cross-project entry': providerBody([{ ...node, project: { id: 'other-project' } }]),
  }
  for (const [name, body] of Object.entries(bodies)) await t.test(name, async () => {
    await assert.rejects(createLinearApi({ request: fakeRequest([{ body }]).request }).projectUpdates(token, { projectId }), invalidResponse)
  })
})

test('projectUpdates errors keep classification without returning token or raw upstream error', async t => {
  const responses = [
    ['HTTP auth', { status: 401, body: rawError + token }, 'auth'],
    ['GraphQL auth', { body: { errors: [{ message: rawError + token, extensions: { code: 'AUTHENTICATION_ERROR' } }] } }, 'auth'],
    ['GraphQL invalid', { body: { errors: [{ message: rawError + token }] } }, 'invalid-response'],
    ['transport', new LinearError('unreachable', rawError + token), 'unreachable'],
  ]
  for (const [name, response, code] of responses) await t.test(name, async () => {
    const api = createLinearApi({ request: fakeRequest([response]).request })
    await assert.rejects(api.projectUpdates(token, { projectId }), error => {
      assert.equal(error.code, code)
      return safeError(error)
    })
  })
})

test('finder reads second page with first=100 and returns a human weekly update without author filtering', async () => {
  const human = entry({ id: 'human-weekly', body: '# 项目周报', author: { id: 'human', isMe: false } })
  const scan = finder([page([entry()], true, 'next'), page([human])])
  assert.deepEqual(await scan.run(), human)
  assert.deepEqual(scan.calls, [{ projectId, first: 100 }, { projectId, first: 100, after: 'next' }])
  assert.equal(await finder([page()]).run(), null)
  assert.equal(await finder([page([entry()])]).run(), null)
})

test('finder fails closed on malformed pages, entries, duplicates and non-progressing cursors', async t => {
  const cases = {
    'null page': [null],
    'missing updates': [{ pageInfo: { hasNextPage: false } }],
    'missing page info': [{ updates: [] }],
    'non-boolean continuation': [{ updates: [], pageInfo: { hasNextPage: 0 } }],
    'oversize page': [page(Array.from({ length: 101 }, (_, i) => entry({ id: `u-${i}` })))],
    'null entry': [page([null])],
    'invalid entry id': [page([entry({ id: '' })])],
    'non-string body': [page([entry({ body: null })])],
    'oversize body': [page([entry({ body: 'x'.repeat(200001) })])],
    'invalid creation time': [page([entry({ createdAt: 'bad' })])],
    'missing creation time': [page([entry({ createdAt: undefined })])],
    'cross-project entry': [page([entry({ projectId: 'other-project' })])],
    'duplicate in page': [page([entry(), entry()])],
    'duplicate across pages': [page([entry()], true, 'a'), page([entry()])],
    'missing cursor': [page([entry()], true)],
    'non-string cursor': [page([entry()], true, 4)],
    'oversize cursor': [page([entry()], true, 'x'.repeat(4097))],
    'empty progress': [page([], true, 'a')],
    'repeated cursor': [page([entry()], true, 'a'), page([entry({ id: 'u-2' })], true, 'a')],
  }
  for (const [name, pages] of Object.entries(cases)) await t.test(name, async () => {
    await assert.rejects(finder(pages).run(), invalidResponse)
  })
})

test('finder validates the whole returned page even when a weekly candidate precedes invalid data', async t => {
  const hit = entry({ body: marker })
  for (const [name, invalid] of Object.entries({ malformed: null, duplicate: hit, crossProject: entry({ id: 'other', projectId: 'other-project' }) })) {
    await t.test(name, async () => {
      await assert.rejects(finder([page([hit, invalid])]).run(), invalidResponse)
    })
  }
})

test('finder bounds a complete remote scan to 100 pages and fails closed if page 100 still continues', async () => {
  const pages = Array.from({ length: 100 }, (_, i) => page([entry({ id: `u-${i}` })], true, `cursor-${i}`))
  const scan = finder(pages)
  await assert.rejects(scan.run(), invalidResponse)
  assert.equal(scan.calls.length, 100)
  assert.ok(scan.calls.every(options => options.first === 100))
  const complete = finder(Array.from({ length: 100 }, (_, i) => page([entry({ id: `u-${i}` })], i < 99, `cursor-${i}`)))
  assert.equal(await complete.run(), null)
  assert.equal(complete.calls.length, 100)
})

test('finder query failures reject, preserve safe classification and never expose raw errors', async () => {
  const scan = finder([page([entry()], true, 'a'), new LinearError('unreachable', rawError + token)])
  await assert.rejects(scan.run(), error => {
    assert.equal(error.code, 'unreachable')
    return safeError(error)
  })
})

test('calendarWeek uses UTC Monday boundaries and ignores the host time zone', () => {
  const moduleUrl = new URL('../lib/weekly-dedup.js', import.meta.url).href
  const script = `import {calendarWeek} from ${JSON.stringify(moduleUrl)};
    console.log(JSON.stringify([
      calendarWeek(new Date('2026-03-08T12:00:00Z').getTime()),
      calendarWeek(new Date('2026-11-01T12:00:00Z').getTime()),
      calendarWeek(new Date('2026-03-09T00:00:00Z').getTime())
    ]))`
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  assert.deepEqual(JSON.parse(child.stdout), [
    { key: '2026-03-02', start: Date.parse('2026-03-02T00:00:00Z'), end: Date.parse('2026-03-09T00:00:00Z') },
    { key: '2026-10-26', start: Date.parse('2026-10-26T00:00:00Z'), end: Date.parse('2026-11-02T00:00:00Z') },
    { key: '2026-03-09', start: Date.parse('2026-03-09T00:00:00Z'), end: Date.parse('2026-03-16T00:00:00Z') },
  ])
})

test('weekly identity combines exact project/week marker and half-open creation window, with explicit legacy fallback', () => {
  assert.equal(weeklyMarker(projectId, week), marker)
  assert.equal(isWeeklyUpdate(entry({ body: marker }), projectId, week), true)
  assert.equal(isWeeklyUpdate(entry({ body: marker, projectId: 'other-project' }), projectId, week), false)
  for (const body of ['# 项目周报', '## Weekly report', '### Weekly update', 'progress\n\n_由 Linear 委托插件根据提交与 issue 变动自动汇总。_']) {
    assert.equal(isWeeklyUpdate(entry({ body }), projectId, week), true, body)
  }
  for (const body of ['ordinary update', 'This discusses a weekly report', '# Project update', '# 周报\n<!-- dsh-weekly-report:v1 project=other-project week=2026-11-23 -->', '# 周报\n<!-- dsh-weekly-report:v1 project=project-1 week=2026-11-16 -->', '# 周报\n<!-- dsh-weekly-report:broken -->']) {
    assert.equal(isWeeklyUpdate(entry({ body }), projectId, week), false, body)
  }
  for (const [time, expected] of [[week.start - 1, false], [week.start, true], [week.end - 1, true], [week.end, false]]) {
    assert.equal(isWeeklyUpdate(entry({ body: marker, createdAt: new Date(time).toISOString() }), projectId, week), expected)
  }
  assert.equal(isWeeklyUpdate(entry({ body: marker, createdAt: 'bad' }), projectId, week), false)
})

test('markWeeklyBody appends the system marker and rejects caller-forged marker content', () => {
  assert.equal(markWeeklyBody('# 周报\nVerified content', projectId, now), '# 周报\nVerified content\n\n' + marker)
  for (const body of [marker, '# Report\n<!-- dsh-weekly-report:v1 project=other week=2026-11-16 -->', 'dsh-weekly-report:broken', null]) {
    assert.throws(() => markWeeklyBody(body, projectId, now), error => error.code === 'invalid-input')
  }
})
