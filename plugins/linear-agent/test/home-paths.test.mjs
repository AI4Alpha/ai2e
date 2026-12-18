// 项目工作目录保存成相对主目录的写法（A4A-2205）：换机器后仍指向同一个项目；展开只在本机、读取时发生。
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { mergeProjects, resolveProjectCwd } from '../lib/sync.js'
import { FileStateStore, normalizeState } from '../lib/store.js'

const MAC = '/Users/alice'
const LINUX = '/home/bob'

test('同一份保存的映射，在不同主目录的机器上解析成各自的绝对路径', () => {
  const saved = { workbench: '~/Project/workbench', other: '/opt/other' }
  assert.deepEqual(mergeProjects({}, saved, MAC), { workbench: '/Users/alice/Project/workbench', other: '/opt/other' })
  assert.deepEqual(mergeProjects({}, saved, LINUX), { workbench: '/home/bob/Project/workbench', other: '/opt/other' })
  const issue = { project: { id: 'p1', name: 'Workbench' } }
  assert.equal(resolveProjectCwd(issue, saved, MAC).cwd, '/Users/alice/Project/workbench')
  assert.equal(resolveProjectCwd(issue, saved, LINUX).cwd, '/home/bob/Project/workbench')
})

test('页面保存的优先于配置；不能解析的条目被丢弃，不会变成当前目录', () => {
  const merged = mergeProjects({ a: '~/from-config', b: '~/b' }, { a: '~/from-page', c: '../escape', d: 3, e: '' }, MAC)
  assert.deepEqual(merged, { a: '/Users/alice/from-page', b: '/Users/alice/b' })
})

test('旧状态文件里主目录下的绝对路径，读入时改成 ~/…；主目录之外的保持绝对', () => {
  const state = normalizeState({ projects: { a: homedir() + '/Project/a', b: '/opt/b', c: 'relative-to-home', d: '../up', e: 9 } })
  assert.deepEqual(state.projects, { a: '~/Project/a', b: '/opt/b', c: '~/relative-to-home' })
})

test('状态文件往返：读入的绝对路径落盘后再读，仍是 ~/…', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lna-home-'))
  await writeFile(join(root, 'state.json'), JSON.stringify({ version: 1, machineId: 'abcdefghijklmnop', projects: { workbench: homedir() + '/Project/workbench' } }))
  const store = new FileStateStore(root)
  const state = await store.load()
  assert.equal(state.projects.workbench, '~/Project/workbench')
  await store.save(state)
  const onDisk = JSON.parse(await readFile(join(root, 'state.json'), 'utf8'))
  assert.equal(onDisk.projects.workbench, '~/Project/workbench', '落盘的是相对写法，没有本机主目录')
  assert.equal((await new FileStateStore(root).load()).projects.workbench, '~/Project/workbench')
})
