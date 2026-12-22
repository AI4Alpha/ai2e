import test from 'node:test'
import assert from 'node:assert/strict'
import { scoreActivity, readEvents, transcript, createReviewTracker, runReview, isReviewAgent, recordReviewSave, exchangeFor, EXPLICIT_NOTE, REVIEW_SESSION_PREFIX } from '../lib/review.js'
import { createActivityLog } from '../lib/activity.js'

const text = (t) => [{ type: 'text', text: t }]
const user = (t, kind = 'user') => ({ type: 'user/message', data: { source: { kind }, content: text(t) } })
const assistant = (t) => ({ type: 'assistant/message', data: { message: { content: text(t) } } })

function fakeSession(events = []) {
  return {
    events,
    header: { cwd: '/tmp/project' },
    get seq() { return this.events.length },
    eventAt(i) { return this.events[i] },
    snapshotEvents(from, to) { return this.events.slice(from, to) },
  }
}

test('activity score uses dsh-mnemon weights', () => {
  assert.equal(scoreActivity({ userTextLength: 40, turns: 1 }).eligible, false)
  assert.deepEqual(scoreActivity({ userTextLength: 200, turns: 2 }), { score: 5, eligible: true })
  assert.equal(scoreActivity({ turns: 2, toolCalls: 10, toolNames: 4 }).score, 2 + 2 + 2)
})

test('readEvents keeps only the user\'s own messages and assistant text, and sees opt-out', () => {
  const read = readEvents([
    { type: 'turn/start' }, user('部署到 docker_local，地址 https://x'), user('recalled', 'workbench-memory'),
    { type: 'tool/call', data: { name: 'bash' } }, { type: 'tool/result' }, assistant('已部署'), { type: 'turn/end' },
  ])
  assert.deepEqual(read.entries.map((e) => e.role), ['user', 'assistant'])
  assert.equal(read.activity.turns, 1)
  assert.equal(read.activity.toolCalls, 1)
  assert.equal(read.optOut, false)
  assert.equal(readEvents([user('这段不要记住')]).optOut, true)
})

test('transcript keeps the newest entries within the budget, in order', () => {
  const entries = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: 'x'.repeat(100) + i }))
  const out = transcript(entries, 1000)
  assert.ok(out.length <= 1000)
  assert.ok(out.endsWith('49\n'))
  assert.ok(out.indexOf('48') < out.indexOf('49'))
})

function fakeHost({ onPrompt = () => {} } = {}) {
  const created = []
  const archived = []
  const ctx = {
    get(name) {
      if (name === 'agents') return {
        async create(options) {
          const session = fakeSession([])
          const registered = { tools: [], guard: undefined, sections: [] }
          const agentCtx = {
            tools: { restrict: ({ allow }) => { registered.tools = allow }, guard: (fn) => { registered.guard = fn } },
            systemPrompt: { section: (s) => registered.sections.push(s) },
          }
          const agent = {
            id: options.sessionId, session,
            followup(message) {
              session.events.push({ type: 'user/message', data: message })
              onPrompt(message.content[0].text, agent, registered)
              session.events.push(assistant('nothing to save'))
            },
            async whenIdle() {},
          }
          await options.setup(agentCtx, agent)
          created.push({ options, registered })
          return { agent, async dispose() { agent.disposed = true } }
        },
      }
      if (name === 'workspaceRegistry') return { async archiveSession(id) { archived.push(id) } }
      return undefined
    },
  }
  return { ctx, created, archived }
}

test('runReview runs an isolated Agent limited to the memory tools, then disposes and archives it', async () => {
  let seenPrompt = ''
  const host = fakeHost({
    onPrompt: (prompt, agent, registered) => {
      seenPrompt = prompt
      assert.ok(isReviewAgent(agent))
      // the guard refuses shared scopes and other tools
      assert.match(registered.guard({ name: 'workbench_memory_add', arguments: { scope: 'team' } }), /personal/)
      assert.match(registered.guard({ name: 'bash', arguments: {} }), /cannot use/)
      assert.equal(registered.guard({ name: 'workbench_memory_add', arguments: { scope: 'personal' } }), undefined)
      // deletions only from the user's own personal scopes
      assert.equal(registered.guard({ name: 'workbench_memory_remove', arguments: { dataset_id: 'mine' } }), undefined)
      assert.match(registered.guard({ name: 'workbench_memory_remove', arguments: { dataset_id: 'team' } }), /personal/)
      assert.match(registered.guard({ name: 'workbench_memory_remove', arguments: { dataset_id: 'unknown' } }), /personal/)
      recordReviewSave(agent.id, { kind: 'save', scope: { name: '个人全局' }, text: 'x' })
      recordReviewSave(agent.id, { kind: 'forget', scope: { name: '个人全局' }, text: '' })
    },
  })
  const parent = { session: fakeSession([]), options: { provider: 'p', model: 'm' } }
  let invalidated = false
  const scopes = { mine: { scope: 'personal', owned: true }, team: { scope: 'team', owned: true } }
  const result = await runReview({
    ctx: host.ctx, parent, memory: { invalidate: () => { invalidated = true }, cachedScope: (id) => scopes[id] ?? null },
    projectFor: async () => ({ label: 'workbench' }), text: '[用户]\nhello', maxTokens: 4096,
  })
  assert.equal(result.saved, 1)
  assert.deepEqual(result.writes.map((w) => w.kind), ['save', 'forget'])
  assert.equal(result.summary, 'nothing to save')
  assert.ok(invalidated)
  assert.match(seenPrompt, /Project: workbench/)
  assert.match(seenPrompt, /\[用户\]\nhello/)
  const [{ options, registered }] = host.created
  assert.ok(options.sessionId.startsWith(REVIEW_SESSION_PREFIX))
  assert.deepEqual(options.agentOptions, { provider: 'p', model: 'm', maxTokens: 4096 })
  assert.deepEqual(registered.tools, ['workbench_memory_search', 'workbench_memory_read', 'workbench_memory_add', 'workbench_memory_remove'])
  assert.equal(registered.sections[0].name, 'deployment:persona-prefix')
  assert.deepEqual(host.archived, [options.sessionId])
})

test('tracker reviews only new activity after the conversation goes idle, then moves the watermark', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 })
  const session = fakeSession([user('old history that must not be reviewed')])
  const agent = { session, status: 'running', options: { provider: 'p', model: 'm' } }
  const prompts = []
  const host = fakeHost({ onPrompt: (prompt) => prompts.push(prompt) })
  const results = []
  const settings = { autoReview: true, reviewDelayMs: 30000, reviewMinIntervalMs: 300000, reviewMaxPerSession: 20, reviewMaxContextChars: 24000, reviewMaxTokens: 8192 }
  const tracker = createReviewTracker({
    ctx: host.ctx, agent, memory: {}, projectFor: async () => null, settings: () => settings, ready: () => true, onResult: (r) => results.push(r),
  })

  // A short exchange is not worth a review.
  session.events.push({ type: 'turn/start' }, user('hi'), assistant('hello'))
  tracker.turnEnded()
  assert.equal(tracker.state.scheduled, false)

  // Enough activity schedules a review; it waits for the delay and for the conversation to be idle.
  session.events.push({ type: 'turn/end' })
  for (let i = 0; i < 3; i++) session.events.push({ type: 'turn/start' }, user('请记住：回测滑点按万分之二计算，手续费按万分之一，'.repeat(2)), assistant('好'), { type: 'turn/end' })
  tracker.turnEnded()
  assert.equal(tracker.state.scheduled, true)
  agent.status = 'idle'
  t.mock.timers.tick(30000)
  for (let i = 0; i < 20 && !results.length; i++) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /old history/)
  assert.match(prompts[0], /回测滑点/)
  assert.equal(results[0].ok, true)
  assert.equal(tracker.state.watermark, session.events.length)

  // Nothing new: no second review.
  tracker.turnEnded()
  assert.equal(tracker.state.scheduled, false)
  tracker.dispose()
})

test('tracker skips a conversation where the user asked not to remember', () => {
  const session = fakeSession([])
  const agent = { session, status: 'idle' }
  const tracker = createReviewTracker({
    ctx: fakeHost().ctx, agent, memory: {}, projectFor: async () => null, ready: () => true,
    settings: () => ({ autoReview: true, reviewDelayMs: 30000, reviewMinIntervalMs: 0, reviewMaxPerSession: 20, reviewMaxContextChars: 24000, reviewMaxTokens: 8192 }),
  })
  for (let i = 0; i < 6; i++) session.events.push({ type: 'turn/start' }, user('这次对话不要记住，' + 'x'.repeat(80)), { type: 'turn/end' })
  tracker.turnEnded()
  assert.equal(tracker.state.scheduled, false)
  tracker.dispose()
})

test('explicit save reviews the chosen reply with the messages before it', async () => {
  const session = fakeSession([
    { type: 'turn/start', data: { turn: 1 } }, user('first question'), { type: 'assistant/message', data: { message: { id: 'a1', content: text('first answer') } } }, { type: 'turn/end' },
    { type: 'turn/start', data: { turn: 2 } }, user('部署在哪？'), { type: 'assistant/message', data: { message: { id: 'a2', content: text('docker_local /opt/cognee-ai4a') } } }, { type: 'turn/end' },
    { type: 'turn/start', data: { turn: 3 } }, user('later'), { type: 'assistant/message', data: { message: { id: 'a3', content: text('later answer') } } },
  ])
  const found = exchangeFor(session, 'a2')
  assert.equal(found.turn, 2)
  assert.deepEqual(found.entries.map((e) => e.text), ['first question', 'first answer', '部署在哪？', 'docker_local /opt/cognee-ai4a'])
  assert.equal(exchangeFor(session, 'missing'), null)
  let prompt = ''
  const host = fakeHost({ onPrompt: (p) => { prompt = p } })
  await runReview({ ctx: host.ctx, parent: { session: fakeSession([]), options: { provider: 'p', model: 'm' } }, memory: {}, projectFor: async () => null,
    text: transcript(found.entries, 4000), maxTokens: 2048, explicit: true })
  assert.ok(prompt.includes(EXPLICIT_NOTE))
  assert.ok(prompt.endsWith('Review it now.'))
})

test('activity log keeps what each turn read and wrote, bounded per session', () => {
  const log = createActivityLog()
  log.context('s1', 3, { resident: [{ id: 'r' }], recalled: [{ text: '  a\n fact ', dataId: 'd1', scope: { id: 'ds', scope: 'team', label: '量化组' } }], residentScope: null })
  log.search('s1', 3)
  log.write('s1', 3, { kind: 'save', scope: { datasetId: 'ds2', scope: 'personal', name: '个人全局' }, text: 'prefers Chinese' })
  log.write('s1', 3, { kind: 'save', scope: null, text: 'from review', via: 'review' })
  const turn = log.get('s1', 3)
  assert.equal(turn.resident, 1)
  assert.deepEqual(turn.recalled, [{ datasetId: 'ds', scope: 'team', name: '团队「量化组」', memoryId: 'd1', text: 'a fact' }])
  assert.equal(turn.searches, 1)
  assert.deepEqual(turn.writes.map((w) => [w.via, w.text]), [['conversation', 'prefers Chinese'], ['review', 'from review']])
  assert.equal(log.lastTurn('s1'), 3)
  assert.equal(log.get('s1', 4), null)
  log.search('', 1)
  assert.equal(log.lastTurn(''), null)
})
