import test from 'node:test'
import assert from 'node:assert/strict'
import { createReviewTools } from '../lib/host/tools.js'

const sampleKey = 'a'.repeat(64)
const row = () => ({ sample_key: sampleKey, root_cause: 'The caller confused two contracts.', lesson: 'Check the registered contract before submitting.', validation_summary: 'An isolated boundary test covers malformed input.' })
const wire = () => ({ task_completed: true, task_id: 'task-validation:one', results: [row()] })
const exec = { agent: { id: 'original-session', session: { id: 'nested-session-must-not-win' } }, sessionId: 'untrusted-exec-session' }

// No real service or ledger is created. Any service access is observable, including lookup.
function fixture() {
  const calls = [], ledgerWrites = []
  let resolutions = 0
  const service = {
    async sessionWorkspaceId(sessionId) { calls.push(['workspace', sessionId]); return 'workspace-one' },
    async completeReviewLearning(actor, input) { calls.push(['complete', actor, input]); ledgerWrites.push(input); return { completed: [] } },
  }
  const tools = createReviewTools(async () => { resolutions++; return service })
  return { tool: tools.find(tool => tool.name === 'review_learning_complete'), calls, ledgerWrites, resolutions: () => resolutions }
}

async function invalid(args, expectedPaths) {
  const f = fixture()
  let caught
  try { await f.tool.execute(args, exec) } catch (error) { caught = error }
  assert.ok(caught, 'malformed wire input must reject')
  assert.equal(caught instanceof TypeError, false, 'return an actionable validation error, not a mapping TypeError')
  assert.equal(caught.code, 'INVALID')
  assert.ok(Array.isArray(caught.details?.errors) && caught.details.errors.length)
  for (const error of caught.details.errors) {
    assert.deepEqual(Object.keys(error).sort(), ['path', 'reason'])
    assert.equal(typeof error.path, 'string')
    assert.equal(typeof error.reason, 'string')
    assert.ok(error.reason.trim())
  }
  for (const path of expectedPaths) {
    assert.ok(caught.details.errors.some(error => error.path === path), 'missing actionable path ' + path)
    assert.ok(caught.message.includes(path), 'message must name ' + path)
  }
  assert.equal(f.resolutions(), 0, 'validate before resolving the service')
  assert.deepEqual(f.calls, [], 'invalid input must not resolve a workspace or invoke a service method')
  assert.deepEqual(f.ledgerWrites, [], 'invalid input must not reach the ledger boundary')
  return caught
}

const badShapes = [
  ['samples with camel sampleKey', { task_completed: true, samples: [{ sampleKey }] }, ['task_id', 'results']],
  ['top-level sampleKey', { task_completed: true, sampleKey }, ['task_id', 'results']],
  ['items with generalized_lesson', { task_completed: true, items: [{ sample_key: sampleKey, generalized_lesson: 'Check the contract.' }] }, ['task_id', 'results']],
  ['results with camel sampleKey and generalized_lesson', { task_completed: true, results: [{ sampleKey, root_cause: row().root_cause, generalized_lesson: row().lesson, validation_summary: row().validation_summary }] }, ['task_id', 'results[0].sample_key']],
  ['results with ledger identity extras', { task_completed: true, results: [{ ...row(), reviewId: 'review-one', round: 1, contentVersion: 'version-one', resultKey: 'result-one' }] }, ['task_id']],
  ['sampleResults with camel fields', { task_completed: true, sampleResults: [{ sampleKey, rootCause: row().root_cause, generalizedLesson: row().lesson, validationSummary: row().validation_summary }] }, ['task_id', 'results']],
]
for (const [name, input, paths] of badShapes) {
  test('real malformed shape is actionable without service access: ' + name, async () => {
    await invalid(input, paths)
  })
}

test('strict snake wire maps to the camel service contract and trusted original-session actor', async () => {
  const f = fixture(), input = wire(), before = structuredClone(input)
  assert.deepEqual(await f.tool.execute(input, exec), { completed: [] })
  assert.equal(f.resolutions(), 1)
  assert.deepEqual(f.calls[0], ['workspace', 'original-session'])
  assert.equal(f.calls.length, 2)
  assert.deepEqual(f.calls[1][1], { kind: 'ai', userId: null, sessionId: 'original-session', device: 'host', via: 'tool', principal: null })
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[1][2])), {
    workspaceId: 'workspace-one', taskCompleted: true, taskId: 'task-validation:one',
    results: [{ sampleKey, rootCause: row().root_cause, lesson: row().lesson, validationSummary: row().validation_summary }],
  })
  assert.equal(f.ledgerWrites.length, 1)
  assert.deepEqual(input, before, 'wire input is not rewritten in place')
})

test('no-rule-change branch and explicit workspace map without workspace inference', async () => {
  const f = fixture(), result = row()
  delete result.lesson
  result.no_rule_change_reason = 'The existing boundary remains sufficient.'
  await f.tool.execute({ ...wire(), workspace_id: 'workspace-explicit', results: [result] }, exec)
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0][0], 'complete')
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0][2])), {
    workspaceId: 'workspace-explicit', taskCompleted: true, taskId: 'task-validation:one',
    results: [{ sampleKey, rootCause: result.root_cause, noRuleChangeReason: result.no_rule_change_reason, validationSummary: result.validation_summary }],
  })
})

test('missing agent id never falls back to nested or caller-provided session identity', async () => {
  const f = fixture()
  await f.tool.execute({ ...wire(), workspace_id: 'workspace-explicit' }, { agent: { session: { id: 'nested-session' } }, sessionId: 'caller-session' })
  assert.equal(f.calls.length, 1)
  assert.equal(f.calls[0][1].sessionId, null)
})

test('non-object envelopes reject as validation errors instead of mapping exceptions', async t => {
  for (const [name, input] of [['missing', undefined], ['null', null], ['array', []], ['text', 'bad-envelope'], ['number', 1], ['boolean', true]]) {
    await t.test(name, async () => { await invalid(input, []) })
  }
})

test('literal task completion and required result array are enforced before service access', async t => {
  for (const value of [undefined, false, 'true', 1, null]) {
    await t.test('task_completed ' + String(value), async () => { await invalid({ ...wire(), task_completed: value }, ['task_completed']) })
  }
  for (const [name, value] of [['missing', undefined], ['null', null], ['object', {}], ['text', 'not-results'], ['empty', []], ['over-limit', Array.from({ length: 101 }, row)]]) {
    await t.test('results ' + name, async () => { await invalid({ ...wire(), results: value }, ['results']) })
  }
})

// A dependency-free JSON Schema subset for this public declaration. It evaluates schema
// keywords, not the production validator; unsupported keywords fail the test explicitly.
function schemaAccepts(schema, value) {
  const supported = ['type', 'properties', 'required', 'additionalProperties', 'const', 'minLength', 'maxLength', 'pattern', 'minItems', 'maxItems', 'items', 'oneOf', 'not', 'description']
  for (const key of Object.keys(schema)) assert.ok(supported.includes(key), 'unsupported schema keyword ' + key)
  const object = value !== null && typeof value === 'object' && !Array.isArray(value)
  if (schema.type && !({ object, array: Array.isArray(value), string: typeof value === 'string', boolean: typeof value === 'boolean' })[schema.type]) return false
  if (Object.hasOwn(schema, 'const') && value !== schema.const) return false
  if (object) {
    if (schema.required?.some(key => !Object.hasOwn(value, key))) return false
    if (schema.additionalProperties === false && Object.keys(value).some(key => !Object.hasOwn(schema.properties ?? {}, key))) return false
    for (const [key, child] of Object.entries(schema.properties ?? {})) if (Object.hasOwn(value, key) && !schemaAccepts(child, value[key])) return false
  }
  if (typeof value === 'string') {
    const length = [...value].length
    if (schema.minLength !== undefined && length < schema.minLength) return false
    if (schema.maxLength !== undefined && length > schema.maxLength) return false
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) return false
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) return false
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false
    if (schema.items && value.some(item => !schemaAccepts(schema.items, item))) return false
  }
  if (schema.not && schemaAccepts(schema.not, value)) return false
  if (schema.oneOf && schema.oneOf.filter(branch => schemaAccepts(branch, value)).length !== 1) return false
  return true
}

test('registered schema and execute agree on prose, exact outcome, safe identities and trailing newline boundaries', async t => {
  const schema = fixture().tool.parameters, item = schema.properties.results.items
  assert.deepEqual(item.oneOf, [
    { required: ['lesson'], not: { required: ['no_rule_change_reason'] } },
    { required: ['no_rule_change_reason'], not: { required: ['lesson'] } },
  ])
  const noOutcome = { sample_key: sampleKey, root_cause: row().root_cause, validation_summary: row().validation_summary }
  const noChange = { ...noOutcome, no_rule_change_reason: 'Existing checks are sufficient.' }
  const lf = String.fromCharCode(10), controls = [0, 8, 11, 12, 13, 31, 127].map(code => String.fromCharCode(code))
  const cases = [
    ['lesson only', wire(), true],
    ['no rule change only', { ...wire(), results: [noChange] }, true],
    ['raw sample only', { ...wire(), results: [{ sample_key: sampleKey }] }, false],
    ['no outcome', { ...wire(), results: [noOutcome] }, false],
    ['both outcomes', { ...wire(), results: [{ ...row(), no_rule_change_reason: 'No new rule.' }] }, false],
    ['unsafe workspace', { ...wire(), workspace_id: 'workspace/private' }, false],
    ['workspace double dots', { ...wire(), workspace_id: 'workspace..one' }, false],
    ['safe workspace', { ...wire(), workspace_id: 'workspace.one' }, true],
    ['task trailing LF', { ...wire(), task_id: 'task-one' + lf }, false],
    ['workspace trailing LF', { ...wire(), workspace_id: 'workspace-one' + lf }, false],
    ['sample trailing LF', { ...wire(), results: [{ ...row(), sample_key: sampleKey + lf }] }, false],
    ['unknown wire key', { ...wire(), samples: [] }, false],
    ['empty results', { ...wire(), results: [] }, false],
    ['too many results', { ...wire(), results: Array.from({ length: 101 }, row) }, false],
  ]
  for (const [field, max] of [['root_cause', 500], ['lesson', 800], ['no_rule_change_reason', 500], ['validation_summary', 800]]) {
    const base = field === 'no_rule_change_reason' ? noChange : row()
    assert.equal(typeof item.properties[field].pattern, 'string')
    const pattern = new RegExp(item.properties[field].pattern)
    assert.equal(pattern.test('Actual abstract validation.'), true)
    assert.equal(pattern.test(' ' + String.fromCharCode(9) + lf), false)
    for (const control of controls) assert.equal(pattern.test('text' + control), false)
    for (const [label, value, expected] of [
      ['nonblank', 'Actual abstract validation.', true], ['whitespace', ' ' + String.fromCharCode(9) + lf, false],
      ['exact limit', 'x '.repeat(max).slice(0, max), true], ['over limit', 'x '.repeat(max).slice(0, max + 1), false],
      ...controls.map((control, index) => ['control ' + index, 'text' + control, false]),
    ]) cases.push([field + ' ' + label, { ...wire(), results: [{ ...base, [field]: value }] }, expected])
  }
  for (const [name, input, accepted] of cases) {
    await t.test(name, async () => {
      assert.equal(schemaAccepts(schema, input), accepted, 'registered schema acceptance')
      if (!accepted) await invalid(input, [])
      else { const f = fixture(); await f.tool.execute(input, exec); assert.equal(f.ledgerWrites.length, 1) }
    })
  }
  const description = fixture().tool.description
  for (const char of description) assert.equal(char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127, false, 'tool description contains no literal control characters')
})

test('declared task_id pattern accepts safe ids and agrees with runtime on double dots', async () => {
  const f = fixture(), declared = f.tool.parameters.properties.task_id
  assert.equal(declared.minLength, 1)
  assert.equal(declared.maxLength, 128)
  const pattern = new RegExp(declared.pattern)
  for (const taskId of ['task-validation:one', 'Task_1.foo:bar-baz', 'single.dot']) {
    assert.equal(pattern.test(taskId), true, 'schema must accept safe identity ' + taskId)
    const valid = fixture()
    await valid.tool.execute({ ...wire(), task_id: taskId }, exec)
    assert.equal(valid.ledgerWrites.length, 1)
  }
  for (const taskId of ['bad..id', 'task/private', '.task', 'task id']) {
    assert.equal(pattern.test(taskId), false, 'schema must reject unsafe identity')
    await invalid({ ...wire(), task_id: taskId }, ['task_id'])
  }
})

test('task ids use bounded safe identities, without path or alias coercion', async t => {
  for (const [name, taskId] of [['missing', undefined], ['null', null], ['number', 12], ['empty', ''], ['blank', ' '], ['slash', 'task/private'], ['traversal', 'task..private'], ['leading-dot', '.task'], ['space', 'task id'], ['over-limit', 'a'.repeat(129)]]) {
    await t.test(name, async () => { await invalid({ ...wire(), task_id: taskId }, ['task_id']) })
  }
  for (const taskId of ['a', 'Task_1.foo:bar-baz', 'a'.repeat(128)]) {
    const f = fixture()
    await f.tool.execute({ ...wire(), task_id: taskId }, exec)
    assert.equal(f.calls[1][2].taskId, taskId)
  }
})

test('results require objects and exactly lowercase 64-hex sample keys', async t => {
  for (const [name, result] of [['null', null], ['array', []], ['text', 'wrong-result'], ['number', 1]]) {
    await t.test('row ' + name, async () => { await invalid({ ...wire(), results: [result] }, ['results[0]']) })
  }
  for (const [name, key] of [['missing', undefined], ['null', null], ['number', 1], ['short', 'a'.repeat(63)], ['long', 'a'.repeat(65)], ['uppercase', 'A'.repeat(64)], ['non-hex', 'z'.repeat(64)], ['padded', ' ' + sampleKey]]) {
    await t.test('sample key ' + name, async () => { await invalid({ ...wire(), results: [{ ...row(), sample_key: key }] }, ['results[0].sample_key']) })
  }
})

test('prose fields are nonempty strings with individual 500/800 limits', async t => {
  for (const [field, limit] of [['root_cause', 500], ['lesson', 800], ['no_rule_change_reason', 500], ['validation_summary', 800]]) {
    const base = row()
    if (field === 'no_rule_change_reason') { delete base.lesson; base.no_rule_change_reason = 'No rule changes needed.' }
    for (const [name, value] of [['missing', undefined], ['null', null], ['number', 1], ['empty', ''], ['blank', '   '], ['long', 'x '.repeat(limit).slice(0, limit + 1)]]) {
      await t.test(field + ' ' + name, async () => {
        const result = { ...base, [field]: value }
        const path = 'results[0].' + field
        await invalid({ ...wire(), results: [result] }, [path])
      })
    }
    const f = fixture(), result = { ...base, [field]: 'x '.repeat(limit).slice(0, limit) }
    await f.tool.execute({ ...wire(), results: [result] }, exec)
    assert.equal(f.ledgerWrites.length, 1, field + ' exact maximum is accepted')
  }
})

test('lesson and no_rule_change_reason are mutually exclusive; no aliases rescue missing wire fields', async t => {
  const both = { ...row(), no_rule_change_reason: 'Keep existing guidance.' }, neither = row()
  delete neither.lesson
  await invalid({ ...wire(), results: [both] }, [])
  await invalid({ ...wire(), results: [neither] }, [])
  for (const [wireKey, alias] of [['sample_key', 'sampleKey'], ['root_cause', 'rootCause'], ['lesson', 'generalized_lesson'], ['validation_summary', 'validationSummary']]) {
    await t.test(alias, async () => {
      const result = row(); result[alias] = result[wireKey]; delete result[wireKey]
      await invalid({ ...wire(), results: [result] }, [])
    })
  }
  const input = wire(); input.taskId = input.task_id; delete input.task_id
  await invalid(input, ['task_id'])
})

test('unknown top-level, identity and result metadata are rejected even with all required fields', async t => {
  for (const key of ['sampleKey', 'taskId', 'samples', 'items', 'sampleResults', 'actor', 'session_id', 'sessionId', 'review_id']) {
    await t.test('top ' + key, async () => { await invalid({ ...wire(), [key]: 'not-authority' }, []) })
  }
  for (const key of ['reviewId', 'round', 'contentVersion', 'resultKey', 'sampleKey', 'generalized_lesson', 'extra']) {
    await t.test('result ' + key, async () => { await invalid({ ...wire(), results: [{ ...row(), [key]: 'not-authority' }] }, []) })
  }
})

test('100 result boundary is accepted without duplicate service calls', async () => {
  const f = fixture(), input = { ...wire(), results: Array.from({ length: 100 }, (_, i) => ({ ...row(), sample_key: i.toString(16).padStart(64, '0') })) }
  await f.tool.execute(input, exec)
  assert.equal(f.resolutions(), 1)
  assert.equal(f.calls.length, 2)
  assert.equal(f.ledgerWrites.length, 1)
  assert.equal(f.ledgerWrites[0].results.length, 100)
  assert.equal(f.ledgerWrites[0].results[99].sampleKey, '0'.repeat(62) + '63')
})

test('workspace ids and control characters reject before service access', async t => {
  for (const [name, workspace] of [['null', null], ['empty', ''], ['path', '/private/workspace'], ['number', 1]]) {
    await t.test('workspace ' + name, async () => { await invalid({ ...wire(), workspace_id: workspace }, ['workspace_id']) })
  }
  for (const field of ['root_cause', 'lesson', 'validation_summary']) {
    await t.test(field, async () => { await invalid({ ...wire(), results: [{ ...row(), [field]: 'invalid' + String.fromCharCode(0) }] }, ['results[0].' + field]) })
  }
})

test('pending and invalid input advertise one safe strict-wire completion contract without mutating samples', async () => {
  const calls = [], samples = Object.freeze([Object.freeze({ sampleKey, reviewId: 'pending-review', category: 'failure' })])
  const pendingValue = Object.freeze({ samples })
  const service = {
    async sessionWorkspaceId(id) { calls.push(['workspace', id]); return 'workspace-one' },
    async learningPending(actor, input) { calls.push(['pending', actor.sessionId, input]); return pendingValue },
    async completeReviewLearning() { assert.fail('pending must not complete learning') },
  }
  const pending = createReviewTools(async () => service).find(tool => tool.name === 'review_learning_pending')
  const response = await pending.execute({}, exec)
  assert.deepEqual(response.samples, [{ sampleKey, reviewId: 'pending-review', category: 'failure' }])
  assert.deepEqual(calls, [['workspace', 'original-session'], ['pending', 'original-session', { workspaceId: 'workspace-one' }]])
  assert.deepEqual(Object.keys(pendingValue), ['samples'], 'tool projection must not modify service results')
  const contract = response.completionContract
  assert.equal(contract.tool, 'review_learning_complete')
  assert.deepEqual(contract.required, ['task_completed', 'task_id', 'results'])
  assert.deepEqual(contract.resultRequired, ['sample_key', 'root_cause', 'validation_summary'])
  assert.equal(contract.sampleKeyMapping, 'review_learning_pending.samples[i].sampleKey -> results[i].sample_key')
  assert.match(contract.taskBoundary, /not completion evidence/)
  assert.match(contract.outcome, /exactly one of lesson or no_rule_change_reason/)
  assert.deepEqual(Object.keys(contract.example).sort(), ['results', 'task_completed', 'task_id'])
  assert.deepEqual(Object.keys(contract.example.results[0]).sort(), ['no_rule_change_reason', 'root_cause', 'sample_key', 'validation_summary'])
  assert.equal(JSON.stringify(contract).includes(sampleKey), false, 'static example must not copy actual pending sample identifiers')
  const error = await invalid({}, ['task_completed', 'task_id', 'results'])
  assert.deepEqual(error.details.completionContract, contract)
  const example = structuredClone(contract.example)
  example.results[0].sample_key = sampleKey
  const f = fixture()
  await f.tool.execute(example, exec)
  assert.equal(f.calls[1][2].results[0].sampleKey, sampleKey, 'documented example becomes accepted wire when supplied an actual sample key')
})

test('validation errors never echo supplied secret-like values or arbitrary unknown keys', async () => {
  const sentinel = 'private-value-do-not-echo-4937', keySentinel = 'private-key-do-not-echo-8612'
  const input = { ...wire(), task_id: '/' + sentinel, [keySentinel]: sentinel, results: [{ ...row(), sample_key: sentinel, root_cause: { value: sentinel }, [keySentinel]: sentinel }] }
  const error = await invalid(input, ['task_id', 'results[0].sample_key', 'results[0].root_cause'])
  const publicError = JSON.stringify({ message: error.message, code: error.code, details: error.details })
  assert.equal(publicError.includes(sentinel), false)
  assert.equal(publicError.includes(keySentinel), false)
  assert.doesNotMatch(publicError, /TypeError|Cannot read|reading 'map'/)
})
