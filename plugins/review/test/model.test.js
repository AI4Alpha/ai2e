// 审核单模型：校验与规范化、风险分级、状态机（纯函数，无 I/O）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FORMAT, INITIAL_REVIEW_TIMEOUT_MS, TYPES, classifyRisk, createReview, decide, detail, effectiveInitialReview, isReview,
  normalizeSubmission, recordExecution, resubmit, revise, setInitialReview, setNotify, findNotifySession, summarize, withdraw,
  commitDecision, contentRevision, countByStatus, markProcessingFailure,
} from '../lib/model.js'
import { isId, newId } from '../lib/ids.js'
import { COMMIT } from './helpers.js'

const T0 = Date.UTC(2026, 10, 20, 4, 0, 0)
const at = (s) => new Date(T0 + s * 1000)
const USER = { kind: 'user' }
const AI_SRC = { kind: 'ai', sessionId: 's1' }
const make = (submission = COMMIT, id = newId()) => createReview({ id, workspaceId: 'ws', submission: normalizeSubmission(submission), source: AI_SRC, now: at(0) })
const throwsCode = (fn, code) => assert.throws(fn, (error) => error.code === code, code)

test('ID：16 位小写数字字母，随机', () => {
  const ids = new Set(Array.from({ length: 500 }, newId))
  assert.equal(ids.size, 500)
  for (const id of ids) assert.match(id, /^[0-9a-z]{16}$/)
  assert.equal(isId('ABCDEFGHIJKLMNOP'), false)
  assert.equal(isId('abc'), false)
})

test('提交规范化：类型、必填、长度、动作、风险标签', () => {
  const ok = normalizeSubmission({ ...COMMIT, title: '  t  ', riskTags: ['trade', 'trade'] })
  assert.equal(ok.title, 't')
  assert.deepEqual(ok.riskTags, ['trade'])
  assert.deepEqual(ok.action.argv, ['git', 'commit', '-m', 'fix: login'])
  for (const type of TYPES) assert.equal(normalizeSubmission({ type, title: 'x', summary: 'y', action: { description: 'd' } }).type, type)
  throwsCode(() => normalizeSubmission({ ...COMMIT, type: 'deploy' }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, title: ' ' }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, summary: 'x'.repeat(4001) }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, action: undefined }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, action: { description: 'd', argv: [] } }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, action: { description: 'd', argv: ['git', ''] } }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, action: { description: 'd', argv: 'git commit' } }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, action: { description: 'd', params: { f: () => 1 } } }), 'INVALID')
  throwsCode(() => normalizeSubmission({ ...COMMIT, riskTags: ['safe'] }), 'INVALID')
  // 对话确认不需要动作
  assert.equal(normalizeSubmission({ type: 'confirmation', title: 'plan', summary: 'ok?' }).action, null)
  assert.equal(normalizeSubmission({ type: 'other', title: 'x', summary: 'y', action: { description: 'd' } }).type, 'other')
  assert.throws(() => normalizeSubmission({ type: 'other', title: 'x', summary: 'y' }), /action/, 'other needs an action like the other types')
})

test('风险分级：声明与识别取并集，AI 不能压低', () => {
  const level = (action, riskTags = []) => classifyRisk({ action, riskTags })
  assert.equal(level({ description: 'd', argv: ['git', 'commit', '-m', 'fix production bug'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['git', 'push', 'origin', 'develop'] }).level, 'high')
  assert.deepEqual(level({ description: 'd', argv: ['git', 'push', '--force', 'origin', 'main'] }).tags, ['destructive'])
  assert.equal(level({ description: 'd', argv: ['git', '-C', '/r', 'push', '-f'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['git', 'push', 'origin', ':old-branch'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['git', 'reset', '--hard', 'HEAD~3'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['git', 'clean', '-fd'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['git', 'branch', '-D', 'x'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['rm', '-rf', 'build'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['rm', 'a.txt'] }).level, 'high')
  assert.equal(level({ description: 'd', argv: ['psql', '-c', 'DROP TABLE users'] }).level, 'high')
  assert.deepEqual(level({ description: 'd', argv: ['npm', 'run', 'deploy'] }).tags, ['production'])
  assert.deepEqual(level({ description: 'd', argv: ['kubectl', 'apply', '--env=production'] }).tags, ['production'])
  assert.deepEqual(level({ description: 'd', argv: ['trade', '--symbol', 'BTC'] }).tags, ['trade'])
  assert.deepEqual(level({ description: 'd', params: { environment: 'production' } }).tags, ['production'])
  assert.deepEqual(level({ description: 'd', params: { pr: 42, method: 'squash' } }).tags, [])
  const declared = level({ description: 'd', argv: ['echo', 'x'] }, ['trade'])
  assert.equal(declared.level, 'high')
  assert.ok(declared.reasons.includes('declared:trade'));assert.equal(declared.hardManual,true)
  assert.equal(level(null).level, 'high')
})

test('创建：第一轮待审，字段齐全，可被校验识别', () => {
  const review = make()
  assert.equal(review.format, FORMAT)
  assert.equal(review.status, 'pending')
  assert.equal(review.round, 1)
  assert.deepEqual(review.source, { kind: 'ai', sessionId: 's1' })
  assert.equal(review.rounds.length, 1)
  assert.ok(isReview(review, review.id))
  assert.equal(isReview({ ...review, status: 'weird' }, review.id), false)
  assert.equal(isReview(review, 'x'.repeat(16)), false)
})

test('通过与驳回：只有用户；意见可留空；已通过不能再驳回，已驳回不能再通过或再驳回', () => {
  const review = make()
  throwsCode(() => decide(review, { decision: 'approved', by: { kind: 'ai' }, now: at(1) }), 'FORBIDDEN')
  throwsCode(() => decide(review, { decision: 'approved', by: undefined, now: at(1) }), 'FORBIDDEN')
  assert.equal(decide(review, { decision: 'rejected', by: USER, comment: '  ', now: at(1) }).rounds[0].decisions[0].comment, '', '驳回可以不写意见')
  throwsCode(() => decide(review, { decision: 'maybe', by: USER, now: at(1) }), 'INVALID')
  const approved = decide(review, { decision: 'approved', by: USER, now: at(1) })
  assert.equal(approved.status, 'approved')
  assert.equal(review.status, 'pending', '不修改原对象')
  throwsCode(() => decide(approved, { decision: 'approved', by: USER, now: at(2) }), 'CONFLICT')
  throwsCode(() => decide(approved, { decision: 'rejected', by: USER, comment: '先补测试', now: at(2) }), 'CONFLICT')
  const rejected = decide(review, { decision: 'rejected', by: USER, comment: '先补测试', now: at(2) })
  assert.equal(rejected.status, 'rejected')
  assert.deepEqual(rejected.rounds[0].decisions.map((d) => d.decision), ['rejected'])
  throwsCode(() => decide(rejected, { decision: 'approved', by: USER, now: at(3) }), 'CONFLICT')
  throwsCode(() => decide(rejected, { decision: 'rejected', by: USER, comment: '再驳回', now: at(3) }), 'CONFLICT')
  assert.equal(decide(review, { decision: 'rejected', by: USER, comment: '直接驳回', now: at(1) }).status, 'rejected')
})

test('高风险：AI 不能通过，通过只来自用户；初审意见不改变状态', () => {
  const review = make({ ...COMMIT, action: { description: 'push', argv: ['git', 'push', '--force'] } })
  assert.equal(review.risk.level, 'high')
  const opined = setInitialReview(review, 1, { status: 'done', verdict: 'pass', comment: 'ok', needsUser: true }, at(1))
  assert.equal(opined.status, 'pending')
  throwsCode(() => decide(opined, { decision: 'approved', by: { kind: 'ai', sessionId: 's1' }, now: at(2) }), 'FORBIDDEN')
  throwsCode(() => recordExecution(opined, { ok: true, result: 'done', by: AI_SRC, now: at(2) }), 'CONFLICT')
  throwsCode(() => setInitialReview(review, 9, {}, at(1)), 'INVALID')
})

test('执行：通过后回报；成功不能再回报；失败可重试；没通过不能回报', () => {
  const review = make()
  throwsCode(() => recordExecution(review, { ok: true, result: 'x', by: AI_SRC, now: at(1) }), 'CONFLICT')
  const approved = decide(review, { decision: 'approved', by: USER, now: at(1) })
  throwsCode(() => recordExecution(approved, { ok: true, result: '', by: AI_SRC, now: at(2) }), 'INVALID')
  throwsCode(() => recordExecution(approved, { ok: 'yes', result: 'x', by: AI_SRC, now: at(2) }), 'INVALID')
  const failed = recordExecution(approved, { ok: false, result: 'network error', by: AI_SRC, now: at(2) })
  assert.equal(failed.status, 'execution_failed')
  throwsCode(() => decide(failed, { decision: 'rejected', by: USER, comment: 'x', now: at(3) }), 'CONFLICT')
  const retried = recordExecution(failed, { ok: true, result: 'abc1234', by: AI_SRC, now: at(3) })
  assert.equal(retried.status, 'executed')
  assert.deepEqual(retried.rounds[0].executions.map((e) => e.ok), [false, true])
  assert.throws(() => recordExecution(retried, { ok: true, result: 'again', by: AI_SRC, now: at(4) }), (error) => error.code === 'CONFLICT' && error.details.reason === 'ALREADY_EXECUTED')
  throwsCode(() => decide(retried, { decision: 'rejected', by: USER, comment: 'x', now: at(5) }), 'CONFLICT')
})

test('驳回后重新提交：同一审核单追加新一轮，历史保留，类型不能变', () => {
  const review = make()
  throwsCode(() => resubmit(review, normalizeSubmission(COMMIT), AI_SRC, at(1)), 'CONFLICT')
  const rejected = decide(review, { decision: 'rejected', by: USER, comment: '补测试', now: at(1) })
  throwsCode(() => resubmit(rejected, normalizeSubmission({ ...COMMIT, type: 'push' }), AI_SRC, at(2)), 'INVALID')
  const next = resubmit(rejected, normalizeSubmission({ ...COMMIT, title: 'fix: login (tests)', summary: 'added tests' }), { kind: 'ai', sessionId: 's2' }, at(2))
  assert.equal(next.id, review.id)
  assert.equal(next.status, 'pending')
  assert.equal(next.round, 2)
  assert.equal(next.title, 'fix: login (tests)')
  assert.equal(next.rounds.length, 2)
  assert.equal(next.rounds[0].decisions[0].comment, '补测试')
  assert.equal(next.rounds[1].submittedBy.sessionId, 's2')
  assert.deepEqual(next.source, { kind: 'ai', sessionId: 's1' }, '来源对话是第一次提交的对话')
  assert.ok(isReview(next, next.id))
})

test('初审意见：运行中超时折算为失败；摘要与详情', () => {
  const started = new Date(T0).toISOString()
  assert.equal(effectiveInitialReview({ status: 'running', startedAt: started }, T0 + 1000).status, 'running')
  const late = effectiveInitialReview({ status: 'running', startedAt: started }, T0 + INITIAL_REVIEW_TIMEOUT_MS + 1)
  assert.deepEqual([late.status, late.error], ['failed', 'timeout'])
  assert.equal(effectiveInitialReview(null), null)
  const review = setInitialReview(make(), 1, { status: 'running', startedAt: started }, at(1))
  assert.equal(summarize(review, T0 + INITIAL_REVIEW_TIMEOUT_MS + 5).initialReview.status, 'failed')
  assert.equal(detail(review, T0 + INITIAL_REVIEW_TIMEOUT_MS + 5).rounds[0].initialReview.status, 'failed')
  const row = summarize(make({ ...COMMIT, summary: 'x'.repeat(500) }))
  assert.equal(row.summary.length, 200)
  assert.deepEqual(Object.keys(row).sort(), ['content', 'contentRevision', 'createdAt', 'decidedAt', 'id', 'initialReview', 'latestDecision', 'manualReason', 'processingFailure', 'risk', 'round', 'source', 'status', 'submittedAt', 'summary', 'title', 'type', 'updatedAt', 'workspaceId'])
})

const SCAN_SRC = { kind: 'scan', sessionId: null, key: 'push:abc1234' }
const makeScan = () => createReview({ id: newId(), workspaceId: 'ws', submission: normalizeSubmission({ type: 'push', title: 'unpushed', summary: 's', action: { description: 'git push', argv: ['git', 'push'] } }), source: SCAN_SRC, now: at(0) })

test('来源：ai 与 scan；scan 带 key、没有来源对话；摘要与详情都带 kind', () => {
  const scan = makeScan()
  assert.deepEqual(scan.source, { kind: 'scan', sessionId: null, key: 'push:abc1234' })
  assert.equal(scan.rounds[0].submittedBy.kind, 'scan')
  assert.ok(isReview(scan, scan.id))
  assert.equal(summarize(scan).source.kind, 'scan')
  assert.equal(summarize(make()).source.kind, 'ai')
  // 旧文件没有 kind：按 ai 显示
  const legacy = { ...make(), source: { sessionId: 's1' } }
  assert.equal(summarize(legacy).source.kind, 'ai')
  assert.equal(detail(legacy).source.kind, 'ai')
  assert.deepEqual(createReview({ id: newId(), workspaceId: 'ws', submission: normalizeSubmission(COMMIT), source: { kind: 'bogus', sessionId: 'x', key: 'k' }, now: at(0) }).source, { kind: 'ai', sessionId: 'x' })
})

test('系统撤销：只能撤销待审；记为系统决定而不是驳回；终态，用户不能再通过或驳回，AI 不能重新提交或回报', () => {
  const review = makeScan()
  const gone = withdraw(review, { reason: '对象已变化，自动撤销', now: at(1) })
  assert.equal(gone.status, 'withdrawn')
  assert.equal(review.status, 'pending', '不修改原对象')
  const entry = gone.rounds[0].decisions.at(-1)
  assert.deepEqual([entry.decision, entry.by, entry.comment], ['withdrawn', { kind: 'system' }, '对象已变化，自动撤销'])
  assert.ok(isReview(gone, gone.id))
  assert.equal(summarize(gone).status, 'withdrawn')
  throwsCode(() => decide(gone, { decision: 'approved', by: USER, now: at(2) }), 'CONFLICT')
  throwsCode(() => decide(gone, { decision: 'rejected', by: USER, comment: 'x', now: at(2) }), 'CONFLICT')
  throwsCode(() => resubmit(gone, normalizeSubmission({ type: 'push', title: 't', summary: 's', action: { description: 'd' } }), AI_SRC, at(2)), 'CONFLICT')
  throwsCode(() => recordExecution(gone, { ok: true, result: 'x', by: AI_SRC, now: at(2) }), 'CONFLICT')
  throwsCode(() => withdraw(gone, { reason: 'again', now: at(3) }), 'CONFLICT')
  throwsCode(() => withdraw(decide(review, { decision: 'approved', by: USER, now: at(1) }), { reason: 'x', now: at(2) }), 'CONFLICT')
  throwsCode(() => withdraw(review, { reason: '  ', now: at(1) }), 'INVALID')
})

test('通过通知记录：写进最近一轮；扫描来源复用曾新开的对话', () => {
  const review = makeScan()
  assert.equal(review.rounds[0].notify, null)
  assert.equal(findNotifySession(review), null)
  const noted = setNotify(review, { ok: true, sessionId: 's-new', created: true, at: 'x' }, at(1))
  assert.equal(noted.rounds[0].notify.sessionId, 's-new')
  assert.equal(findNotifySession(noted), 's-new')
  assert.equal(findNotifySession(setNotify(review, { ok: true, sessionId: 's-orig', at: 'x' }, at(1))), null, '回到来源对话的不算新开')
})

function systemApproved(review = make({type:'issue_mark',title:'Progress',content:'Bounded issue progress',summary:'check evidence',action:{description:'Check item',params:{issue:'A4A-2237',operation:'checklist',checkedItems:['covered']}}})) {
  return commitDecision(review,{decision:'approved',by:{kind:'system'},comment:'Audited exact scope',now:at(1),authorization:{contentRevision:contentRevision(review),policyRevision:'a'.repeat(64),instructionRevision:'b'.repeat(64),threshold:'high',scopeVerified:true,gate:{decision:'approved',riskLevel:'low',route:{provider:'fixture',model:'gate'}}}})
}

test('AI approval persists an independent status, preserves approved event and counts separately from user approval',()=>{
  const ai=systemApproved(),human=decide(make(),{decision:'approved',by:USER,now:at(1)})
  assert.equal(ai.status,'ai_approved');assert.equal(human.status,'approved')
  assert.equal(ai.rounds[0].decisions[0].decision,'approved');assert.equal(ai.rounds[0].decisions[0].by.kind,'system')
  assert.equal(human.rounds[0].decisions[0].by.kind,'user')
  assert.equal(isReview(JSON.parse(JSON.stringify(ai)),ai.id),true)
  assert.equal(summarize(ai).status,'ai_approved');assert.equal(detail(ai).status,'ai_approved')
  assert.deepEqual(countByStatus([summarize(ai),summarize(human)]),{pending:0,approved:1,ai_approved:1,rejected:0,executed:0,execution_failed:0,withdrawn:0})
  assert.equal(countByStatus([]).ai_approved,0)
})

test('AI approval requires effective system authorization; labels and user decisions cannot grant it',()=>{
  const approved=systemApproved(),pending={...approved,status:'pending',rounds:approved.rounds.map(r=>({...r,decisions:[]}))},entry=approved.rounds[0].decisions[0]
  for(const patch of [{scopeVerified:false},{contentRevision:'c'.repeat(64)},{policyRevision:''},{instructionRevision:''},{threshold:'low'},{gate:{decision:'approved'}}]){
    throwsCode(()=>commitDecision(pending,{...entry,now:at(2),authorization:{...entry.authorization,...patch}}),'FORBIDDEN')
  }
  throwsCode(()=>commitDecision(pending,{...entry,by:{kind:'ai'},now:at(2)}),'FORBIDDEN')
  throwsCode(()=>commitDecision(pending,{decision:'ai_approved',by:USER,now:at(2)}),'INVALID')
  const forged={...decide(pending,{decision:'approved',by:USER,now:at(2)}),status:'ai_approved'}
  throwsCode(()=>recordExecution(forged,{ok:true,result:'not a system grant',now:at(3)}),'CONFLICT')
  const hard=make({...COMMIT,action:{description:'force push',argv:['git','push','--force','origin','develop'],cwd:'/repo'}})
  throwsCode(()=>systemApproved(hard),'FORBIDDEN')
})

test('AI-approved rounds are frozen against user/system redecisions, revision and unrequested withdrawal',()=>{
  const approved=systemApproved(),snapshot=JSON.stringify(approved)
  for(const decision of ['approved','rejected'])throwsCode(()=>decide(approved,{decision,by:USER,now:at(2)}),'CONFLICT')
  throwsCode(()=>systemApproved(approved),'CONFLICT')
  throwsCode(()=>revise(approved,normalizeSubmission(COMMIT),AI_SRC,at(2)),'CONFLICT')
  throwsCode(()=>resubmit(approved,normalizeSubmission(COMMIT),AI_SRC,at(2)),'CONFLICT')
  throwsCode(()=>withdraw(approved,{reason:'not settled',now:at(2)}),'CONFLICT')
  const gone=withdraw(approved,{reason:'verified gone',now:at(2),includeSettled:true})
  assert.equal(gone.status,'withdrawn');assert.equal(gone.rounds[0].decisions[0].decision,'approved')
  assert.equal(gone.rounds[0].decisions.length,2);assert.equal(JSON.stringify(approved),snapshot)
})

test('new AI approval and historical system approved can execute, fail and retry without rewriting their authorization',()=>{
  const original=systemApproved()
  for(const status of ['ai_approved','approved']){
    const review={...original,status},snapshot=JSON.stringify(review),revision=contentRevision(review),decision=review.rounds[0].decisions[0]
    if(status==='approved'){const legacy=structuredClone(review);const authorization=legacy.rounds[0].decisions[0].authorization;authorization.gate={decision:'approve',riskLevel:'low'};delete authorization.instructionRevision;assert.equal(recordExecution(legacy,{ok:true,result:'valid historical grant',now:at(2)}).status,'executed')}
    assert.equal(isReview(review,review.id),true);assert.equal(summarize(review).status,status)
    const failed=recordExecution(review,{ok:false,result:'temporary failure',by:AI_SRC,now:at(2)})
    assert.equal(failed.status,'execution_failed');assert.deepEqual(failed.rounds[0].decisions,[decision])
    const done=recordExecution(failed,{ok:true,result:'retried exactly',by:AI_SRC,now:at(3)})
    assert.equal(done.status,'executed');assert.equal(done.rounds[0].executions.length,2);assert.equal(contentRevision(done),revision)
    throwsCode(()=>recordExecution(done,{ok:true,result:'replay',now:at(4)}),'CONFLICT')
    const changed={...review,title:'changed authoritative scope'}
    throwsCode(()=>recordExecution(changed,{ok:true,result:'stale authorization',now:at(4)}),'CONFLICT')
    const watchdog=markProcessingFailure(review,{kind:'execution',reason:'no-report',now:at(2)})
    assert.equal(watchdog.status,'execution_failed');assert.deepEqual(watchdog.rounds[0].decisions,[decision])
    assert.equal(recordExecution(watchdog,{ok:true,result:'reported late',now:at(3)}).status,'executed')
    const invalidated=markProcessingFailure(review,{kind:'execution',reason:'scope-changed',retryable:false,now:at(2)})
    throwsCode(()=>recordExecution(invalidated,{ok:true,result:'scope no longer valid',now:at(3)}),'CONFLICT')
    assert.equal(JSON.stringify(review),snapshot)
  }
})
