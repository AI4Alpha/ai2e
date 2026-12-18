import test from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { Coordinator } from '../lib/coordinator.js'
import { FileStateStore } from '../lib/store.js'
import { authorized, quiet, tempDir } from './helpers.mjs'
import { COLLEAGUE } from './mock-linear.mjs'

async function started(options = {}) {
  const m = await authorized(options)
  m.linear.addIssue({ id: 'i1', identifier: 'A4A-1' })
  await m.coordinator.runRound()
  return m
}

function restart(m, store = m.store) {
  return new Coordinator({ api: m.linear, auth: m.auth, owner: m.owner, store, host: m.host,
    models: m.models, logger: quiet, clock: m.coordinator.clock, config: m.coordinator.config })
}

test('concurrent identical and paraphrased explicit requests share one outstanding comment', async () => {
  const m = await started()
  const before = m.linear.appComments('i1').length
  const results = await Promise.all([
    m.coordinator.requestHuman('sess-1', '是否采用独立审核队列？'),
    m.coordinator.requestHuman('sess-1', '是否采用独立审核队列？'),
    m.coordinator.requestHuman('sess-1', '请确认采用单独的审核队列'),
  ])
  assert.equal(new Set(results.map((r) => r.commentId)).size, 1)
  assert.equal(m.linear.appComments('i1').length, before + 1)
  assert.equal(results.filter((r) => r.deduplicated).length, 2)
  assert.equal((await m.coordinator.record('i1')).phase, 'human')
  assert.equal(m.coordinator.humanRequestChains.size, 0)
})

test('unanswered retry returns saved comment after restart and beyond automatic interval', async (t) => {
  const root = await tempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  let now = Date.parse('2026-11-22T00:00:00Z')
  const m = await started({ store: new FileStateStore(root), clock: () => now })
  const first = await m.coordinator.requestHuman('sess-1', '确认范围')
  const saved = (await m.coordinator.record('i1')).humanRequest
  assert.ok(saved.id)
  assert.equal(saved.result.commentId, first.commentId)
  now += 86400_000
  const coordinator = restart(m, new FileStateStore(root))
  m.linear.unreachable = true
  const retried = await coordinator.requestHuman('sess-1', '请再次确认此次范围')
  assert.equal(retried.commentId, first.commentId)
  assert.equal(retried.deduplicated, true)
  assert.equal((await coordinator.record('i1')).humanRequest.id, saved.id)
})

test('fresh owner feedback must be delivered before a new business round', async () => {
  const m = await started()
  const old = m.linear.addComment('i1', { body: '此前意见' })
  await m.coordinator.runRound()
  const first = await m.coordinator.requestHuman('sess-1', '是否采用？')
  assert.equal((await m.coordinator.record('i1')).humanRequest.ownerCommentWatermark.id, old.id)
  const reply = m.linear.addComment('i1', { body: '采用' })
  assert.equal((await m.coordinator.requestHuman('sess-1', '是否采用？')).commentId, first.commentId)
  const deliver = m.host.deliver.bind(m.host)
  m.host.deliver = async () => { throw new Error('delivery offline') }
  await m.coordinator.runRound()
  assert.ok((await m.coordinator.record('i1')).pending.length)
  assert.equal((await m.coordinator.requestHuman('sess-1', '现在需要新的确认')).commentId, first.commentId)
  m.host.deliver = deliver
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).pending.length, 0)
  const restarted = restart(m)
  const next = await restarted.requestHuman('sess-1', '是否采用？')
  assert.notEqual(next.commentId, first.commentId)
  const state = await restarted.record('i1')
  assert.equal(state.humanRequest.round, 2)
  assert.equal(state.humanRequest.ownerCommentWatermark.id, reply.id)
  const repeated = await restarted.requestHuman('sess-1', '第二轮重试')
  assert.equal(repeated.commentId, next.commentId)
})

test('old owner feedback, colleague reply and state-only resume do not reopen a request', async () => {
  const m = await started()
  m.linear.addComment('i1', { body: '旧意见' })
  await m.coordinator.runRound()
  const first = await m.coordinator.requestHuman('sess-1', '问题一')
  m.linear.addComment('i1', { body: '同事回复', author: COLLEAGUE })
  m.linear.issues.get('i1').stateId = 's-progress'
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
  const again = await m.coordinator.requestHuman('sess-1', '问题一近义改写')
  assert.equal(again.commentId, first.commentId)
  assert.equal(again.deduplicated, true)
})

test('owner watermark distinguishes equal-timestamp comments by identity', async () => {
  const m = await started()
  const old = m.linear.addComment('i1', { body: '原意见' })
  const sibling = m.linear.addComment('i1', { body: '同一时刻的旧意见' })
  sibling.createdAt = old.createdAt
  await m.coordinator.runRound()
  const first = await m.coordinator.requestHuman('sess-1', '第一次确认')
  m.linear.issues.get('i1').stateId = 's-progress'
  await m.coordinator.runRound()
  assert.equal((await m.coordinator.requestHuman('sess-1', '重试')).commentId, first.commentId)
  const reply = m.linear.addComment('i1', { body: '新的明确答复' })
  reply.createdAt = old.createdAt
  await m.coordinator.runRound()
  const next = await m.coordinator.requestHuman('sess-1', '下一次确认')
  assert.notEqual(next.commentId, first.commentId)
  assert.ok((await m.coordinator.record('i1')).humanRequest.ownerCommentWatermark.idsAtTime.includes(reply.id))
})

test('active unanswered retries return persisted result when comment reads fail', async () => {
  const m = await started({ config: { humanReviewStateName: 'Missing Human State' } })
  const first = await m.coordinator.requestHuman('sess-1', '问题')
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
  m.linear.unreachable = true
  const retry = await m.coordinator.requestHuman('sess-1', '问题近义改写')
  assert.equal(retry.commentId, first.commentId)
  assert.equal(retry.deduplicated, true)
})

test('held owner comment is not delivered feedback even if already seen', async () => {
  const m = await started()
  const first = await m.coordinator.requestHuman('sess-1', '问题')
  const reply = m.linear.addComment('i1', { body: '尚未送达的答复' })
  await m.coordinator.patch('i1', (record) => ({ phase: 'active', pending: [],
    held: [{ id: reply.id }], seenCommentIds: [...record.seenCommentIds, reply.id] }))
  const retry = await m.coordinator.requestHuman('sess-1', '重试')
  assert.equal(retry.commentId, first.commentId)
})

test('consumed native permission commands never open a business feedback epoch', async () => {
  const m = await started()
  const first = await m.coordinator.requestHuman('sess-1', '业务确认')
  const command = m.linear.addComment('i1', { body: '/dsh approve 0123456789abcdef' })
  await m.coordinator.patch('i1', (record) => ({ phase: 'active', pending: [], held: [],
    seenCommentIds: [...record.seenCommentIds, command.id],
    permissionCommands: { [command.id]: { state: 'handled', commentId: command.id } } }))
  assert.equal((await m.coordinator.requestHuman('sess-1', '业务确认重试')).commentId, first.commentId)
  m.linear.addComment('i1', { body: '业务方案采用' })
  m.linear.issues.get('i1').stateId = 's-progress'
  await m.coordinator.runRound()
  assert.notEqual((await m.coordinator.requestHuman('sess-1', '新业务确认')).commentId, first.commentId)
})

test('independent session and issue receive their own outstanding question', async () => {
  const m = await started()
  m.linear.addIssue({ id: 'i2', identifier: 'A4A-2' })
  await m.coordinator.runRound()
  const [a, b] = await Promise.all([
    m.coordinator.requestHuman('sess-1', '相同问题'),
    m.coordinator.requestHuman('sess-2', '相同问题'),
  ])
  assert.notEqual(a.commentId, b.commentId)
  assert.equal(a.identifier, 'A4A-1')
  assert.equal(b.identifier, 'A4A-2')
})

test('automatic question and permission throttle separately, including concurrent events', async () => {
  const m = await started()
  const before = m.linear.appComments('i1').length
  const [question, permission, duplicateQuestion, duplicatePermission] = await Promise.all([
    m.coordinator.requestHuman('sess-1', '自动问题', { automatic: true, kind: 'question' }),
    m.coordinator.requestHuman('sess-1', '权限申请', { automatic: true, kind: 'permission' }),
    m.coordinator.requestHuman('sess-1', '自动问题重试', { automatic: true, kind: 'question' }),
    m.coordinator.requestHuman('sess-1', '权限申请重试', { automatic: true, kind: 'permission' }),
  ])
  assert.ok(question.commentId)
  assert.ok(permission.commentId)
  assert.notEqual(question.commentId, permission.commentId)
  assert.equal(duplicateQuestion.skipped, true)
  assert.equal(duplicatePermission.skipped, true)
  assert.equal(m.linear.appComments('i1').length, before + 2)
  assert.equal((await m.coordinator.record('i1')).phase, 'active')
})

test('explicit question and legacy generic throttle never swallow permission notifications', async () => {
  const m = await started()
  await m.coordinator.requestHuman('sess-1', '通用自动提示', { automatic: true })
  await m.coordinator.requestHuman('sess-1', '显式确认')
  const permission = await m.coordinator.requestHuman('sess-1', '权限待批', { automatic: true, kind: 'permission' })
  assert.ok(permission.commentId)
  const generic = await m.coordinator.requestHuman('sess-1', '通用重试', { automatic: true })
  assert.equal(generic.skipped, true)
})

test('kind throttles survive disk restart and release after interval; legacy behavior remains', async (t) => {
  const root = await tempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  let now = Date.parse('2026-11-22T00:00:00Z')
  const m = await started({ store: new FileStateStore(root), clock: () => now })
  await m.coordinator.requestHuman('sess-1', '问题', { automatic: true, kind: 'question' })
  await m.coordinator.requestHuman('sess-1', '权限', { automatic: true, kind: 'permission' })
  const coordinator = restart(m, new FileStateStore(root))
  for (const kind of ['question', 'permission']) {
    assert.equal((await coordinator.requestHuman('sess-1', kind, { automatic: true, kind })).skipped, true)
  }
  assert.equal((await coordinator.requestHuman('sess-1', '旧接口重试', { automatic: true })).skipped, true)
  now += 11 * 60_000
  assert.ok((await coordinator.requestHuman('sess-1', '旧接口新提示', { automatic: true })).commentId)
  assert.ok((await coordinator.requestHuman('sess-1', '权限新提示', { automatic: true, kind: 'permission' })).commentId)
})

test('failed explicit comment API does not poison the chain or persist a phantom request', async () => {
  const m = await started()
  const create = m.linear.createComment.bind(m.linear)
  let attempts = 0
  m.linear.createComment = async (...args) => {
    if (++attempts === 1) throw new Error('comment unavailable')
    return create(...args)
  }
  const results = await Promise.allSettled([
    m.coordinator.requestHuman('sess-1', '确认'),
    m.coordinator.requestHuman('sess-1', '请确认'),
  ])
  assert.equal(results[0].status, 'rejected')
  assert.equal(results[1].status, 'fulfilled')
  assert.equal(attempts, 2)
  const request = (await m.coordinator.record('i1')).humanRequest
  assert.equal(request.result.commentId, results[1].value.commentId)
  assert.equal(request.round, 1)
  assert.equal(m.coordinator.humanRequestChains.size, 0)
})

test('response lost after comment creation is recovered by queued paraphrase without a second write', async () => {
  const m = await started()
  const before = m.linear.appComments('i1').length
  const create = m.linear.createComment.bind(m.linear)
  let attempts = 0
  m.linear.createComment = async (...args) => {
    attempts++
    const comment = await create(...args)
    throw new Error('response lost after write: ' + comment.id)
  }
  const results = await Promise.allSettled([
    m.coordinator.requestHuman('sess-1', '原始确认'),
    m.coordinator.requestHuman('sess-1', '请再次确认相同业务'),
  ])
  assert.equal(results[0].status, 'rejected')
  assert.equal(results[1].status, 'fulfilled')
  assert.equal(results[1].value.deduplicated, true)
  assert.equal(attempts, 1)
  assert.equal(m.linear.appComments('i1').length, before + 1)
  const saved = (await m.coordinator.record('i1')).humanRequest
  assert.equal(saved.result.commentId, results[1].value.commentId)
  assert.ok(m.linear.appComments('i1').at(-1).body.includes(saved.marker))
})

test('restart recovers response-lost comment using the persisted business epoch marker', async (t) => {
  const root = await tempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  const m = await started({ store: new FileStateStore(root) })
  const before = m.linear.appComments('i1').length
  const create = m.linear.createComment.bind(m.linear)
  m.linear.createComment = async (...args) => {
    await create(...args)
    throw new Error('response lost')
  }
  await assert.rejects(m.coordinator.requestHuman('sess-1', '确认一'), /response lost/)
  const pending = (await new FileStateStore(root).load()).issues.i1.humanRequest
  assert.ok(pending.marker)
  assert.equal(pending.result, null)
  m.linear.createComment = create
  const coordinator = restart(m, new FileStateStore(root))
  const result = await coordinator.requestHuman('sess-1', '确认一的改写')
  assert.equal(result.deduplicated, true)
  assert.equal(m.linear.appComments('i1').length, before + 1)
  assert.equal((await coordinator.record('i1')).humanRequest.id, pending.id)
})

test('failed result save after successful API write recovers one comment after disk restart', async (t) => {
  const root = await tempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new FileStateStore(root)
  const m = await started({ store })
  const before = m.linear.appComments('i1').length
  const save = store.save.bind(store)
  store.save = async () => {
    if (store.state.issues.i1.humanRequest?.result) throw new Error('result disk failure')
    return save()
  }
  await assert.rejects(m.coordinator.requestHuman('sess-1', '确认一'), /disk failure/)
  assert.ok((await m.coordinator.record('i1')).humanRequest.result)
  assert.equal((await new FileStateStore(root).load()).issues.i1.humanRequest.result, null)
  store.save = save
  const coordinator = restart(m, new FileStateStore(root))
  const result = await coordinator.requestHuman('sess-1', '确认一的重启改写')
  assert.equal(result.deduplicated, true)
  assert.equal(m.linear.appComments('i1').length, before + 1)
  assert.equal((await new FileStateStore(root).load()).issues.i1.humanRequest.result.commentId, result.commentId)
})

test('failed intent persistence prevents API creation until storage recovers', async () => {
  const m = await started()
  const before = m.linear.appComments('i1').length
  const update = m.store.update.bind(m.store)
  m.store.update = async () => { throw new Error('intent disk failure') }
  await assert.rejects(m.coordinator.requestHuman('sess-1', '确认一'), /disk failure/)
  assert.equal(m.linear.appComments('i1').length, before)
  m.store.update = update
  const result = await m.coordinator.requestHuman('sess-1', '确认一重试')
  assert.ok(result.commentId)
  assert.equal(m.linear.appComments('i1').length, before + 1)
})

test('same-process retry re-persists a result whose prior save failed', async (t) => {
  const root = await tempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new FileStateStore(root)
  const m = await started({ store })
  const before = m.linear.appComments('i1').length
  const save = store.save.bind(store)
  store.save = async () => {
    if (store.state.issues.i1.humanRequest?.result) throw new Error('result disk failure')
    return save()
  }
  await assert.rejects(m.coordinator.requestHuman('sess-1', '确认一'), /disk failure/)
  await assert.rejects(m.coordinator.requestHuman('sess-1', '仍然失败'), /disk failure/)
  store.save = save
  const result = await m.coordinator.requestHuman('sess-1', '存储恢复后的确认')
  assert.equal(result.deduplicated, true)
  assert.equal((await new FileStateStore(root).load()).issues.i1.humanRequest.result.commentId, result.commentId)
  assert.equal(m.linear.appComments('i1').length, before + 1)
})

test('foreign author copying the exact request marker cannot impersonate an application comment', async () => {
  const m = await started()
  const create = m.linear.createComment.bind(m.linear)
  m.linear.createComment = async () => { throw new Error('before write') }
  await assert.rejects(m.coordinator.requestHuman('sess-1', '确认一'), /before write/)
  const request = (await m.coordinator.record('i1')).humanRequest
  const fake = m.linear.addComment('i1', { body: request.body })
  m.linear.createComment = create
  const result = await m.coordinator.requestHuman('sess-1', '确认一重试')
  assert.notEqual(result.commentId, fake.id)
  assert.equal(result.deduplicated, undefined)
})

test('failed automatic API does not throttle a later successful retry', async () => {
  const m = await started()
  const create = m.linear.createComment.bind(m.linear)
  m.linear.createComment = async () => { throw new Error('comment unavailable') }
  await assert.rejects(m.coordinator.requestHuman('sess-1', '权限', { automatic: true, kind: 'permission' }), /unavailable/)
  assert.equal((await m.coordinator.record('i1')).humanPromptAtByKind, undefined)
  m.linear.createComment = create
  assert.ok((await m.coordinator.requestHuman('sess-1', '权限重试', { automatic: true, kind: 'permission' })).commentId)
})
