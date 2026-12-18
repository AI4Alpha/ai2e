import test from 'node:test'
import assert from 'node:assert/strict'
import { slotOf } from '../lib/scan/keys.js'
import { DUPLICATE_REASON, OBJECT_GONE_REASON, planSlots } from '../lib/scan/reconcile.js'

const row = (id, key, status = 'pending', updatedAt = '2026-11-20T00:00:0' + id.slice(-1) + 'Z') => ({ id, type: 't', status, key, updatedAt })

test('slotOf：随状态变化的部分去掉；工作树、PR、issue 各自成槽；认不出的 key 自成一槽', () => {
  assert.equal(slotOf('commit:abc123'), 'commit:')
  assert.equal(slotOf('commit:wt-side:abc123'), 'commit:wt-side')
  assert.equal(slotOf('push:' + 'a'.repeat(40)), 'push:')
  assert.equal(slotOf('push:wt-side:abc'), 'push:wt-side')
  assert.equal(slotOf('sync:repo:abc'), 'sync:repo')
  assert.equal(slotOf('sync:wt-x:abc'), 'sync:wt-x')
  assert.equal(slotOf('pr:all:abc123'), 'pr:', '一个工作区所有 PR 一个槽位')
  assert.equal(slotOf('pr:o/r#12:' + 'b'.repeat(40)), 'pr:', '旧格式的每个 PR 一张，也归入同一槽位')
  assert.equal(slotOf('issue:A4A-1@20261120T071500Z'), 'issue:A4A-1')
  assert.equal(slotOf('weird'), 'weird')
  assert.notEqual(slotOf('push:abc'), slotOf('commit:abc'))
})

test('planSlots：新对象新建；同版本不动；待审或已驳回的旧版本改版本；通过中的不动；已执行的不占槽位', () => {
  const objects = [{ key: 'push:new' }]
  assert.deepEqual(planSlots({ existing: [], objects }), { create: objects, revise: [], withdraw: [] })
  assert.deepEqual(planSlots({ existing: [row('r1', 'push:new')], objects }), { create: [], revise: [], withdraw: [] })
  const old = row('r1', 'push:old')
  assert.deepEqual(planSlots({ existing: [old], objects }), { create: [], revise: [{ review: { ...old }, object: objects[0] }], withdraw: [] })
  assert.equal(planSlots({ existing: [row('r1', 'push:old', 'rejected')], objects }).revise.length, 1)
  assert.deepEqual(planSlots({ existing: [row('r1', 'push:old', 'approved')], objects }), { create: [], revise: [], withdraw: [] })
  assert.deepEqual(planSlots({ existing: [row('r1', 'push:old', 'executed')], objects }).create, objects)
  assert.deepEqual(planSlots({ existing: [row('r1', 'push:old', 'execution_failed')], objects }).create, objects)
  assert.deepEqual(planSlots({ existing: [row('r1', 'push:old', 'withdrawn')], objects }).create, objects)
})

test('planSlots：同槽位的多余待审申请（旧版本留下的重复）撤销，只留最新的一张改版本', () => {
  const plan = planSlots({ existing: [row('r1', 'commit:a'), row('r2', 'commit:b')], objects: [{ key: 'commit:c' }] })
  assert.deepEqual(plan.revise.map((x) => x.review.id), ['r2'])
  assert.deepEqual(plan.withdraw.map((x) => [x.review.id, x.reason]), [['r1', DUPLICATE_REASON]])
})

test('planSlots：对象消失——待审撤销（要求本次确定检查过）；已驳回的只有 withdrawRejected 为真才撤销；通过中的不动', () => {
  const existing = [row('r1', 'push:a'), row('r2', 'commit:a', 'rejected'), row('r3', 'sync:repo:a', 'approved')]
  const plan = planSlots({ existing, objects: [] })
  assert.deepEqual(plan.withdraw.map((x) => [x.review.id, x.reason]), [['r1', OBJECT_GONE_REASON]])
  assert.deepEqual(planSlots({ existing, objects: [], withdrawRejected: () => true }).withdraw.map((x) => x.review.id), ['r1', 'r2'])
  assert.deepEqual(planSlots({ existing, objects: [], covered: () => false }).withdraw, [], '没检查过的不撤销')
})

test('planSlots：对象不在了——已通过没回报、执行失败的申请闲置够久（withdrawIdle）才取消；已执行的永远不动', () => {
  const existing = [row('r1', 'push:a', 'approved'), row('r2', 'push:b', 'execution_failed'), row('r3', 'push:c', 'executed')]
  assert.deepEqual(planSlots({ existing, objects: [] }).withdraw, [], '默认不取消')
  assert.deepEqual(planSlots({ existing, objects: [], withdrawIdle: () => false }).withdraw, [])
  const plan = planSlots({ existing, objects: [], withdrawIdle: () => true })
  assert.deepEqual(plan.withdraw.map((x) => x.review.id).sort(), ['r1', 'r2'])
  assert.deepEqual(planSlots({ existing, objects: [], withdrawIdle: () => true, covered: () => false }).withdraw, [], '没检查过的不取消')
})

test('planSlots：不同工作树互不影响；旧格式的多张 PR 申请合并为一张（其余撤销）', () => {
  const plan = planSlots({ existing: [row('r1', 'push:wt-y:aaa'), row('r2', 'push:wt-x:aaa')], objects: [{ key: 'push:wt-x:bbb' }, { key: 'push:wt-y:aaa' }, { key: 'push:wt-z:aaa' }] })
  assert.deepEqual(plan.create.map((o) => o.key), ['push:wt-z:aaa'])
  assert.deepEqual(plan.revise.map((x) => x.review.id), ['r2'])
  const legacy = planSlots({ existing: [row('r1', 'pr:o/r#1:aaa'), row('r2', 'pr:o/r#2:bbb')], objects: [{ key: 'pr:all:ccc' }] })
  assert.deepEqual([legacy.revise.map((x) => x.review.id), legacy.withdraw.map((x) => x.review.id)], [['r2'], ['r1']])
})

test('both approval states occupy and freeze scope; gone objects require idle and coverage before withdrawal',()=>{
 for(const status of ['approved','ai_approved']){
  const approved=row('r1','push:old',status),pending=row('r2','push:new')
  const plan=planSlots({existing:[approved,pending],objects:[{key:'push:new'}]})
  assert.deepEqual(plan.create,[]);assert.deepEqual(plan.revise,[]);assert.deepEqual(plan.withdraw.map(x=>x.review.id),['r2'])
  assert.deepEqual(planSlots({existing:[approved],objects:[]}).withdraw,[])
  assert.deepEqual(planSlots({existing:[approved],objects:[],withdrawIdle:()=>true}).withdraw.map(x=>x.review.id),['r1'])
  assert.deepEqual(planSlots({existing:[approved],objects:[],withdrawIdle:()=>true,covered:()=>false}).withdraw,[])
 }
})
