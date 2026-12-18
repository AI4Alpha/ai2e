// Host 入口 apply(ctx)：AI 工具与 skill 的整体接线，以及「AI 提交 → 面板能读到 → 用户通过 → AI 回报」的整条路径。
import test from 'node:test'
import assert from 'node:assert/strict'
import { apply, inject, name } from '../index.js'
import { TOOL_NAMES } from '../lib/host/tools.js'
import { SKILL } from '../lib/host/skill.js'
import { COMMIT, OWNER, makeFixture } from './helpers.js'

function makeCtx(board, { withSkills = true } = {}) {
  const registered = { tools: [], skills: [], effects: [] }
  const ctx = {
    review: { localService: async () => board },
    tools: { register: (definition) => { registered.tools.push(definition); return () => {} } },
    effect: (fn, label) => { registered.effects.push(label); fn() },
    inject: (names, callback) => {
      if (names.includes('skills') && withSkills) {
        callback({ effect: (fn, label) => { registered.effects.push(label); fn() }, skills: { register: (skill) => { registered.skills.push(skill); return () => {} } } })
      }
    },
  }
  return { ctx, registered }
}

test('Host 行声明依赖并注册四个 AI 工具和 review skill', async (t) => {
  const { board } = await makeFixture(t)
  assert.equal(name, 'review')
  assert.deepEqual(inject, ['tools', 'review'])
  const { ctx, registered } = makeCtx(board)
  apply(ctx)
  assert.deepEqual(registered.tools.map((d) => d.name), [...TOOL_NAMES])
  assert.equal(registered.skills.length, 1)
  assert.equal(registered.skills[0].name, 'review')
  assert.deepEqual(registered.skills[0], { ...SKILL })
  for (const tool of TOOL_NAMES) assert.ok(registered.skills[0].content.includes(tool.replace(/^review_/, '') ) || registered.skills[0].content.includes(tool), 'skill mentions ' + tool)
  assert.ok(registered.skills[0].content.includes('review_submit') && registered.skills[0].content.includes('review_report_execution'))
})

test('optional presentation arriving late replaces fallback and unload restores it without resurrection', async () => {
  const {attachDualChannelBootstrap} = await import('../../workbench-patches/maintenance/dual-channel-bootstrap.mjs');
  const effects=[], order=[]; let connect, childOff, resolveLoad;
  const ctx = {
    review:{localService:async()=>({permissions:{consumeResponseReceipt(){}}})},
    tools:{register:()=>()=>{}},
    effect(fn){const off=fn(); if(off)effects.push(off)},
    on(event){if(event!=='approval/request')return()=>{};order.push('fallback');return()=>order.push('off-fallback')},
    approval:{configureHostPorts(){order.push('connect')},registerExternalAnswerer(){order.push('external');return()=>order.push('off-external')}},
    inject(names,cb){if(names.includes('approvalPresentation'))connect=cb},
  };
  apply(ctx); await new Promise(r=>setImmediate(r));
  const scope={get:key=>key==='loader'?{import:()=>new Promise(r=>{resolveLoad=r})}:{bindApprovalPresentation(){}},effect(fn){childOff=fn()}};
  connect(scope); await Promise.resolve(); resolveLoad({attachDualChannelBootstrap}); await new Promise(r=>setImmediate(r));
  assert.deepEqual(order.slice(0,4),['fallback','connect','off-fallback','external']);
  childOff(); assert.deepEqual(order.slice(-2),['off-external','fallback']);
  connect(scope); await Promise.resolve(); for(const off of effects)off(); resolveLoad({attachDualChannelBootstrap}); await new Promise(r=>setImmediate(r));
  assert.equal(ctx.approval.dualChannelPresentationReady,undefined);
  assert.equal(order.filter(x=>x==='external').length,1);
});

test('没有 skills 服务时工具照常注册，不报错', async (t) => {
  const { board } = await makeFixture(t)
  const { ctx, registered } = makeCtx(board, { withSkills: false })
  apply(ctx)
  assert.equal(registered.tools.length, TOOL_NAMES.length)
  assert.equal(registered.skills.length, 0)
})

test('整条路径：AI 用已注册的工具提交，面板读到待审单，用户通过后 AI 回报执行', async (t) => {
  const { board } = await makeFixture(t)
  const { ctx, registered } = makeCtx(board)
  apply(ctx)
  const call = (toolName, args) => registered.tools.find((d) => d.name === toolName).execute(args, { agent: { id: 's-alpha' } })

  // 会话 s-alpha 属于 ws-alpha：不传 workspace_id 也落在本工作区。
  const submitted = await call('review_submit', { type: COMMIT.type, title: COMMIT.title, content: COMMIT.content, reason: COMMIT.reason, summary: COMMIT.summary, evidence: COMMIT.evidence, action: COMMIT.action })
  assert.equal(submitted.status, 'pending')
  assert.ok(/Do NOT run|Waiting/.test(submitted.next), 'tells the AI to wait')

  const panel = await board.list(OWNER, {})
  assert.equal(panel.counts.pending, 1)
  assert.equal(panel.reviews[0].id, submitted.reviewId)
  assert.equal(panel.reviews[0].workspace.id, 'ws-alpha')

  // 通过之前，AI 报告执行会被拒绝。
  await assert.rejects(call('review_report_execution', { review_id: submitted.reviewId, ok: true, result: 'abc123' }))

  await board.decide(OWNER, { workspaceId: 'ws-alpha', reviewId: submitted.reviewId, decision: 'approved', comment: '' })
  const approved = await call('review_get', { review_id: submitted.reviewId })
  assert.equal(approved.review.status, 'approved')
  assert.ok(approved.review.next.includes('Run exactly the approved action'))

  const reported = await call('review_report_execution', { review_id: submitted.reviewId, ok: true, result: 'abc123' })
  assert.equal(reported.status, 'executed')
  assert.ok((await board.list(OWNER, {})).counts.executed === 1)
  assert.equal(registered.tools.some((d) => /approve|reject|decide/.test(d.name)), false, 'the AI has no tool to approve or reject')
})
