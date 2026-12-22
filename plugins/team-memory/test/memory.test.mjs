import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { createCogneeClient, serviceBase, MemoryError } from '../lib/cognee-client.js'
import { createMemoryService } from '../lib/memory.js'
import { normalizeRemote, parseRemotes, projectOf } from '../lib/project.js'
import { classify, cleanLabel, parseDatasetName, personalProjectName, projectName } from '../lib/scopes.js'
import { createRecallStep, renderContext, userQuery, SOURCE_KIND } from '../lib/recall.js'
import { confirmDecision, createTools, TOOL_FORGET, TOOL_READ, TOOL_SAVE, TOOL_SEARCH } from '../lib/tools.js'
import { handleMemoryRequest } from '../lib/route.js'
import { Config } from '../index.js'

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ME = uuid(1), OTHER = uuid(2)

/** Stateful stand-in for the cognee-ai4a HTTP API (only what the plugin uses). */
function fakeCognee({ tokens = ['tok-1'], leaveEndpoint = false } = {}) {
  const users = { [ME]: 'me@example.com', [OTHER]: 'other@example.com' }
  const byToken = { 'tok-1': ME, 'tok-2': ME, 'tok-other': OTHER }
  const datasets = [] // { id, name, ownerId }
  const acl = [] // { user, dataset, permission }
  const data = [] // { id, dataset, text, createdAt, meta }
  const calls = []
  let next = 100
  const can = (user, dataset, permission) => acl.some((a) => a.user === user && a.dataset === dataset && a.permission === permission)
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetcher = async (url, init) => {
    const u = new URL(url)
    const auth = init.headers.authorization
    calls.push({ method: init.method, path: u.pathname + u.search, auth })
    const user = byToken[auth?.replace(/^Bearer /, '')]
    if (!user || !tokens.includes(auth.replace(/^Bearer /, ''))) return json(401, { detail: 'Unauthorized' })
    const path = u.pathname
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
    if (path === '/api/v1/ai4a/me') return json(200, { id: user, email: users[user] })
    if (path === '/api/v1/datasets' && init.method === 'GET') return json(200, datasets.filter((d) => can(user, d.id, 'read')))
    if (path === '/api/v1/datasets' && init.method === 'POST') {
      let d = datasets.find((x) => x.name === body.name && x.ownerId === user)
      if (!d) {
        d = { id: uuid(next++), name: body.name, ownerId: user }
        datasets.push(d)
        for (const p of ['read', 'write', 'delete', 'share']) acl.push({ user, dataset: d.id, permission: p })
      }
      return json(200, d)
    }
    if (path === '/api/v1/remember') {
      const ds = body.get('datasetId')
      if (!can(user, ds, 'write')) return json(403, { detail: 'denied' })
      data.push({ id: uuid(next++), dataset: ds, text: body.get('raw_data'), createdAt: `2026-12-06T12:00:${String(next).padStart(2, '0')}`, meta: JSON.parse(body.get('external_metadata'))[0] })
      return json(200, { status: 'running' })
    }
    if (path === '/api/v1/recall') {
      if (!body.dataset_ids.every((id) => can(user, id, 'read'))) return json(403, { detail: 'denied' })
      const hits = data.filter((d) => body.dataset_ids.includes(d.dataset) && body.query.split(/\s+/).some((w) => d.text.includes(w)))
      return json(200, hits.slice(0, body.top_k).map((d) => ({ kind: 'chunk', text: d.text, score: 0.3, dataset_id: d.dataset, metadata: { data_id: d.id } })))
    }
    let m = /^\/api\/v1\/datasets\/([^/]+)\/data$/.exec(path)
    if (m) return can(user, m[1], 'read') ? json(200, data.filter((d) => d.dataset === m[1]).map((d) => ({ id: d.id, createdAt: d.createdAt, externalMetadata: d.meta }))) : json(403, {})
    m = /^\/api\/v1\/datasets\/([^/]+)\/data\/([^/]+)\/raw$/.exec(path)
    if (m) return new Response(data.find((d) => d.id === m[2])?.text ?? '', { status: 200 })
    m = /^\/api\/v1\/datasets\/([^/]+)\/data\/([^/]+)$/.exec(path)
    if (m && init.method === 'DELETE') {
      if (!can(user, m[1], 'delete')) return json(403, { detail: 'denied' })
      data.splice(data.findIndex((d) => d.id === m[2]), 1)
      return json(200, {})
    }
    m = /^\/api\/v1\/ai4a\/datasets\/([^/]+)\/members$/.exec(path)
    if (m) {
      if (!can(user, m[1], 'read')) return json(403, {})
      const ids = [...new Set(acl.filter((a) => a.dataset === m[1]).map((a) => a.user))]
      return json(200, ids.map((id) => ({ id, email: users[id], permissions: acl.filter((a) => a.dataset === m[1] && a.user === id).map((a) => a.permission).sort() })))
    }
    // Proposed AI4A endpoint for a member leaving on their own; absent unless the test enables it.
    m = /^\/api\/v1\/ai4a\/datasets\/([^/]+)\/members\/me$/.exec(path)
    if (m && leaveEndpoint && init.method === 'DELETE') {
      for (let i = acl.length - 1; i >= 0; i--) if (acl[i].user === user && acl[i].dataset === m[1]) acl.splice(i, 1)
      return json(200, {})
    }
    if (path === '/api/v1/users/get-user-id') {
      const id = Object.keys(users).find((k) => users[k] === body.email)
      return id ? json(200, { user_id: id }) : json(404, { detail: 'not found' })
    }
    m = /^\/api\/v1\/permissions\/datasets\/([^/]+)$/.exec(path)
    if (m) {
      const permission = u.searchParams.get('permission_name')
      for (const ds of body) {
        if (!can(user, ds, 'share')) return json(403, {})
        if (init.method === 'POST') acl.push({ user: m[1], dataset: ds, permission })
        else for (let i = acl.length - 1; i >= 0; i--) if (acl[i].user === m[1] && acl[i].dataset === ds && acl[i].permission === permission) acl.splice(i, 1)
      }
      return json(200, {})
    }
    return json(404, { detail: 'no route ' + path })
  }
  return { fetcher, datasets, acl, data, calls, can }
}

function setup(options = {}) {
  const server = fakeCognee(options)
  let current = options.token ?? 'tok-1'
  const identity = { accessToken: async ({ force } = {}) => (force && options.refreshTo ? (current = options.refreshTo) : current) }
  const client = createCogneeClient({ endpoint: () => 'https://memory.example', identity: () => identity, fetcher: server.fetcher })
  const memory = createMemoryService({ client, cacheMs: 0 })
  return { server, client, memory }
}

/** Two accounts on one service: `me` (tok-1) creates a team and adds `other` (tok-other). */
async function teamOfTwo(options = {}) {
  const server = fakeCognee({ tokens: ['tok-1', 'tok-other'], ...options })
  const as = (token) => createMemoryService({
    client: createCogneeClient({ endpoint: () => 'https://memory.example', identity: () => ({ accessToken: async () => token }), fetcher: server.fetcher }), cacheMs: 0 })
  const me = as('tok-1'), other = as('tok-other')
  await me.createTeam('量化组')
  const team = (await me.load()).scopes.find((s) => s.scope === 'team')
  await me.addMember(team.id, 'other@example.com')
  return { server, me, other, team }
}

const projectA = { key: 'aaaaaaaaaaaaaaaa', label: 'workbench' }
const projectB = { key: 'bbbbbbbbbbbbbbbb', label: 'other' }

test('dataset names encode the scope; others and foreign personal datasets are ignored', () => {
  assert.deepEqual(parseDatasetName('wb:me'), { scope: 'personal', label: '个人全局' })
  assert.equal(parseDatasetName('wb:team:0123456789abcdef:量化组').scope, 'team')
  assert.equal(parseDatasetName('wb:project:aaaaaaaaaaaaaaaa:workbench').key, 'aaaaaaaaaaaaaaaa')
  assert.equal(parseDatasetName('main_dataset'), null)
  assert.equal(parseDatasetName('wb:project:nothex:x'), null)
  assert.equal(cleanLabel('my repo.v2:x'), 'my_repo·v2-x')
  assert.ok(!/[\s.]/.test(personalProjectName({ key: 'a'.repeat(16), label: 'a b.c' })))
  const scopes = classify([
    { id: uuid(10), name: 'wb:me', ownerId: ME },
    { id: uuid(11), name: 'wb:me', ownerId: OTHER },
    { id: uuid(12), name: projectName(projectA), ownerId: OTHER },
    { id: uuid(13), name: 'unrelated', ownerId: ME },
  ], ME)
  assert.deepEqual(scopes.map((s) => [s.id, s.scope, s.owned]), [[uuid(10), 'personal', true], [uuid(12), 'project', false]])
})

test('project key comes from the Git remote, so different checkouts of one repo share it', async (t) => {
  assert.equal(normalizeRemote('git@github.com:AI4Alpha/Workbench.git'), 'github.com/ai4alpha/workbench')
  assert.equal(normalizeRemote('https://user:pw@github.com/ai4alpha/workbench/'), 'github.com/ai4alpha/workbench')
  assert.equal(normalizeRemote('ssh://git@gitee.com:22/a/b.git'), 'gitee.com/a/b')
  assert.deepEqual(parseRemotes('[core]\n\tbare = false\n[remote "upstream"]\n\turl = u\n[remote "origin"]\n\turl = o\n'), { upstream: 'u', origin: 'o' })
  const root = fs.mkdtempSync(join(os.tmpdir(), 'tm-proj-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const name of ['one', 'two']) {
    fs.mkdirSync(join(root, name, '.git'), { recursive: true })
    fs.mkdirSync(join(root, name, 'src'))
    fs.writeFileSync(join(root, name, '.git', 'config'), `[remote "origin"]\n\turl = ${name === 'one' ? 'git@github.com:o/r.git' : 'https://github.com/O/R'}\n`)
  }
  const one = await projectOf(join(root, 'one', 'src')), two = await projectOf(join(root, 'two'))
  assert.equal(one.key, two.key)
  assert.equal(one.label, 'r')
  fs.mkdirSync(join(root, 'plain'))
  const plain = await projectOf(join(root, 'plain'))
  assert.equal(plain.source, 'path')
  assert.notEqual(plain.key, one.key)
  assert.equal(await projectOf('relative/path'), null)
})

test('save creates the scope on first use; recall covers personal, own project, project and team only for the current project', async () => {
  const { memory, server } = setup()
  await memory.save({ title: 'pref: answer in Chinese', content: 'pref: answer in Chinese', scope: 'personal', project: projectA })
  await memory.save({ title: 'mine A note', content: 'mine A note', project: projectA })
  await memory.save({ title: 'mine B note', content: 'mine B note', project: projectB })
  await memory.save({ title: 'project A note', content: 'project A note', scope: 'project', project: projectA })
  await memory.createTeam('量化组')
  await memory.save({ title: 'team note', content: 'team note', scope: 'team', project: projectA })
  assert.equal(server.datasets.length, 5)
  const inA = await memory.search('note pref', { project: projectA, topK: 20 })
  assert.deepEqual(inA.map((h) => h.text).sort(), ['mine A note', 'pref: answer in Chinese', 'project A note', 'team note'])
  const inB = await memory.search('note pref', { project: projectB, topK: 20 })
  assert.deepEqual(inB.map((h) => h.text).sort(), ['mine B note', 'pref: answer in Chinese', 'team note'])
  const teamOnly = await memory.search('note', { project: projectA, scope: 'team' })
  assert.deepEqual(teamOnly.map((h) => h.scope.scope), ['team'])
  const meta = server.data.find((d) => d.text === 'team note').meta
  assert.deepEqual({ ...meta, memoryId: 'm', createdAt: 't', updatedAt: 't' }, {
    source: 'workbench', format: 2, memoryId: 'm', title: 'team note', description: '', author: 'me@example.com',
    contentHash: createHash('sha256').update('team note').digest('hex'), sessionIds: [], sourcePaths: [], createdAt: 't', updatedAt: 't',
  })
})

test('team saves need a team; several teams need a name', async () => {
  const { memory } = setup()
  await assert.rejects(memory.save({ title: 'x', content: 'x', scope: 'team', project: projectA }), (e) => e.code === 'NO_TEAM')
  await memory.createTeam('甲')
  await memory.createTeam('乙')
  await assert.rejects(memory.save({ title: 'x', content: 'x', scope: 'team', project: projectA }), (e) => e.code === 'TEAM_REQUIRED' && /甲/.test(e.message))
  const saved = await memory.save({ title: 'x', content: 'x', scope: 'team', team: '乙', project: projectA })
  assert.equal(saved.scope.label, '乙')
  await assert.rejects(memory.save({ title: ' ', content: ' ', project: projectA }), (e) => e.code === 'BAD_REQUEST')
  await assert.rejects(memory.save({ title: 'x', content: 'x', scope: 'nope', project: projectA }), (e) => e.code === 'BAD_REQUEST')
})

test('members: add by email, other user sees the shared scope, removal revokes access', async () => {
  const owner = setup()
  await owner.memory.createTeam('量化组')
  await owner.memory.save({ title: 'team rule', content: 'team rule', scope: 'team', project: projectA })
  const team = (await owner.memory.load()).scopes.find((s) => s.scope === 'team')
  await assert.rejects(owner.memory.addMember(team.id, 'nobody@example.com'), (e) => e.code === 'PRINCIPAL_NOT_FOUND')
  await assert.rejects(owner.memory.addMember(team.id, 'me@example.com'), (e) => e.code === 'SELF_SHARE')
  await owner.memory.addMember(team.id, 'Other@Example.com')
  assert.deepEqual((await owner.memory.members(team.id)).map((m) => [m.email, m.role]), [['me@example.com', 'admin'], ['other@example.com', 'writer']])
  assert.ok(owner.server.can(OTHER, team.id, 'read'))
  await owner.memory.removeMember(team.id, OTHER)
  assert.ok(!owner.server.can(OTHER, team.id, 'read'))
  await assert.rejects(owner.memory.removeMember(team.id, ME), (e) => e.code === 'BAD_REQUEST')
})

test('admin role: an admin makes a member admin or plain member; the only admin cannot step down', async () => {
  const { server, me, other, team } = await teamOfTwo()
  await assert.rejects(other.setRole(team.id, OTHER, 'admin'), (e) => e.code === 'FORBIDDEN') // a plain member cannot manage
  await assert.rejects(me.setRole(team.id, ME, 'writer'), (e) => e.code === 'LAST_ADMIN')
  await me.setRole(team.id, OTHER, 'admin')
  assert.deepEqual(['read', 'write', 'delete', 'share'].map((p) => server.can(OTHER, team.id, p)), [true, true, true, true])
  assert.deepEqual((await me.members(team.id)).map((m) => m.role), ['admin', 'admin'])
  // The new admin manages too: steps the creator down to a plain member.
  await other.setRole(team.id, ME, 'writer')
  assert.deepEqual(['read', 'write', 'delete', 'share'].map((p) => server.can(ME, team.id, p)), [true, true, false, false])
  await assert.rejects(other.setRole(team.id, OTHER, 'writer'), (e) => e.code === 'LAST_ADMIN')
  await assert.rejects(other.setRole(team.id, uuid(99), 'admin'), (e) => e.code === 'NOT_FOUND')
  await assert.rejects(other.setRole(team.id, ME, 'owner'), (e) => e.code === 'BAD_REQUEST')
})

test('leave: an admin leaves through the permission API unless last; a member needs the service leave endpoint', async () => {
  const { server, me, other, team } = await teamOfTwo()
  await assert.rejects(me.leave(team.id), (e) => e.code === 'LAST_ADMIN')
  // A plain member cannot revoke their own permissions; without the AI4A endpoint the service answers 404.
  await assert.rejects(other.leave(team.id), (e) => e.code === 'LEAVE_UNSUPPORTED')
  assert.ok(server.calls.some((c) => c.method === 'DELETE' && c.path === `/api/v1/ai4a/datasets/${team.id}/members/me`))
  assert.ok(server.can(OTHER, team.id, 'read'))
  await me.setRole(team.id, OTHER, 'admin')
  await me.leave(team.id)
  assert.ok(!['read', 'write', 'delete', 'share'].some((p) => server.can(ME, team.id, p)))
  assert.equal((await me.load()).scopes.find((s) => s.id === team.id), undefined)
  assert.deepEqual((await other.members(team.id)).map((m) => [m.email, m.role]), [['other@example.com', 'admin']])

  const withEndpoint = await teamOfTwo({ leaveEndpoint: true })
  await withEndpoint.other.leave(withEndpoint.team.id)
  assert.ok(!withEndpoint.server.can(OTHER, withEndpoint.team.id, 'read'))
  assert.deepEqual((await withEndpoint.me.members(withEndpoint.team.id)).map((m) => m.email), ['me@example.com'])
})

test('a plain member cannot edit or upgrade shared memories, so no duplicate is left behind', async () => {
  const { server, me, other, team } = await teamOfTwo()
  await me.add(team.id, { title: 'rule', content: 'rule' })
  const [entry] = await other.entries(team.id)
  await assert.rejects(other.edit(team.id, entry.id, { title: 'rule 2', content: 'rule 2' }), (e) => e.code === 'FORBIDDEN')
  server.data.push({ id: uuid(90), dataset: team.id, text: 'old note', createdAt: '2026-12-01T00:00:00', meta: { source: 'workbench' } })
  await assert.rejects(other.upgrade(team.id, [uuid(90)]), (e) => e.code === 'FORBIDDEN')
  assert.deepEqual(server.data.filter((d) => d.dataset === team.id).map((d) => d.text), ['rule', 'old note'])
  assert.deepEqual(await me.upgrade(team.id, [uuid(90)]), { upgraded: 1, failed: [] })
})

test('summary: memory count of every space and members of shared ones', async () => {
  const { me, team } = await teamOfTwo()
  await me.add(team.id, { title: 'one', content: 'one' })
  await me.add(team.id, { title: 'two', content: 'two' })
  await me.save({ title: 'pref', content: 'pref', scope: 'personal', project: projectA })
  const personal = (await me.load()).scopes.find((s) => s.scope === 'personal')
  const summary = await me.summary()
  assert.deepEqual(summary[team.id], { count: 2, members: [{ id: ME, email: 'me@example.com', role: 'admin' }, { id: OTHER, email: 'other@example.com', role: 'writer' }] })
  assert.deepEqual(summary[personal.id], { count: 1 })
})

test('client: token only in the Authorization header, one forced refresh after 401, clear errors', async () => {
  const { memory, server } = setup({ tokens: ['tok-2'], token: 'tok-1', refreshTo: 'tok-2' })
  await memory.save({ title: 'x', content: 'x', scope: 'personal', project: projectA })
  assert.equal(server.calls[0].auth, 'Bearer tok-1')
  assert.ok(server.calls.some((c) => c.auth === 'Bearer tok-2'))
  assert.equal(server.data.length, 1)
  assert.ok(server.calls.every((c) => !c.path.includes('tok-')))
  const none = createCogneeClient({ endpoint: () => '', identity: () => undefined })
  await assert.rejects(none.me(), (e) => e instanceof MemoryError && e.code === 'NOT_CONFIGURED')
  const anon = createCogneeClient({ endpoint: () => 'https://m.example', identity: () => undefined })
  await assert.rejects(anon.me(), (e) => e.code === 'IDENTITY_REQUIRED')
  const down = createCogneeClient({ endpoint: () => 'https://m.example', identity: () => ({ accessToken: async () => 't' }), fetcher: async () => { throw new TypeError('fetch failed') } })
  await assert.rejects(down.me(), (e) => e.code === 'UNAVAILABLE')
  let tries = 0
  const denied = createCogneeClient({ endpoint: () => 'https://m.example', identity: () => ({ accessToken: async () => 't' }),
    fetcher: async () => { tries += 1; return new Response(JSON.stringify({ detail: 'Dataset x not accessible. [UnauthorizedDataAccessError]' }), { status: 401 }) } })
  await assert.rejects(denied.deleteData('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'), (e) => e.code === 'FORBIDDEN')
  assert.equal(tries, 1)
  assert.equal(serviceBase('http://example.com'), '')
  assert.equal(serviceBase('http://127.0.0.1:8765/'), 'http://127.0.0.1:8765')
  assert.equal(serviceBase('https://u:p@x.example'), '')
})

const recallSettings = { topK: 5, recallTimeoutMs: 2000, residentMemory: true, residentChars: 2000, indexChars: 4000 }

test('each turn starts with resident personal memory plus the memory index, once, and skips quietly on failure', async () => {
  const { memory } = setup()
  await memory.save({ title: 'always answer in Chinese', content: 'always answer in Chinese', scope: 'personal', project: projectA })
  await memory.save({ title: 'Slippage', description: 'Backtest slippage setting', content: 'slippage is two basis points', scope: 'personal_project', project: projectA })
  await memory.save({ title: 'Deploy host', content: 'deploys target the lab host', scope: 'personal_project', project: projectA })
  const shown = []
  const step = createRecallStep({ memory, projectFor: async () => projectA, enabled: () => true, settings: () => recallSettings,
    onContext: (_agent, turn, context) => shown.push({ turn, ...context }) })
  const user = { id: 'u1', role: 'user', content: [{ type: 'text', text: 'what slippage do we use?' }], source: { kind: 'user' } }
  const decision = await step({}, { step: 1, turn: 1, messages: [user] }, async () => ({ kind: 'enter', messages: [user] }))
  assert.equal(decision.messages.length, 2)
  const added = decision.messages[1]
  assert.equal(added.source.kind, SOURCE_KIND)
  const text = added.content[0].text
  // Resident memory is included although the question is unrelated to it.
  assert.match(text, /Personal memory[^\n]*\n- always answer in Chinese/)
  // The index lists titles and descriptions, not bodies: the matching memory first, then the others.
  assert.match(text, /Likely relevant to this turn:\n- #[0-9a-f]{8} \[个人项目「workbench」\] Slippage — Backtest slippage setting \(\d{4}-\d\d-\d\d\)\nOther memories:\n- #[0-9a-f]{8} \[个人项目「workbench」\] Deploy host/)
  assert.doesNotMatch(text, /two basis points|lab host/)
  assert.equal(shown[0].turn, 1)
  assert.equal(shown[0].resident.length, 1)
  assert.equal(shown[0].recalled.length, 1)
  assert.equal(shown[0].recalled[0].text, 'Slippage — Backtest slippage setting')
  const later = await step({}, { step: 2, turn: 1, messages: [user] }, async () => ({ kind: 'enter', messages: [user] }))
  assert.equal(later.messages.length, 1)
  // An unrelated question still gets the resident memory and the index, with nothing marked relevant.
  const other = { ...user, content: [{ type: 'text', text: 'unrelated' }] }
  const residentOnly = await step({}, { step: 1, turn: 2, messages: [other] }, async () => ({ kind: 'enter', messages: [other] }))
  assert.doesNotMatch(residentOnly.messages[1].content[0].text, /Likely relevant/)
  assert.match(residentOnly.messages[1].content[0].text, /\nMemories:\n/)
  // Without resident memory and without any other memory nothing is added.
  const quiet = createRecallStep({ memory, projectFor: async () => projectB, enabled: () => true, settings: () => ({ ...recallSettings, residentMemory: false }) })
  assert.equal((await quiet({}, { step: 1, turn: 3, messages: [other] }, async () => ({ kind: 'enter', messages: [other] }))).messages.length, 1)
  const failing = createRecallStep({
    memory: { search: async () => { throw new MemoryError('UNAVAILABLE', 'down') }, resident: async () => { throw new MemoryError('UNAVAILABLE', 'down') } },
    projectFor: async () => projectA, enabled: () => true, settings: () => recallSettings,
  })
  const kept = await failing({}, { step: 1, turn: 1, messages: [user] }, async () => ({ kind: 'enter', messages: [user] }))
  assert.deepEqual(kept.messages, [user])
  const rejected = await step({}, { step: 1, turn: 1, messages: [user] }, async () => ({ kind: 'reject' }))
  assert.deepEqual(rejected, { kind: 'reject' })
  assert.equal(userQuery([{ role: 'user', source: { kind: 'dsh-mnemon' }, content: [{ type: 'text', text: 'x' }] }]), '')
})

test('resident memory keeps the newest within its budget and is not repeated in the index', () => {
  const resident = [{ id: 'r2', text: 'newest rule' }, { id: 'r1', text: 'x'.repeat(5000) }]
  const team = { scope: 'team', label: '量化组' }
  const hits = [
    { text: 'newest rule', dataId: 'r2', scope: { scope: 'personal', label: '个人全局' } },
    { text: 'team fact body', dataId: 't1aaaaaa-0000', scope: team },
  ]
  const catalog = [{ id: 't1aaaaaa-0000', title: 'team fact', description: '', scope: team, updatedAt: '2026-12-01T00:00:00Z' }]
  const out = renderContext({ project: projectA, resident, hits, catalog, inherited: ['- #t1aaaaaa [团队「量化组」] team fact (2026-12-01)', '- [项目「workbench」] parent only'], residentChars: 1000 })
  assert.deepEqual(out.resident.map((r) => r.id), ['r2'])
  assert.deepEqual(out.recalled.map((h) => h.dataId), ['t1aaaaaa-0000'])
  assert.match(out.text, /Recalled for the parent conversation:\n- \[项目「workbench」\] parent only$/)
  assert.equal(out.text.match(/team fact/g).length, 1)
  assert.equal(out.text.match(/newest rule/g).length, 1)
})

test('the memory service lists resident memory and refreshes it after a write', async () => {
  const server = fakeCognee()
  const client = createCogneeClient({ endpoint: () => 'https://memory.example', identity: () => ({ accessToken: async () => 'tok-1' }), fetcher: server.fetcher })
  const memory = createMemoryService({ client, cacheMs: 60000 })
  assert.deepEqual((await memory.resident()).items, [])
  await memory.save({ title: 'prefers concise answers', content: 'prefers concise answers', scope: 'personal', project: projectA })
  const first = await memory.resident()
  assert.deepEqual(first.items.map((i) => i.text), ['prefers concise answers'])
  const calls = server.calls.length
  await memory.resident()
  assert.equal(server.calls.length, calls) // cached
  assert.equal(memory.cachedScope(first.scope.id).scope, 'personal')
})

test('tools search, read and save in the conversation project; shared saves and deletes ask first', async () => {
  const { memory } = setup()
  const tools = Object.fromEntries(createTools({ memory, projectFor: async () => projectA, sessionOf: () => 'session-1' }).map((tool) => [tool.name, tool]))
  assert.deepEqual(Object.keys(tools).sort(), [TOOL_FORGET, TOOL_READ, TOOL_SAVE, TOOL_SEARCH].sort())
  const saved = await tools[TOOL_SAVE].execute({ title: 'Date format', description: 'Dates in reports', content: 'use UTC+8 dates' }, {})
  assert.equal(saved.scope, 'personal_project')
  const found = await tools[TOOL_SEARCH].execute({ query: 'dates' }, {})
  assert.deepEqual([found.results[0].title, found.results[0].description, found.results[0].excerpts, found.results[0].source_sessions], ['Date format', 'Dates in reports', ['use UTC+8 dates'], ['session-1']])
  // Titles match by keyword too.
  const byTitle = await tools[TOOL_SEARCH].execute({ query: 'format' }, {})
  assert.deepEqual(byTitle.results.map((r) => [r.title, r.matched]), [['Date format', 'title']])
  const read = await tools[TOOL_READ].execute({ ids: [found.results[0].memory_id.slice(0, 8)] }, {})
  assert.deepEqual([read.memories[0].body, read.memories[0].title, read.memories[0].source_sessions], ['use UTC+8 dates', 'Date format', ['session-1']])
  // An update keeps the memory's id, creation time and sources, and adds this conversation.
  const firstId = found.results[0].memory_id
  const before = (await memory.read([firstId]))[0]
  const tools2 = Object.fromEntries(createTools({ memory, projectFor: async () => projectA, sessionOf: () => 'session-2' }).map((tool) => [tool.name, tool]))
  const updated = await tools2[TOOL_SAVE].execute({ title: 'Date format', content: 'use UTC+8 dates, YYYY-MM-DD', replaces: firstId }, {})
  assert.equal(updated.updated, true)
  const [after] = await memory.read([before.memoryId])
  assert.deepEqual([after.body, after.memoryId, after.createdAt, after.sessionIds], ['use UTC+8 dates, YYYY-MM-DD', before.memoryId, before.createdAt, ['session-1', 'session-2']])
  assert.notEqual(after.id, before.id)
  const deleted = await tools[TOOL_FORGET].execute({ dataset_id: found.results[0].dataset_id, memory_id: after.id }, {})
  assert.equal(deleted.deleted, true)
  await assert.rejects(tools[TOOL_SAVE].execute({ content: 'no title' }, {}), (e) => e.code === 'BAD_REQUEST')
  assert.equal(confirmDecision({ name: TOOL_SAVE, arguments: { content: 'x' } }), undefined)
  assert.equal(confirmDecision({ name: TOOL_SAVE, arguments: { content: 'x', scope: 'personal' } }), undefined)
  const askTeam = confirmDecision({ name: TOOL_SAVE, arguments: { content: 'shared fact', scope: 'team', team: '量化组' } })
  assert.equal(askTeam.kind, 'ask')
  assert.match(askTeam.displayReason.zh, /团队记忆「量化组」[\s\S]*shared fact/)
  assert.equal(confirmDecision({ name: TOOL_SAVE, arguments: { content: 'x', scope: 'project' } }).kind, 'ask')
  assert.equal(confirmDecision({ name: TOOL_FORGET, arguments: {} }).kind, 'ask')
  assert.equal(confirmDecision({ name: 'other_tool', arguments: {} }), undefined)
})

test('page route: overview, add, items, edit, delete, team and members; no token in replies', async () => {
  const { memory } = setup()
  const call = async (body, endpoint = 'https://memory.example') => {
    const response = await handleMemoryRequest({ memory, endpoint: () => endpoint, saveEndpoint: async (v) => v },
      new Request('http://dsh/api/team-memory', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
    const text = await response.text()
    assert.ok(!text.includes('tok-'), text)
    return { status: response.status, ...JSON.parse(text) }
  }
  assert.deepEqual((await call({ op: 'overview' }, '')).configured, false)
  assert.equal((await call({ op: 'createTeam', name: '量化组' })).ok, true)
  const overview = await call({ op: 'overview' })
  assert.equal(overview.me.email, 'me@example.com')
  const team = overview.scopes.find((s) => s.scope === 'team')
  assert.equal(team.label, '量化组')
  assert.equal((await call({ op: 'add', datasetId: team.id, title: 'first', text: 'first' })).ok, true)
  let items = (await call({ op: 'items', datasetId: team.id })).items
  assert.deepEqual(items.map((i) => i.text), ['first'])
  assert.equal((await call({ op: 'edit', datasetId: team.id, id: items[0].id, title: 'second', text: 'second' })).ok, true)
  items = (await call({ op: 'items', datasetId: team.id })).items
  assert.deepEqual(items.map((i) => i.text), ['second'])
  assert.equal((await call({ op: 'search', query: 'second' })).results[0].scope.scope, 'team')
  assert.equal((await call({ op: 'delete', datasetId: team.id, id: items[0].id })).ok, true)
  const added = await call({ op: 'addMember', datasetId: team.id, email: 'other@example.com' })
  assert.equal(added.members.length, 2)
  assert.equal(overview.me.id, ME)
  const summary = await call({ op: 'summary' })
  assert.deepEqual(summary.scopes[team.id].members.map((m) => m.role), ['admin', 'writer'])
  const promoted = await call({ op: 'setRole', datasetId: team.id, userId: OTHER, role: 'admin' })
  assert.deepEqual(promoted.members.map((m) => m.role), ['admin', 'admin'])
  const demoted = await call({ op: 'setRole', datasetId: team.id, userId: OTHER, role: 'writer' })
  assert.deepEqual(demoted.members.map((m) => m.role), ['admin', 'writer'])
  assert.equal((await call({ op: 'setRole', datasetId: team.id, userId: OTHER, role: 'owner' })).status, 400)
  const last = await call({ op: 'leave', datasetId: team.id })
  assert.deepEqual([last.status, last.error.code], [409, 'LAST_ADMIN'])
  const missing = await call({ op: 'addMember', datasetId: team.id, email: 'x@example.com' })
  assert.equal(missing.status, 404)
  assert.equal(missing.error.code, 'PRINCIPAL_NOT_FOUND')
  const removed = await call({ op: 'removeMember', datasetId: team.id, userId: OTHER })
  assert.equal(removed.members.length, 1)
  assert.equal((await call({ op: 'items', datasetId: 'not-a-uuid' })).status, 400)
  assert.equal((await call({ op: 'drop' })).status, 400)
  assert.equal((await call({ op: 'deleteScope', datasetId: team.id })).status, 404) // fake server has no dataset DELETE
})

test('config: defaults, https only (http for loopback), bounded numbers', () => {
  const v = (input) => Config['~standard'].validate(input)
  assert.deepEqual(v(undefined).value, {
    endpoint: '', autoRecall: true, topK: 6, recallTimeoutMs: 4000, residentMemory: true, residentChars: 4000,
    indexChars: 4000,
    autoReview: true, reviewDelayMs: 30000, reviewMinIntervalMs: 300000, reviewMaxPerSession: 20, reviewMaxContextChars: 24000, reviewMaxTokens: 16384,
  })
  assert.ok(v({ autoReview: 'yes' }).issues)
  assert.ok(v({ reviewDelayMs: 1000 }).issues)
  assert.equal(v({ endpoint: 'https://memory.example/' }).value.endpoint, 'https://memory.example')
  assert.equal(v({ endpoint: 'http://127.0.0.1:8765' }).value.endpoint, 'http://127.0.0.1:8765')
  assert.ok(v({ endpoint: 'http://memory.example' }).issues)
  assert.ok(v({ topK: 0 }).issues)
  assert.ok(v({ autoRecall: 'yes' }).issues)
})
