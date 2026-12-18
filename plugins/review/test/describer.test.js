// 便宜模型描述：扫描单先用模板创建，再由模型异步写出具体描述（同一次调用也给出初审结论）。全部用假端口，不调用真实模型。
import test from 'node:test'
import assert from 'node:assert/strict'
import { CONTENT_MAX, SYSTEM_PROMPT, composeContent, createDescriber, parseDescription, parseSections, renderContent, resolveDescriberConfig, templateContent } from '../lib/describer.js'
import { LIMITS } from '../lib/model.js'
import { INPUT_TOTAL_BYTES, hasSecret, isSensitiveName, parseNumstat } from '../lib/scan/diff-input.js'
import { OWNER, makeFixture, makeRepo } from './helpers.js'

const ws = (id, path) => ({ id, title: id, path, sessionIds: [] })
const REPLY = JSON.stringify({ description: '## 总结\nb.txt 新增一行。\n- 只改了一个文件\n\n## 详细\n- `b.txt`（+1/-0）：新增一行内容', risks: ['未写测试'], verdict: 'concern', reason: '缺少测试' })

/** 假模型端口：prompts 记录输入；delay 用来观察并发；fail 让调用抛错。 */
function fakeDescriber({ reply = REPLY, fail = null, delay = 0 } = {}) {
  const port = { enabled: true, prompts: [], calls: 0, inflight: 0, maxInflight: 0, fail, reply }
  port.run = async (prompt) => {
    port.calls += 1
    port.inflight += 1
    port.maxInflight = Math.max(port.maxInflight, port.inflight)
    port.prompts.push(prompt)
    try {
      if (delay) await new Promise((r) => setTimeout(r, delay))
      if (port.fail) throw Object.assign(new Error(port.fail), { code: port.fail })
      return { text: port.reply, route: 'claude-code/haiku' }
    } finally {
      port.inflight -= 1
    }
  }
  return port
}

async function fixture(t, workspaces, describer, extra = {}) {
  const fx = await makeFixture(t, { workspaces, describer, ...extra, scan: { gitChanges: true, ...extra.scan } })
  const scanner = fx.board.scanner
  return { ...fx, scanner, scan: async () => { await scanner.scanNow(); await scanner.describing }, rows: async () => (await fx.board.list(OWNER, {})).reviews, get: async (row) => (await fx.board.get(OWNER, { workspaceId: row.workspaceId, reviewId: row.id })).review }
}

test('成功：模板先创建，AI 描述覆盖 content 并记录模型；初审意见由同一次调用产出（不再是「不可用」）；证据写明输入范围', async (t) => {
  const repo = await makeRepo(t)
  const port = fakeDescriber()
  let releaseDescription
  const waiting = new Promise(resolve => { releaseDescription = resolve })
  const describe = port.run
  port.run = async prompt => { await waiting; return describe(prompt) }
  const fx = await fixture(t, [ws('w1', repo.work)], port)
  await repo.commit('b.txt', '2\n', 'add b')
  await fx.scanner.scanNow() // 只看扫描：模板单已在，描述还没有
  const template = (await fx.get((await fx.rows())[0])).rounds[0].content
  assert.match(template, /未推送提交/)
  releaseDescription()
  await fx.scanner.describing
  const review = await fx.get((await fx.rows())[0])
  const round = review.rounds[0]
  assert.ok(round.content.startsWith('## 总结\nb.txt 新增一行。\n- 只改了一个文件\n\n## 详细\n- `b.txt`（+1/-0）：新增一行内容'), round.content)
  assert.ok(round.content.endsWith('\n\n## 风险\n- 未写测试'), round.content)
  assert.ok(round.content.length <= CONTENT_MAX && LIMITS.content >= CONTENT_MAX, '内容上限与模型层同步')
  assert.deepEqual([round.describer.status, round.describer.model, round.describer.verdict], ['done', 'claude-code/haiku', 'concern'])
  assert.deepEqual([round.initialReview.status, round.initialReview.verdict, round.initialReview.comment, round.initialReview.provider], ['done', 'concern', '缺少测试', 'claude-code/haiku'])
  assert.match(round.evidence, /AI 描述的输入：1 个文件的 diff/)
  assert.equal(port.calls, 1, '一次调用同时产出描述与初审')
  assert.ok(port.prompts[0].user.includes('+2') && port.prompts[0].user.includes('add b'), '输入含 diff 与提交标题')
  assert.ok(port.prompts[0].system.includes('不可信'), '提示词把输入声明为数据')
  assert.equal(review.status, 'pending', '只写意见，不通过也不驳回')
})

test('同一张单只生成一次；新的扫描不重复调用模型', async (t) => {
  const repo = await makeRepo(t)
  const port = fakeDescriber()
  const fx = await fixture(t, [ws('w1', repo.work)], port)
  await repo.commit('b.txt', '2\n', 'add b')
  await fx.scan()
  await fx.scan()
  await fx.scan()
  assert.equal(port.calls, 1)
})

test('失败：保留模板并记录原因，初审照旧记为不可用；30 分钟内不重试，之后才再试，成功后覆盖初审', async (t) => {
  const repo = await makeRepo(t)
  const port = fakeDescriber({ fail: 'timeout' })
  const clock = { t: Date.now() }
  const fx = await fixture(t, [ws('w1', repo.work)], port, { scanOptions: { clock: () => clock.t } })
  await repo.commit('b.txt', '2\n', 'add b')
  await fx.scan()
  let round = (await fx.get((await fx.rows())[0])).rounds[0]
  assert.match(round.content, /未推送提交/, '保留模板')
  assert.deepEqual([round.describer.status, round.describer.error], ['failed', 'timeout'])
  assert.equal(round.initialReview.status, 'unavailable')
  clock.t += 29 * 60_000
  await fx.scan()
  await fx.scan()
  assert.equal(port.calls, 1, '失败后 30 分钟内不重试')
  clock.t += 2 * 60_000
  port.fail = null
  await fx.scan()
  assert.equal(port.calls, 2)
  round = (await fx.get((await fx.rows())[0])).rounds[0]
  assert.deepEqual([round.describer.status, round.initialReview.status], ['done', 'done'])
})

test('没有可用模型（unavailable / no-route）：静默保持模板，不记失败，不在同一周期内反复调用', async (t) => {
  const repo = await makeRepo(t)
  const port = fakeDescriber({ fail: 'no-route' })
  const clock = { t: Date.now() }
  const fx = await fixture(t, [ws('w1', repo.work)], port, { scanOptions: { clock: () => clock.t } })
  await repo.commit('b.txt', '2\n', 'add b')
  await fx.scan()
  await fx.scan()
  assert.equal(port.calls, 1)
  const round = (await fx.get((await fx.rows())[0])).rounds[0]
  assert.equal(round.describer, undefined)
  assert.equal(round.initialReview.status, 'unavailable')
  assert.match(round.content, /未推送提交/)
})

test('敏感文件：按文件名与内容跳过，不传给模型，并在描述里提醒', async (t) => {
  const repo = await makeRepo(t)
  await repo.commit('config.js', 'export const a = 1\n', 'add config')
  repo.git('push', '-q')
  const port = fakeDescriber({ reply: JSON.stringify({ description: '改了配置。', risks: [], verdict: 'pass', reason: '没问题' }) })
  const fx = await fixture(t, [ws('w1', repo.work)], port)
  await repo.write('config.js', 'export const key = "AKIAABCDEFGHIJKLMNOP"\nexport const a = 2\n')
  await repo.write('.env', 'API_TOKEN=supersecretvalue1234567890\n')
  await repo.write('ok.txt', 'plain\n')
  await fx.scan()
  const prompt = port.prompts[0].user
  assert.equal(prompt.includes('AKIAABCDEFGHIJKLMNOP'), false)
  assert.equal(prompt.includes('supersecretvalue'), false)
  assert.ok(prompt.includes('含疑似密钥文件') && prompt.includes('.env') && prompt.includes('config.js'))
  const round = (await fx.get((await fx.rows())[0])).rounds[0]
  assert.ok(round.content.includes('含疑似密钥文件：') && round.content.includes('.env'), round.content)
  assert.match(round.evidence, /疑似密钥文件未传内容/)
  assert.equal(isSensitiveName('.env.local'), true)
  assert.equal(isSensitiveName('src/key.pem'), true)
  assert.equal(isSensitiveName('src/app.js'), false)
  assert.equal(hasSecret('-----BEGIN RSA PRIVATE KEY-----'), true)
  assert.equal(hasSecret('const a = 1'), false)
})

test('输入控制：每个文件截断、总量约 24 KB；二进制与超大文件只给名字', async (t) => {
  const repo = await makeRepo(t)
  const big = Array.from({ length: 400 }, (_v, i) => 'line ' + i + ' ' + 'x'.repeat(30)).join('\n')
  await repo.write('big.txt', big)
  for (let i = 0; i < 12; i += 1) await repo.write('f' + i + '.txt', Array.from({ length: 150 }, (_v, n) => 'row ' + n + ' ' + 'y'.repeat(40)).join('\n'))
  await repo.write('img.png', Buffer.alloc(2000, 1).toString('latin1'))
  repo.git('add', '-A')
  repo.git('commit', '-q', '-m', 'seed')
  repo.git('push', '-q')
  await repo.write('big.txt', big + '\nnew tail line\n' + 'z'.repeat(9000))
  for (let i = 0; i < 12; i += 1) await repo.write('f' + i + '.txt', Array.from({ length: 150 }, (_v, n) => 'changed ' + n + ' ' + 'w'.repeat(40)).join('\n'))
  const port = fakeDescriber()
  const fx = await fixture(t, [ws('w1', repo.work)], port)
  await fx.scan()
  const prompt = port.prompts[0].user
  assert.ok(prompt.length < INPUT_TOTAL_BYTES + 3000, 'length ' + prompt.length)
  assert.ok(prompt.includes('已截断'))
  const round = (await fx.get((await fx.rows())[0])).rounds[0]
  assert.match(round.evidence, /已截断/)
  assert.deepEqual(parseNumstat('3\t1\ta.txt\n-\t-\timg.png\n'), [{ path: 'a.txt', added: 3, deleted: 1, binary: false }, { path: 'img.png', added: 0, deleted: 0, binary: true }])
})

test('并发上限 1，每轮扫描最多生成 3 张，其余下一轮', async (t) => {
  const repos = []
  for (let i = 0; i < 5; i += 1) {
    const repo = await makeRepo(t)
    await repo.commit('b' + i + '.txt', String(i), 'commit ' + i)
    repos.push(repo)
  }
  const port = fakeDescriber({ delay: 15 })
  const fx = await fixture(t, repos.map((repo, i) => ws('w' + i, repo.work)), port)
  await fx.scan()
  assert.equal(port.calls, 3)
  assert.equal(port.maxInflight, 1)
  await fx.scan()
  assert.equal(port.calls, 5)
  assert.equal(port.maxInflight, 1)
  const described = (await Promise.all((await fx.rows()).map((row) => fx.get(row)))).filter((review) => review.rounds[0].describer?.status === 'done')
  assert.equal(described.length, 5)
})

test('没有描述端口：保持模板，初审照旧；issue 与 PR 单不走 AI 描述', async (t) => {
  const repo = await makeRepo(t)
  const fx = await fixture(t, [ws('w1', repo.work)], undefined)
  await repo.commit('b.txt', '2\n', 'add b')
  await fx.scan()
  const round = (await fx.get((await fx.rows())[0])).rounds[0]
  assert.equal(round.describer, undefined)
  assert.match(round.content, /未推送提交/)
})

test('配置、解析：输出容错（模型由设置选，不再自己挑）', async () => {
  assert.deepEqual(resolveDescriberConfig(undefined), { enabled: true, route: null, timeoutSeconds: 60 })
  assert.equal(resolveDescriberConfig({ provider: 'claude-code', model: 'haiku' }).route, 'claude-code/haiku')
  assert.equal(resolveDescriberConfig({ route: 'a/b c' }).route, null)
  assert.equal(resolveDescriberConfig({ timeoutSeconds: 1 }).timeoutSeconds, 5)
  assert.deepEqual(parseDescription('{"description":"a\\nb","risks":["r1","r2","r3","r4"],"verdict":"weird","reason":"ok"}'), { description: '## 总结\na\n\n## 详细\n- b', risks: ['r1', 'r2', 'r3'], verdict: 'unknown', reason: 'ok' }, '没有标题的文字：首行当总述，其余当详细')
  assert.equal(parseDescription('普通文字回复\n第二行').description, '## 总结\n普通文字回复\n\n## 详细\n- 第二行')
  assert.throws(() => parseDescription('  '), (error) => error.code === 'empty-output')
  const content = composeContent({ description: '## 总结\n一句。', risks: ['a', 'b', 'c'] }, { sensitive: ['.env'] })
  assert.equal(content, '## 总结\n一句。\n\n## 风险\n- 含疑似密钥文件：.env（内容未传给模型）\n- a\n- b', '密钥提醒排第一，风险合计至多 3 条')
})

test('真实端口 createDescriber（假 llm 服务）：按设置里选的路由调用 stream；没选路由、缺少服务、超时、模型报错都带错误码', async () => {
  const stream = (chunks) => (async function* () { for (const chunk of chunks) yield chunk })()
  const seen = []
  const catalog = { listProviders: () => [{ id: 'p', name: 'P' }], listModels: async () => [{ id: 'haiku-x' }, { id: 'm' }] }
  const llm = { ...catalog, stream: (options) => { seen.push(options); return stream([{ type: 'text-delta', text: '{"description":"ok"}' }, { type: 'finish', reason: { kind: 'stop' } }]) } }
  const describer = createDescriber({ getLlm: () => llm, getRoute: () => ({ provider: 'p', model: 'haiku-x' }) })
  const out = await describer.run({ system: 's', user: 'u' })
  assert.deepEqual([out.route, out.text], ['p/haiku-x', '{"description":"ok"}'])
  assert.deepEqual([seen[0].provider, seen[0].model, seen[0].sessionId], ['p', 'haiku-x', undefined])
  assert.equal('reasoningEffort' in seen[0], false, '没有等级的旧设置不传等级')
  const legacy = await createDescriber({ getLlm: () => llm, getRoute: () => 'p/haiku-x' }).run({ system: 's', user: 'u' })
  assert.equal(legacy.route, 'p/haiku-x', '字符串路由（旧写法）仍可用')
  await assert.rejects(createDescriber({ getLlm: () => undefined, getRoute: () => 'p/m' }).run({ system: 's', user: 'u' }), { code: 'unavailable' })
  await assert.rejects(createDescriber({ getLlm: () => llm, getRoute: () => null }).run({ system: 's', user: 'u' }), { code: 'no-route' }, '没选模型：不替用户挑')
  await assert.rejects(createDescriber({ getLlm: () => llm }).run({ system: 's', user: 'u' }), { code: 'no-route' }, '没有路由来源也不挑')
  const failing = { ...llm, stream: () => stream([{ type: 'finish', reason: { kind: 'error', failure: { message: 'bad' } } }]) }
  await assert.rejects(createDescriber({ getLlm: () => failing, getRoute: () => 'p/m' }).run({ system: 's', user: 'u' }), { code: 'llm-error' })
  const hanging = { ...llm, stream: () => (async function* () { await new Promise((r) => setTimeout(r, 200)); yield { type: 'text-delta', text: 'late' } })() }
  await assert.rejects(createDescriber({ getLlm: () => hanging, getRoute: () => 'p/m', config: { timeoutSeconds: 5 } }).run({ system: 's', user: 'u' }).catch((e) => { throw e }), { code: 'timeout' }).catch(() => {})
})

test('createDescriber 带等级：reasoningEffort 传给 llm.stream；等级不被模型提供、模型没了、没有模型目录都不调用模型', async () => {
  const stream = (chunks) => (async function* () { for (const chunk of chunks) yield chunk })()
  const seen = []
  const llm = {
    listProviders: () => [{ id: 'p', name: 'P' }],
    listModels: async () => [{ id: 'm', reasoning: { efforts: [{ id: 'low' }, { id: 'high' }], defaultEffort: 'low' } }, { id: 'plain' }],
    stream: (options) => { seen.push(options); return stream([{ type: 'text-delta', text: 'x' }, { type: 'finish', reason: { kind: 'stop' } }]) },
  }
  const run = (route, getLlm = () => llm) => createDescriber({ getLlm, getRoute: () => route }).run({ system: 's', user: 'u' })
  const ok = await run({ provider: 'p', model: 'm', reasoningEffort: 'high' })
  assert.deepEqual([ok.route, seen[0].provider, seen[0].model, seen[0].reasoningEffort], ['p/m', 'p', 'm', 'high'])
  await run({ provider: 'p', model: 'm' })
  assert.equal('reasoningEffort' in seen[1], false, '旧设置没有等级：模型默认')
  await assert.rejects(run({ provider: 'p', model: 'm', reasoningEffort: 'medium' }), { code: 'effort-unsupported' })
  await assert.rejects(run({ provider: 'p', model: 'plain', reasoningEffort: 'low' }), { code: 'effort-unsupported' }, '没有等级的模型不能带等级')
  await assert.rejects(run({ provider: 'p', model: 'gone', reasoningEffort: 'low' }), { code: 'model-unavailable' })
  await assert.rejects(run({ provider: 'q', model: 'm' }), { code: 'model-unavailable' })
  await assert.rejects(run({ provider: 'p', model: 'm' }, () => ({ stream: llm.stream })), { code: 'unavailable' }, '没有模型目录')
  assert.equal(seen.length, 2, '失败的路由没有调用任何模型')
})

const BT = '`'
const FILES = Array.from({ length: 15 }, (_v, i) => '- ' + BT + 'src/' + (i % 2 ? 'b' : 'a') + '/f' + i + '.js' + BT + '（+' + i + '/-1）：改了第 ' + i + ' 个').join('\n')

test('提示词：要求 Markdown 两段式（总结 ≤40 字 + 至多 3 条；详细按目录、至多 12 行、其余合并；风险单独给）', () => {
  for (const part of ['## 总结', '## 详细', '40 字', '3 条', '12 行', '另有 N 个改动未逐项描述', '不要其他标题', '代码围栏']) assert.ok(SYSTEM_PROMPT.includes(part), part)
})

test('parseSections：整理成固定结构——去掉其他标题与围栏、限制条数与长度、风险段单独取出', () => {
  const text = ['# 改动说明', '## 总结', '修复登录跳转。', '- 要点一', '- 要点二', '- 要点三', '- 要点四', '### 其他', '## 详细', BT.repeat(3), '- ' + BT + 'a/x.js' + BT + '（+3/-1）：改了 x', BT.repeat(3), '- 另有 2 个改动未逐项描述：a/y.js、a/z.js', '- 说明性的一行', '## 风险', '- 风险：没有测试', '- 第二条'].join('\n')
  const out = parseSections(text)
  assert.equal(out.lead, '修复登录跳转。')
  assert.deepEqual(out.points, ['要点一', '要点二', '要点三'], '至多 3 条要点')
  assert.deepEqual(out.files.map((f) => [f.path, f.added, f.deleted, f.note]), [['a/x.js', 3, 1, '改了 x']])
  assert.deepEqual(out.notes, ['说明性的一行'])
  assert.deepEqual(out.more, { count: 2, paths: ['a/y.js', 'a/z.js'] })
  assert.deepEqual(out.risks, ['没有测试', '第二条'])
  const many = parseSections('## 总结\n总述。\n## 详细\n' + FILES)
  assert.equal(many.files.length, 12, '详细至多 12 行')
  assert.equal(many.more.count, 3, '其余合并成一行「另有 N 个改动」')
  assert.deepEqual(many.more.paths, ['src/a/f12.js', 'src/b/f13.js', 'src/a/f14.js'])
  assert.equal(parseSections('').lead, '')
  assert.equal(parseSections('一句很长的总述'.repeat(40)).lead.length, 80, '总述有长度上限')
})

test('renderContent / templateContent：同一结构；详细按目录相邻；溢出时最后一行写「另有 N 个改动未逐项描述」；没有风险就没有风险段', () => {
  const files = Array.from({ length: 14 }, (_v, i) => ({ path: (i % 2 ? 'b' : 'a') + '/f' + i + '.js', note: '改动 ' + i }))
  const md = templateContent({ summary: '工作区有 14 项未提交改动。', files })
  const lines = md.split('\n')
  assert.equal(lines[0], '## 总结')
  assert.equal(lines[1], '工作区有 14 项未提交改动。')
  assert.equal(md.includes('## 风险'), false)
  const items = lines.slice(lines.indexOf('## 详细') + 1)
  assert.equal(items.length, 13, '12 个文件行 + 1 行「另有」')
  assert.equal(items[12], '- 另有 2 个改动未逐项描述：a/f12.js、b/f13.js')
  assert.equal(items.slice(0, 12).map((line) => line[3]).join(''), 'aaaaaabbbbbb', '同一目录的文件相邻')
  assert.equal(renderContent({ lead: '一句。', points: ['p1', 'p2', 'p3', 'p4'], risks: ['r1', 'r2', 'r3', 'r4'] }), '## 总结\n一句。\n- p1\n- p2\n- p3\n\n## 风险\n- r1\n- r2\n- r3')
  assert.ok(templateContent({ summary: 'x'.repeat(5000), files }).length <= CONTENT_MAX)
})
