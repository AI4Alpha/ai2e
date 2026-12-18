import test from 'node:test'
import assert from 'node:assert/strict'
import { NativeQuestionBoard, validateQuestions, validateQuestionAnswers } from '../lib/native-question.js'

const OWNER = { kind: 'user', via: 'remote', principal: 'owner' }
const batch = () => [
  { id: 'single', question: 'Choose a region', header: 'Region', detail: 'Original detail', options: [{ label: 'East', description: 'East region' }, { label: 'West' }] },
  { id: 'multi', question: 'Choose services', multiSelect: true, options: [{ label: 'API' }, { label: 'UI' }] },
  { id: 'free', question: 'Additional context' },
]
const answers = () => [{ id: 'single', selected: ['East'], custom: 'Keep this note' }, { id: 'multi', selected: ['API', 'UI'] }, { id: 'free', selected: [] }]
const input = extra => ({ requestId: 'request-1', sessionId: 'session-1', workspaceId: 'workspace-1', agentId: 'agent-1', questions: batch(), ...extra })
const args = (record, extra) => ({ id: record.id, sessionId: record.sessionId, workspaceId: record.workspaceId, expectedRevision: record.contentRevision, answers: answers(), ...extra })
const respond = async answer => ({ accepted: true, ...answer })

test('original batches validate unique ids/labels, modes and supported generic shape', () => {
  assert.deepEqual(validateQuestions(batch()), batch())
  assert.throws(() => validateQuestions(Array.from({ length: 21 }, (_, i) => ({ id: String(i), question: 'Q' }))), { code: 'INVALID' })
  assert.throws(() => validateQuestions([{ id: 'q', question: 'x'.repeat(4001) }]), { code: 'INVALID' })
  assert.throws(() => validateQuestions([{ id: 'q', question: 'Q', options: [{ label: 'x'.repeat(201) }] }]), { code: 'INVALID' })
  for (const questions of [[], [{ id: 'q', question: '' }], [batch()[0], batch()[0]], [{ ...batch()[0], options: [{ label: 'x' }, { label: 'x' }] }], [{ ...batch()[0], multiSelect: 'yes' }], [{ ...batch()[0], intent: { type: 'permission' } }]]) {
    assert.throws(() => validateQuestions(questions), { code: 'INVALID' })
  }
})

test('answer validation covers complete batch, single, multiple, custom and explicit skip', () => {
  assert.deepEqual(validateQuestionAnswers(batch(), { answers: answers() }), { answers: answers() })
  assert.deepEqual(validateQuestionAnswers([{ id: 'q', question: 'Free' }], { answers: [{ id: 'q', selected: [], custom: 'text' }] }).answers[0].custom, 'text')
  for (const invalid of [[], [...answers(), answers()[0]], [{ id: 'other', selected: [] }, ...answers().slice(1)], [{ id: 'single', selected: ['East', 'West'] }, ...answers().slice(1)], [{ id: 'single', selected: ['missing'] }, ...answers().slice(1)], [answers()[0], { id: 'multi', selected: ['API', 'API'] }, answers()[2]], [answers()[0], answers()[1], { id: 'free', selected: [], custom: 42 }]]) {
    assert.throws(() => validateQuestionAnswers(batch(), { answers: invalid }), { code: 'INVALID' })
  }
})

test('board is an in-memory human question projection, no capability or approval verdict', async () => {
  const board = new NativeQuestionBoard(); let calls = 0
  const source = input(); const record = board.open(source, { respond: async answer => { calls++; return respond(answer) } })
  source.questions[0].options[0].label = 'changed outside'
  assert.equal(record.questions[0].options[0].label, 'East')
  assert.match(record.id, /^[a-z0-9]{16}$/); assert.equal(record.type, 'question'); assert.equal(record.forceHuman, true)
  assert.equal(record.nativeQuestion.sessionId, source.sessionId)
  assert.equal(JSON.stringify(record).includes('respond'), false); assert.equal(record.rounds[0].action, null)
  assert.equal(board.open(input(), { respond }).id, record.id)
  assert.throws(() => board.open(input({ workspaceId: 'other' }), { respond }), { code: 'CONFLICT' })
  const done = await board.answer(OWNER, args(record))
  assert.equal(done.state, 'answered'); assert.equal(done.status, 'answered'); assert.equal(calls, 1)
  assert.deepEqual(done.answers, answers()); assert.equal(done.rounds[0].decisions[0].decision, 'answered')
  assert.deepEqual(done.rounds[0].executions, []); assert.equal(done.rounds[0].notify, null); assert.equal(done.rounds[0].rework, null)
  await assert.rejects(board.answer(OWNER, args(record)), { code: 'CONFLICT' })
})

test('only authenticated owner with exact scope and CAS revision may answer', async () => {
  const board = new NativeQuestionBoard(); const record = board.open(input(), { respond })
  for (const actor of [{ kind: 'ai' }, { ...OWNER, via: 'tool' }, { ...OWNER, principal: 'guest' }]) await assert.rejects(board.answer(actor, args(record)), { code: 'FORBIDDEN' })
  for (const extra of [{ sessionId: undefined }, { workspaceId: undefined }, { sessionId: 'other' }, { workspaceId: 'other' }]) await assert.rejects(board.answer(OWNER, args(record, extra)), { code: 'FORBIDDEN' })
  await assert.rejects(board.answer(OWNER, args(record, { expectedRevision: 'stale' })), { code: 'CONFLICT' })
  await assert.rejects(board.answer(OWNER, args(record, { answers: [] })), { code: 'INVALID' })
  assert.equal(board.get({ id: record.id }).state, 'pending')
  assert.equal(board.list({ workspaceId: 'other' }).length, 0)
})

test('CAS settles once, abort beats an in-flight receipt, unknown outcomes are not retryable', async () => {
  const board = new NativeQuestionBoard(); const gate = Promise.withResolvers()
  const record = board.open(input(), { respond: () => gate.promise })
  const running = board.answer(OWNER, args(record))
  assert.equal(board.get({ id: record.id }).state, 'settling')
  await assert.rejects(board.answer(OWNER, args(record)), { code: 'CONFLICT' })
  board.settle(record.id, { state: 'cancelled' }); gate.resolve({ accepted: true, answers: answers() })
  assert.equal((await running).state, 'cancelled')
  for (const [requestId, response] of [['fail', () => Promise.reject(Error('offline'))], ['unknown', () => ({ accepted: true })], ['mismatch', () => ({ accepted: true, answers: answers().map(answer => ({ ...answer, selected: [] })) })]]) {
    const pending = board.open(input({ requestId }), { respond: response })
    assert.equal((await board.answer(OWNER, args(pending))).state, 'response_unknown')
    await assert.rejects(board.answer(OWNER, args(pending)), { code: 'CONFLICT' })
  }
})

test('expiry, abort, board disposal and restart revoke authority', async () => {
  let now = 1000; const board = new NativeQuestionBoard({ clock: () => now })
  const first = board.open(input({ expiresAt: 1100 }), { respond }); now = 1100
  assert.equal(board.get({ id: first.id }).state, 'expired')
  await assert.rejects(board.answer(OWNER, args(first)), { code: 'CONFLICT' })
  const abort = new AbortController(); const second = board.open(input({ requestId: 'second' }), { respond, signal: abort.signal }); abort.abort()
  assert.equal(board.get({ id: second.id }).state, 'cancelled')
  const third = board.open(input({ requestId: 'third' }), { respond }); board.dispose()
  assert.equal(board.get({ id: third.id }).state, 'cancelled'); assert.throws(() => board.open(input(), { respond }), { code: 'CONFLICT' })
  assert.throws(() => new NativeQuestionBoard().get({ id: first.id }), { code: 'NOT_FOUND' })
})
