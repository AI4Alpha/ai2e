import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildMeta, entryOf, hashOf, keywordScore, parseMnemonNote, planUpgrade, titleFromBody, FORMAT } from '../lib/record.js'
import { parseDraft, createComposer } from '../lib/compose.js'
import { createCogneeClient } from '../lib/cognee-client.js'
import { createMemoryService } from '../lib/memory.js'

// 记忆格式：标题、简介、正文与 id、内容哈希、来源对话/文件、作者、添加与修改时间；迁移来的 dsh-mnemon 笔记的文件头逐项保留。
const NOTE = [
  '【dsh-mnemon 笔记｜workbench 项目｜2026-11-29】Waffo Pancake 收款',
  '（shenzuoqiao 的会话交接笔记）',
  '',
  '---',
  'id: "9b808280-c672-4732-a2a9-6045031e4f41"',
  'title: "Waffo Pancake 个人开发者使用国内支付宝收款：资格、限制与未决核实"',
  'description: "基于 Waffo Pancake 官方文档的个人开发者、支付宝收款要点。"',
  'status: "active"',
  'created_at: "2026-11-29T17:55:25.172Z"',
  'updated_at: "2026-11-30T01:00:00.000Z"',
  'content_hash: "5f99b36a0ba394e31f2c3e4d39891a26b9839f860f26ac95437326266286d271"',
  'source_paths:',
  '  - "plugins/ledger/README.md"',
  'session_ids:',
  '  - "mnemon-review-v1-10ffaf7f"',
  'memory_body_ids:',
  '  []',
  '---',
  '',
  '# Waffo Pancake 个人开发者',
  '',
  '## 结论',
  '个人开发者无需注册公司。',
].join('\n')

test('a dsh-mnemon note keeps every front-matter field; the body loses only the front matter', () => {
  const note = parseMnemonNote(NOTE)
  assert.equal(note.title, 'Waffo Pancake 个人开发者使用国内支付宝收款：资格、限制与未决核实')
  assert.equal(note.description, '基于 Waffo Pancake 官方文档的个人开发者、支付宝收款要点。')
  assert.equal(note.createdAt, '2026-11-29T17:55:25.172Z')
  assert.equal(note.updatedAt, '2026-11-30T01:00:00.000Z')
  assert.deepEqual(note.sessionIds, ['mnemon-review-v1-10ffaf7f'])
  assert.deepEqual(note.sourcePaths, ['plugins/ledger/README.md'])
  assert.deepEqual(note.origin, { kind: 'dsh-mnemon', id: '9b808280-c672-4732-a2a9-6045031e4f41', contentHash: '5f99b36a0ba394e31f2c3e4d39891a26b9839f860f26ac95437326266286d271', status: 'active', memoryBodyIds: [] })
  assert.doesNotMatch(note.body, /content_hash|session_ids|^---/m)
  assert.match(note.body, /^【dsh-mnemon 笔记｜workbench 项目｜2026-11-29】[\s\S]*\n\n# Waffo Pancake 个人开发者\n\n## 结论\n个人开发者无需注册公司。$/)
  assert.equal(parseMnemonNote('plain text\n---\nnot: front\n---'), null, 'no title, no note')
})

test('upgrade plan: notes take their fields, other old memories their first sentence; the stored meta keeps the note times', () => {
  const entry = { id: 'd1', author: 'shen@example.com', createdAt: '2026-12-09T00:00:00.000Z', updatedAt: '2026-12-09T00:00:00.000Z' }
  const plan = planUpgrade(entry, NOTE)
  assert.equal(plan.kind, 'dsh-mnemon')
  assert.equal(plan.createdAt, '2026-11-29T17:55:25.172Z')
  const meta = buildMeta({ title: plan.title, description: plan.description, body: plan.body, sessionIds: plan.sessionIds, sourcePaths: plan.sourcePaths,
    author: plan.author, now: Date.parse(plan.updatedAt), createdAt: plan.createdAt, origin: plan.origin })
  assert.deepEqual([meta.format, meta.createdAt, meta.updatedAt, meta.author, meta.contentHash, meta.origin.id], [FORMAT, plan.createdAt, plan.updatedAt, 'shen@example.com', hashOf(plan.body), '9b808280-c672-4732-a2a9-6045031e4f41'])
  const plain = planUpgrade(entry, '部署面板设置页只要绑定了仓库就显示空白。原因是引用了已删除的 ObjectSync。')
  assert.deepEqual([plain.kind, plain.title, plain.description], ['plain', '部署面板设置页只要绑定了仓库就显示空白。', ''])
  assert.equal(planUpgrade(entry, '  '), null)
  assert.equal(titleFromBody('# 标题行\n正文'), '标题行')
  assert.equal(titleFromBody('x'.repeat(200)).length, 120)
})

test('an edit keeps id, creation time, author and sources; a listed old memory has no title', () => {
  const first = buildMeta({ title: 'A', description: 'd', body: 'one', sessionIds: ['s1'], author: 'a@x', now: Date.parse('2026-12-01T00:00:00Z') })
  const second = buildMeta({ title: 'A2', description: '', body: 'two', sessionIds: ['s2'], author: 'b@x', now: Date.parse('2026-12-02T00:00:00Z'), previous: first })
  assert.deepEqual([second.memoryId, second.createdAt, second.updatedAt, second.author, second.editedBy, second.sessionIds], [first.memoryId, '2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z', 'a@x', 'b@x', ['s1', 's2']])
  const listed = entryOf({ id: 'row', createdAt: '2026-12-03T00:00:00Z', externalMetadata: second })
  assert.deepEqual([listed.title, listed.memoryId, listed.createdAt, listed.format], ['A2', first.memoryId, '2026-12-01T00:00:00.000Z', FORMAT])
  const old = entryOf({ id: 'old', createdAt: '2026-12-03T00:00:00Z', externalMetadata: { source: 'workbench', author: 'a@x' } })
  assert.deepEqual([old.title, old.author, old.format, old.memoryId], [null, 'a@x', 1, 'old'])
  assert.ok(keywordScore({ title: 'Deploy host', description: '' }, 'deploy') > keywordScore({ title: 'x', description: 'deploy notes' }, 'deploy'))
  assert.equal(keywordScore({ title: 'x', description: '' }, 'deploy'), 0)
})

test('compose: the global default model drafts title, description and body, and names the memory it updates', async () => {
  assert.deepEqual(parseDraft('```json\n{"title":"T","description":"D","content":"C","replaces":null}\n```'), { title: 'T', description: 'D', content: 'C', replaces: null })
  assert.equal(parseDraft('no json'), null)
  assert.equal(parseDraft('{"title":"","content":"C"}'), null)

  const ds = '00000000-0000-4000-8000-000000000010'
  const existing = { id: '00000000-0000-4000-8000-000000000020', title: 'Slippage', description: 'Backtest slippage', createdAt: null }
  const memory = { entries: async () => [existing], search: async () => [], match: async () => [existing] }
  const calls = []
  const llm = {
    listModels: async () => [{ provider: 'p', id: 'm', name: 'M' }],
    listProviders: () => [{ id: 'p', name: 'P' }],
    resolveModelInfo: async () => ({ reasoning: null }),
    async *stream(request) {
      calls.push(request)
      yield { type: 'text-delta', text: JSON.stringify({ title: 'Slippage', description: 'Backtest slippage', content: 'slippage is 3 bp', replaces: existing.id }) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const none = createComposer({ memory, getLlm: () => llm, readDefaultModel: () => null })
  await assert.rejects(none.compose(ds, 'slippage is now 3 bp'), (e) => e.code === 'NO_DEFAULT_MODEL')
  const composer = createComposer({ memory, getLlm: () => llm, readDefaultModel: () => ({ provider: 'p', model: 'm' }) })
  const gone = createComposer({ memory, getLlm: () => llm, readDefaultModel: () => ({ provider: 'p', model: 'removed' }) })
  await assert.rejects(gone.compose(ds, 'x'), (e) => e.code === 'MODEL_UNAVAILABLE')
  const result = await composer.compose(ds, 'slippage is now 3 bp')
  assert.deepEqual(result.draft, { title: 'Slippage', description: 'Backtest slippage', content: 'slippage is 3 bp', replaces: { id: existing.id, title: 'Slippage', description: 'Backtest slippage' } })
  assert.equal(result.model, 'p/m')
  assert.equal(calls[0].provider, 'p')
  assert.match(calls[0].messages[0].content[0].text, /"title":"Slippage"[\s\S]*<<<\nslippage is now 3 bp\n>>>/)
})

test('upgrade applies the plan: the note is stored in the new format and the old item removed', async () => {
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const DS = uuid(10)
  const data = [{ id: uuid(20), text: NOTE, createdAt: '2026-12-09T00:00:00', meta: { source: 'workbench', author: 'shen@example.com' } }]
  let next = 30
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  const fetcher = async (url, init) => {
    const path = new URL(url).pathname
    if (path === '/api/v1/ai4a/me') return json({ id: uuid(1), email: 'me@example.com' })
    if (path === '/api/v1/datasets') return json([{ id: DS, name: 'wb:team:abcdefghijklmnop:AI4A', ownerId: uuid(2) }])
    if (path === `/api/v1/ai4a/datasets/${DS}/members`) return json([{ id: uuid(1), email: 'me@example.com', permissions: ['read', 'write', 'delete', 'share'] }])
    if (path === `/api/v1/datasets/${DS}/data`) return json(data.map((d) => ({ id: d.id, createdAt: d.createdAt, externalMetadata: d.meta })))
    let m = new RegExp(`^/api/v1/datasets/${DS}/data/([^/]+)/raw$`).exec(path)
    if (m) return new Response(data.find((d) => d.id === m[1]).text)
    m = new RegExp(`^/api/v1/datasets/${DS}/data/([^/]+)$`).exec(path)
    if (m && init.method === 'DELETE') { data.splice(data.findIndex((d) => d.id === m[1]), 1); return json({}) }
    if (path === '/api/v1/remember') { data.push({ id: uuid(next++), text: init.body.get('raw_data'), createdAt: '2026-12-22T00:00:00', meta: JSON.parse(init.body.get('external_metadata'))[0] }); return json({}) }
    return new Response('{}', { status: 404 })
  }
  const memory = createMemoryService({ client: createCogneeClient({ endpoint: () => 'https://m.example', identity: () => ({ accessToken: async () => 't' }), fetcher }), cacheMs: 0 })
  const { plan } = await memory.upgradePlan(DS)
  assert.deepEqual(plan.map((p) => [p.kind, p.title]), [['dsh-mnemon', 'Waffo Pancake 个人开发者使用国内支付宝收款：资格、限制与未决核实']])
  assert.deepEqual(await memory.upgrade(DS, [plan[0].id]), { upgraded: 1, failed: [] })
  assert.equal(data.length, 1)
  const [stored] = data
  assert.doesNotMatch(stored.text, /content_hash/)
  assert.deepEqual([stored.meta.title, stored.meta.author, stored.meta.createdAt, stored.meta.updatedAt, stored.meta.sessionIds, stored.meta.origin.contentHash.slice(0, 8)],
    [plan[0].title, 'shen@example.com', '2026-11-29T17:55:25.172Z', '2026-11-30T01:00:00.000Z', ['mnemon-review-v1-10ffaf7f'], '5f99b36a'])
  assert.deepEqual((await memory.upgradePlan(DS)).plan, [], 'nothing left to upgrade')
})
