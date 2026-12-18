import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { localRoots } from '../lib/paths.js'

export async function tmpdir(prefix = 'et-') {
  return fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix)))
}

export async function write(file, content, mode) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true })
  await fs.promises.writeFile(file, content)
  if (mode) await fs.promises.chmod(file, mode)
}

export const read = (file) => fs.promises.readFile(file, 'utf8')
export const exists = (file) => fs.existsSync(file)

export class FakePersistence {
  constructor() { this.sessions = new Map() }
  async list() {
    return [...this.sessions.values()].map((x) => ({ header: x.header, eventCount: x.events.length, sizeBytes: 100 }))
  }
  async open(id) {
    const x = this.sessions.get(id)
    if (!x) throw new Error('missing session ' + id)
    return { read: async () => ({ eventState: 'detached', events: x.events }), close: async () => {} }
  }
  async create(header) {
    if (this.sessions.has(header.id)) throw new Error('SessionAlreadyExistsError')
    const x = { header, events: [] }
    this.sessions.set(header.id, x)
    return { append: async (ev) => { x.events.push(...ev) }, flush: async () => {}, close: async () => {} }
  }
}

export class FakeRegistry {
  constructor(items = []) { this.items = items; this.archivedSessionIds = []; this.pinnedSessionIds = []; this.n = 0 }
  list() { return this.items }
  async resolveByPath(p) { return this.items.find((w) => w.path === p) }
  async create(p, title) {
    const w = { id: 'new-' + (++this.n), path: p, title, sessionIds: [], attachSession: async (id) => { w.sessionIds.push(id) } }
    this.items.push(w)
    return w
  }
}

/** 构造一台“机器”：HOME、~/.dsh、profile、本地插件仓库、工作区、会话。 */
export async function makeMachine(root, { withContent = true } = {}) {
  const home = path.join(root, 'home')
  const dshHome = path.join(home, '.dsh')
  const profileDir = path.join(dshHome, 'profiles', 'desktop')
  await fs.promises.mkdir(profileDir, { recursive: true })
  const roots = localRoots({ profileDir, home })
  const persistence = new FakePersistence()
  const registry = new FakeRegistry()
  const env = {
    roots, profileName: 'desktop', hostname: 'test', dshVersion: '0.2.2-rc.5', toolVersion: '0.1.0',
    persistence: () => persistence, workspaceRegistry: () => registry, projectionCache: () => null, pnpm: () => null,
    logger: { warn() {}, info() {} },
  }
  await write(path.join(dshHome, 'storages', 'workspace.json'), JSON.stringify({ unit: { name: 'workspace', version: 2 }, global: { initialized: true, workspaceIds: [], archivedSessionIds: [], pinnedSessionIds: [] }, tables: { workspaces: {} } }))
  if (!withContent) {
    await write(path.join(profileDir, 'package.json'), JSON.stringify({ name: 'p', private: true, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } }, dependencies: { other: '1.0.0' } }, null, 2))
    await write(path.join(profileDir, 'cordis.patch.yml'), '[]\n')
    return { home, dshHome, profileDir, roots, env, persistence, registry }
  }
  const repo = path.join(home, 'Projects', 'wb')
  await write(path.join(repo, 'plugins', 'alpha', 'package.json'), JSON.stringify({ name: '@x/alpha', version: '1.0.0' }))
  await write(path.join(repo, 'plugins', 'alpha', 'index.js'), 'export const a = 1\n')
  await write(path.join(repo, 'plugins', 'alpha', 'run.sh'), '#!/bin/sh\necho hi\n', 0o755)
  await write(path.join(repo, 'plugins', 'alpha', 'node_modules', 'junk', 'index.js'), 'junk')
  await write(path.join(repo, 'plugins', 'beta', 'package.json'), JSON.stringify({ name: '@x/beta', version: '2.0.0' }))
  await write(path.join(repo, 'plugins', 'beta', 'bootstrap.mjs'), "import '../alpha/index.js'\n")
  await write(path.join(profileDir, 'package.json'), JSON.stringify({
    name: 'p', private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@x/beta'] } },
    dependencies: { '@x/alpha': 'link:' + path.join(repo, 'plugins', 'alpha'), '@x/beta': 'link:../../../Projects/wb/plugins/beta', reg: '^1.2.3' },
  }, null, 2))
  await write(path.join(profileDir, 'cordis.patch.yml'), '- id: x\n  config:\n    dir: ' + path.join(home, 'Projects', 'wb') + '\n')
  await write(path.join(profileDir, 'package.json.bak-1'), 'old')
  await write(path.join(profileDir, 'node_modules', 'x', 'index.js'), 'x')
  await write(path.join(profileDir, 'dsh-redline', 'instance.secret'), 'shh')
  await write(path.join(dshHome, '.credentials.yaml'), 'secret: 1')
  await write(path.join(dshHome, 'cache', 'a.bin'), 'cache')
  await write(path.join(dshHome, 'review', 'ws1', 'r1.json'), JSON.stringify({ cwd: path.join(home, 'Projects', 'site') }))
  await write(path.join(dshHome, 'review', 'app.log'), 'log')
  await write(path.join(dshHome, 'storages', 'session_projcache', 'c.json'), '{}')
  await write(path.join(dshHome, 'storages', 'ssh_ops_settings.json'), '{"a":1}')
  await write(path.join(home, '.workbench', 'config-board', 'workspaces', 'ws1', 'config.json'), '{"k":"v"}')
  const site = path.join(home, 'Projects', 'site')
  await write(path.join(site, 'index.html'), '<h1>site</h1>')
  await write(path.join(site, '.env'), 'TOKEN=1')
  await write(path.join(site, 'sub', 'a.txt'), 'a')
  const raw = JSON.parse(await read(path.join(dshHome, 'storages', 'workspace.json')))
  raw.tables.workspaces.ws1 = { path: site, title: 'site', sessionIds: ['s1'], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
  raw.global.workspaceIds = ['ws1']
  raw.global.pinnedSessionIds = ['s1']
  await write(path.join(dshHome, 'storages', 'workspace.json'), JSON.stringify(raw))
  registry.items.push({ id: 'ws1', path: site, title: 'site', sessionIds: ['s1'] })
  registry.pinnedSessionIds = ['s1']
  const digest = 'ab'.repeat(32)
  await write(path.join(dshHome, 'attachments', 'v1', 'objects', 'ab', digest), Buffer.alloc(0))
  // 让附件文件名等于内容摘要
  const { createHash } = await import('node:crypto')
  const bytes = Buffer.from('image-bytes')
  const real = createHash('sha256').update(bytes).digest('hex')
  await fs.promises.rm(path.join(dshHome, 'attachments', 'v1', 'objects', 'ab'), { recursive: true })
  await write(path.join(dshHome, 'attachments', 'v1', 'objects', real.slice(0, 2), real), bytes)
  persistence.sessions.set('s1', { header: { type: 'session', version: 4, id: 's1', createdAt: 1, cwd: site }, events: [{ seq: 0, type: 'user/message', content: [{ type: 'image', ref: { id: 'sha256:' + real } }] }] })
  persistence.sessions.set('s2', { header: { type: 'session', version: 4, id: 's2', createdAt: 2, cwd: '/elsewhere' }, events: [{ seq: 0, type: 'user/message', text: 'hi' }] })
  return { home, dshHome, profileDir, roots, env, persistence, registry, repo, site, digest: real }
}
