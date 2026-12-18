import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createRoutes } from '../index.js'
import { ROUTE, TransferService } from '../lib/service.js'
import { makeMachine, tmpdir } from './helpers.mjs'

async function ndjson(res) {
  const lines = (await res.text()).trim().split('\n').map((l) => JSON.parse(l))
  return { progress: lines.filter((l) => l.type === 'progress'), outcome: lines.find((l) => l.type === 'outcome') }
}
const post = (body) => new Request('http://x' + ROUTE, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('路由：导出 → 下载 → 上传 → 预览 → 导入', async () => {
  const src = await makeMachine(await tmpdir('et-src-'))
  const r1 = createRoutes(new TransferService(src.env))
  const inv = await (await r1[ROUTE + '/inventory'].fetch(new Request('http://x'))).json()
  assert.equal(inv.ok, true)
  // 未确认隐私时拒绝
  const denied = await r1[ROUTE + '/export'].fetch(post({ selection: { data: ['dsh/review'] } }))
  assert.equal(denied.status, 400)
  const exp = await ndjson(await r1[ROUTE + '/export'].fetch(post({ privacyAcknowledged: true, selection: { profile: true, localPlugins: true, data: ['dsh/review'], workspaces: { ws1: { files: true, sessions: true } } } })))
  assert.equal(exp.outcome.ok, true, JSON.stringify(exp.outcome))
  assert.ok(exp.progress.length > 0)
  const name = exp.outcome.value.name
  assert.match(name, /^dsh-environment-test-\d{8}-\d{6}\.tar\.gz$/)
  assert.equal((await r1[ROUTE + '/download'].fetch(new Request('http://x' + ROUTE + '/download?name=../../etc/passwd'))).status, 404)
  const dl = await r1[ROUTE + '/download'].fetch(new Request('http://x' + ROUTE + '/download?name=' + name))
  assert.equal(dl.status, 200)
  const bytes = Buffer.from(await dl.arrayBuffer())
  assert.equal(bytes.length, exp.outcome.value.size)

  const dst = await makeMachine(await tmpdir('et-dst-'), { withContent: false })
  const service = new TransferService(dst.env)
  const r2 = createRoutes(service)
  assert.equal((await r2[ROUTE + '/upload'].fetch(new Request('http://x', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' }))).status, 415)
  const up = await ndjson(await r2[ROUTE + '/upload'].fetch(new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes })))
  assert.equal(up.outcome.ok, true, JSON.stringify(up.outcome))
  const { stageId, options, summary } = up.outcome.value
  assert.equal(summary.kind, 'migration')
  assert.deepEqual(fs.readdirSync(service.dirs.incoming), [])
  const pv = await (await r2[ROUTE + '/preview'].fetch(post({ stageId, options: { ...options, installDependencies: false } }))).json()
  assert.equal(pv.ok, true)
  assert.deepEqual(pv.summary.blockers, [])
  assert.equal((await r2[ROUTE + '/apply'].fetch(post({ stageId, options }))).status, 400) // 未确认
  const ap = await ndjson(await r2[ROUTE + '/apply'].fetch(post({ stageId, options: { ...options, installDependencies: false }, confirm: true })))
  assert.equal(ap.outcome.ok, true, JSON.stringify(ap.outcome))
  assert.equal(ap.outcome.value.result.ok, true, JSON.stringify(ap.outcome.value.result))
  assert.equal(dst.persistence.sessions.size, 1)
  const state = await (await r2[ROUTE + '/state'].fetch(new Request('http://x'))).json()
  assert.equal(state.rollbacks.length, 1)
  assert.equal(state.stages.length, 0)
  // 暂存包用完即删
  assert.equal((await (await r2[ROUTE + '/preview'].fetch(post({ stageId }))).json()).error.code, 'stage-missing')
})

test('DSH 版本：环境变量缺失时从启动参数中的 @deepseek-ai/dsh 包读取', async () => {
  const { dshVersion } = await import('../index.js')
  const root = await tmpdir()
  const dsh = root + '/app/dsh'
  fs.mkdirSync(dsh + '/lib', { recursive: true })
  fs.writeFileSync(dsh + '/package.json', JSON.stringify({ name: '@deepseek-ai/dsh', version: '9.9.9-rc.1' }))
  fs.writeFileSync(root + '/app/package.json', JSON.stringify({ name: 'other', version: '1.0.0' }))
  assert.equal(dshVersion({}, ['/usr/bin/node', dsh + '/lib/bin.js']), '9.9.9-rc.1')
  // 桌面版：参数是 app.asar/dsh 目录，CLI 包在其 node_modules/@deepseek-ai/dsh
  const asar = root + '/asar/dsh'
  fs.mkdirSync(asar + '/node_modules/@deepseek-ai/dsh', { recursive: true })
  fs.writeFileSync(asar + '/node_modules/@deepseek-ai/dsh/package.json', JSON.stringify({ name: '@deepseek-ai/dsh', version: '1.2.3' }))
  assert.equal(dshVersion({}, ['/x/host/index.js', asar]), '1.2.3')
  assert.equal(dshVersion({}, ['/nowhere']), null)
})

test('单任务槽：运行中的任务拒绝并发请求', async () => {
  const m = await makeMachine(await tmpdir())
  const service = new TransferService(m.env)
  const claim = service.claim('export')
  const r = createRoutes(service)
  const res = await r[ROUTE + '/inventory'].fetch(new Request('http://x'))
  assert.equal(res.status, 409)
  claim.release()
  assert.equal((await r[ROUTE + '/inventory'].fetch(new Request('http://x'))).status, 200)
})
