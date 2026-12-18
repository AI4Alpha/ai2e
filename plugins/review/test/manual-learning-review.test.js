import test from 'node:test'
import assert from 'node:assert/strict'
import { learningText, learningEvidence } from '../lib/learning-evidence.js'
import { extractReviewSamples } from '../lib/review-learning.js'
import { AI, OWNER, COMMIT, makeFixture } from './helpers.js'

// Isolated audit-only regressions; no live Host, business actions, or skills are written.
function audit() {
  return { id: 'a'.repeat(16), workspaceId: 'ws-alpha', type: 'commit', source: {sessionId:'s-alpha'}, rounds:[{n:1,submittedAt:'2026-11-23T08:00:00Z',summary:'bounded work',decisions:[{by:{kind:'user'},decision:'approved',comment:'local checks suffice',at:'2026-11-23T08:01:00Z'}],executions:[]}] }
}

test('all URI schemes and multiline named secrets are omitted before preview clipping', () => {
  for (const input of ['mongodb://owner:shortPass@localhost:27017/app','file:///etc/private-settings',['password:', '  shortPass'].join(String.fromCharCode(10)), ['token=', 'abc123'].join(String.fromCharCode(10)), ['api_key:', 'shortPass'].join(String.fromCharCode(10))]) assert.match(learningText(input), /omitted/)
  assert.doesNotMatch(learningText('prefix '.repeat(200)+' token=shortPass'), /shortPass/)
  for (const path of ['/etc/private-settings','/opt/conf/internal.yaml']) assert.doesNotMatch(learningText('check ' + path), /private-settings|internal[.]yaml/)
  for (const input of [JSON.stringify({path:'/Users/demo/private.txt'}),'请检查（/etc/private-settings）']) assert.doesNotMatch(learningText(input), /private[.]txt|private-settings/)
})

test('multiline Bearer credentials must not reach the preview', () => {
  for (const input of [10,13,9].map(code => 'Bearer' + String.fromCharCode(code) + 'shortPass')) assert.doesNotMatch(learningText(input), /shortPass/)
})

test('old hash-only sample revalidates exact event and refuses changed audit content', () => {
  const review=audit(), old=extractReviewSamples(review)[0]
  delete old.eventIndex;delete old.humanInputPresent
  const evidence=learningEvidence(review,old)
  assert.equal(evidence.humanInput,'local checks suffice')
  assert.equal(evidence.eventIndex,0)
  assert.equal(learningEvidence({...review,workspaceId:'ws-beta'},old).available,false)
  review.rounds[0].decisions[0].comment='different decision input'
  assert.equal(learningEvidence(review,old).available,false)
})

test('late initial opinion is explicitly current selected round evidence rather than decision time authority', () => {
  const review=audit(), sample=extractReviewSamples(review)[0]
  review.rounds[0].initialReview={status:'done',comment:'late initial opinion',finishedAt:'2026-11-23T08:02:00Z'}
  const initial=learningEvidence(review,sample)
  assert.equal(initial.aiOpinion,'late initial opinion')
  assert.equal(initial.aiOpinionScope,'selected-round-current-opinion-not-decision-time-snapshot')
  assert.equal(initial.aiOpinionSource,'initial')
  assert.equal(initial.aiOpinionAt,'2026-11-23T08:02:00Z')
  assert.equal(initial.manualDecisionAt,'2026-11-23T08:01:00Z')
  review.rounds[0].gate={comment:'selected gate opinion',at:'2026-11-23T08:00:30Z'}
  review.rounds.push({...structuredClone(review.rounds[0]),n:2,submittedAt:'2026-11-23T09:00:00Z',gate:{comment:'other round gate opinion',at:'2026-11-23T09:00:30Z'},decisions:[]})
  const gate=learningEvidence(review,sample)
  assert.equal(gate.aiOpinion,'selected gate opinion')
  assert.equal(gate.aiOpinionSource,'gate')
  assert.equal(gate.aiOpinionAt,'2026-11-23T08:00:30Z')
  assert.equal(gate.round,1)
})

test('failed event pointers remain private after a successful retry', () => {
  const review=audit()
  review.rounds[0].executions=[{ok:false,result:'PRIVATE_FAILED_OUTPUT',at:'2026-11-23T08:02:00Z',by:{sessionId:'s-alpha'}},{ok:true,result:'PRIVATE_SUCCESS_OUTPUT',at:'2026-11-23T08:03:00Z'}]
  const sample=extractReviewSamples(review).find(s=>s.category==='execution-failure')
  const evidence=learningEvidence(review,sample)
  assert.equal(evidence.outcome,'failed')
  assert.equal(evidence.eventIndex,0)
  assert.doesNotMatch(JSON.stringify(evidence),/PRIVATE_FAILED_OUTPUT|PRIVATE_SUCCESS_OUTPUT/)
  assert.equal(learningEvidence(review,extractReviewSamples(review).find(s=>s.category==='manual-decision')).executionOutcome,true)
})

test('pending evidence rejects a different workspace and hides from same-workspace unrelated sessions', async t => {
  const {board,workspaces}=await makeFixture(t,{reviewer:{auto:false},notifyOnApprove:false})
  workspaces[0].sessionIds.push('s-other')
  const submitted=await board.submit(AI,{workspaceId:'ws-alpha',...COMMIT})
  await board.decide(OWNER,{workspaceId:'ws-alpha',reviewId:submitted.reviewId,decision:'approved',comment:'local checks suffice'})
  await assert.rejects(board.learningPending({...AI,sessionId:'s-beta'},{workspaceId:'ws-alpha'}))
  assert.equal((await board.learningPending({...AI,sessionId:'s-other'},{workspaceId:'ws-alpha'})).samples.length,0)
  const first=await board.learningPending(AI,{workspaceId:'ws-alpha'}),second=await board.learningPending(AI,{workspaceId:'ws-alpha'})
  assert.equal(first.samples.length,1)
  assert.equal(second.samples.length,1)
  assert.equal(first.samples[0].sampleKey,second.samples[0].sampleKey)
  assert.equal(board.learning.readGuidance({workspaceId:'ws-alpha'}).content,'')
})
