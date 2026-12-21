import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createModelDefaults, modelDefaultsHandler } from '../lib/model-defaults.js'
import { ModelSettings } from '../../review/lib/model-settings.js'
import { createModelStore, conversationModel } from '../../linear-agent/lib/models.js'
import { createModelSettings as architectureSettings } from '../../architecture-map/lib/model-settings.js'
import { FULL_REPO } from './full-repo.mjs'

// 工作流插件不在本项目里时跳过。
const workflowSettings = FULL_REPO.skip ? null : (await import('../../workflow/lib/agent-model.mjs')).createModelSettings

// File-backed real adapters, isolated from user's profile/credentials. No model
// stream, conversation, workflow or diagram generation can run in this test.
test('one persisted global route flows live through all four consumers without overwriting direct choices', FULL_REPO, async t => {
  const home = mkdtempSync(join(tmpdir(), 'wb-model-consumers-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const file = join(home, 'workbench', 'defaults.json')
  const defaults = createModelDefaults(file)
  const readGlobal = () => createModelDefaults(file).read()
  const a = { provider: 'fixture', model: 'a', reasoningEffort: 'low' }
  const b = { provider: 'fixture', model: 'b', reasoningEffort: 'high' }
  const direct = { provider: 'fixture', model: 'direct', reasoningEffort: 'low' }
  let available = true
  const getLlm = () => ({
    listProviders: () => [{ id: 'fixture' }],
    listModels: () => available ? ['a', 'b', 'direct'].map(id => ({ id, reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } })) : [],
  })
  const handler = modelDefaultsHandler(defaults, getLlm)
  const save = async route => {
    const response = await handler(new Request('http://fixture.invalid/api/workbench/model-defaults', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ route }),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  const review = new ModelSettings({ root: join(home, 'review'), getGlobalModel: readGlobal })
  const linear = createModelStore({ root: join(home, 'linear'), getGlobalModel: readGlobal })
  const architecture = architectureSettings({ file: join(home, 'architecture', 'models.json'), getLlm, getGlobalModel: readGlobal })
  const workflow = workflowSettings({ file: join(home, 'workflow', 'models.json'), getLlm, getGlobalModel: readGlobal })
  const follow = { followGlobal: true }
  review.write({ reviewer: follow, describer: direct, session: follow })
  linear.write({ issue: follow, weekly: direct })
  await architecture.save({ diagram: follow })
  await workflow.save('agent', follow)
  const check = async expected => {
    assert.deepEqual(review.pick('reviewer'), expected)
    assert.deepEqual(review.pick('describer'), direct)
    assert.deepEqual(conversationModel(linear, 'issue').route, expected)
    assert.deepEqual(conversationModel(linear, 'weekly').route, direct)
    assert.deepEqual((await architecture.resolve()).route, expected)
    assert.deepEqual(await workflow.resolve(), expected)
  }
  await save(a)
  await check(a)
  const choiceFiles = [review.file, join(home, 'linear', '_models.json'), join(home, 'architecture', 'models.json'), join(home, 'workflow', 'models.json')]
  const before = choiceFiles.map(path => readFileSync(path, 'utf8'))
  await save(b)
  await check(b)
  assert.deepEqual(choiceFiles.map(path => readFileSync(path, 'utf8')), before, 'global changes do not rewrite consumer choices')
  await save(null)
  assert.equal(review.pick('reviewer'), null)
  assert.equal(conversationModel(linear, 'issue').route, null)
  assert.equal((await architecture.resolve()).ok, false)
  await assert.rejects(workflow.resolve(), /全局/)
  assert.deepEqual(review.pick('describer'), direct)
  assert.deepEqual(conversationModel(linear, 'weekly').route, direct)
  await save(b)
  available = false
  assert.equal((await architecture.resolve()).ok, false)
  await assert.rejects(workflow.resolve(), /全局/)
  const view = await (await handler(new Request('http://fixture.invalid/api/workbench/model-defaults'))).json()
  assert.equal(view.available, false)
  assert.deepEqual(view.route, b, 'an unavailable catalog does not silently replace or erase the saved route')
  assert.deepEqual(choiceFiles.map(path => readFileSync(path, 'utf8')), before)
  available = true
  await check(b)
})
