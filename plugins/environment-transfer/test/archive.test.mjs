import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import zlib from 'node:zlib'
import { FORMAT, FORMAT_VERSION } from '../lib/exporter.js'
import { PathMap, safeMemberName } from '../lib/paths.js'
import { excludeReason } from '../lib/rules.js'
import { stagePackage } from '../lib/stage.js'
import { readTarGz, TarGzWriter } from '../lib/tar.js'
import { stripUrlCredentials } from '../lib/walk.js'
import { tmpdir } from './helpers.mjs'

const sha = (b) => createHash('sha256').update(b).digest('hex')

/** 手工构造一个 tar 头（用于伪造链接、越界路径等）。 */
function rawHeader(name, size, type = '0') {
  const b = Buffer.alloc(512)
  b.write(name, 0, 100, 'utf8')
  b.write('0000644\0', 100); b.write('0000000\0', 108); b.write('0000000\0', 116)
  b.write(size.toString(8).padStart(11, '0') + '\0', 124)
  b.write('00000000000\0', 136)
  b.fill(0x20, 148, 156)
  b.write(type, 156)
  b.write('ustar\0', 257); b.write('00', 263)
  let s = 0
  for (const x of b) s += x
  b.write(s.toString(8).padStart(6, '0') + '\0 ', 148)
  return b
}
function rawTar(entries) {
  const parts = []
  for (const e of entries) {
    const data = Buffer.from(e.data || '')
    parts.push(rawHeader(e.name, data.length, e.type || '0'), data, Buffer.alloc((512 - (data.length % 512)) % 512))
  }
  parts.push(Buffer.alloc(1024))
  return zlib.gzipSync(Buffer.concat(parts))
}
const manifestFor = (files) => JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, kind: 'migration', source: { platform: process.platform, home: '/h', dshHome: '/h/.dsh' }, files })

test('tar 往返：长路径、中文路径、空文件、大文件流式', async () => {
  const dir = await tmpdir()
  const big = path.join(dir, 'big.bin')
  fs.writeFileSync(big, Buffer.alloc(3 << 20, 7))
  const file = path.join(dir, 'a.tar.gz')
  const w = new TarGzWriter(file)
  const long = 'a/'.repeat(80) + 'end.txt'
  await w.addBuffer(long, 'long')
  await w.addBuffer('目录/文件.txt', '中文')
  await w.addBuffer('empty', '')
  const bigMeta = await w.addFile('big.bin', big, { smallLimit: 1 << 20 })
  await w.finish()
  const got = {}
  await readTarGz(file, ({ name }) => {
    const chunks = []
    return { write: (b) => { chunks.push(b) }, end: () => { got[name] = Buffer.concat(chunks) } }
  })
  assert.equal(got[long].toString(), 'long')
  assert.equal(got['目录/文件.txt'].toString(), '中文')
  assert.equal(got.empty.length, 0)
  assert.equal(sha(got['big.bin']), bigMeta.sha256)
})

test('读取拒绝符号链接与硬链接成员', async () => {
  const dir = await tmpdir()
  for (const type of ['1', '2', '3', '6', 'L']) {
    const f = path.join(dir, 't' + type + '.tar.gz')
    fs.writeFileSync(f, rawTar([{ name: 'x', type, data: '' }]))
    await assert.rejects(readTarGz(f, () => null), /不支持的成员类型|tar/)
  }
})

test('解包校验：越界路径、未登记成员、摘要不符、大小上限、缺结束块', async () => {
  const dir = await tmpdir()
  const work = path.join(dir, 'work')
  const write = (name, buf) => { const f = path.join(dir, name); fs.writeFileSync(f, buf); return f }
  await assert.rejects(stagePackage(write('dots.tar.gz', rawTar([{ name: '../evil', data: 'x' }])), { workDir: work }), (e) => e.code === 'unsafe-entry')
  await assert.rejects(stagePackage(write('abs.tar.gz', rawTar([{ name: '/etc/evil', data: 'x' }])), { workDir: work }), (e) => e.code === 'unsafe-entry')
  await assert.rejects(stagePackage(write('dup.tar.gz', rawTar([{ name: 'a', data: 'x' }, { name: 'a', data: 'y' }])), { workDir: work }), (e) => e.code === 'unsafe-entry')
  const okFiles = { 'profile/x': { size: 1, sha256: sha(Buffer.from('x')) } }
  await assert.rejects(stagePackage(write('extra.tar.gz', rawTar([{ name: 'profile/x', data: 'x' }, { name: 'extra', data: 'e' }, { name: 'manifest.json', data: manifestFor(okFiles) }])), { workDir: work }), /未登记/)
  await assert.rejects(stagePackage(write('sum.tar.gz', rawTar([{ name: 'profile/x', data: 'y' }, { name: 'manifest.json', data: manifestFor(okFiles) }])), { workDir: work }), (e) => e.code === 'checksum')
  await assert.rejects(stagePackage(write('missing.tar.gz', rawTar([{ name: 'manifest.json', data: manifestFor(okFiles) }])), { workDir: work }), /缺少成员/)
  await assert.rejects(stagePackage(write('big.tar.gz', rawTar([{ name: 'a', data: 'x'.repeat(5000) }])), { workDir: work, maxBytes: 2048 }), (e) => e.code === 'too-large')
  const truncated = zlib.gzipSync(Buffer.concat([rawHeader('a', 1), Buffer.from('x'), Buffer.alloc(511)]))
  await assert.rejects(stagePackage(write('trunc.tar.gz', truncated), { workDir: work }), /不完整/)
  await assert.rejects(stagePackage(write('notgz.tar.gz', Buffer.from('hello')), { workDir: work }), /gzip/)
  // 失败后不留暂存目录
  assert.deepEqual(fs.readdirSync(path.join(work, 'staging')), [])
  // 正常包通过
  const ok = await stagePackage(write('ok.tar.gz', rawTar([{ name: 'profile/x', data: 'x' }, { name: 'manifest.json', data: manifestFor(okFiles) }])), { workDir: work })
  assert.equal(ok.manifest.kind, 'migration')
})

test('成员路径、路径映射、排除规则', () => {
  assert.equal(safeMemberName('a/b'), 'a/b')
  for (const bad of ['', '/a', 'a/../b', './a', 'a//b', 'a\\b', 'C:/x', 'a\0b']) assert.equal(safeMemberName(bad), null, bad)
  const m = new PathMap([{ from: '/Users/a', to: '/home/b' }, { from: '/Users/a/Projects/x', to: '/srv/x' }])
  assert.equal(m.map('/Users/a/Projects/x/y'), '/srv/x/y')
  assert.equal(m.map('/Users/ab/z'), '/Users/ab/z')
  assert.equal(m.map('/Users/a'), '/home/b')
  const r = m.rewriteText('{"a":"/Users/a/Projects/x","b":"/Users/abc","c":"/Users/a/q"}')
  assert.equal(r.text, '{"a":"/srv/x","b":"/Users/abc","c":"/home/b/q"}')
  assert.equal(r.count, 2)
  // 替换结果不会被较短前缀二次替换
  const chain = new PathMap([{ from: '/Users/a/p', to: '/Users/a/new/p' }, { from: '/Users/a', to: '/home/z' }])
  assert.equal(chain.rewriteText('"/Users/a/p/1"').text, '"/Users/a/new/p/1"')
  assert.equal(excludeReason(['.credentials.yaml']), 'secret')
  assert.equal(excludeReason(['dsh-redline', 'instance.secret']), 'secret')
  assert.equal(excludeReason(['x', '.env.local']), 'secret')
  assert.equal(excludeReason(['keys', 'id_ed25519']), 'secret')
  assert.equal(excludeReason(['a', 'node_modules'], { dir: true }), 'dependencies')
  assert.equal(excludeReason(['package.json.bak-20261121']), 'backup')
  assert.equal(excludeReason(['session.lock']), 'lock')
  assert.equal(excludeReason(['logs', 'op.txt']), 'log')
  assert.equal(excludeReason(['review', 'x.json']), null)
  assert.equal(excludeReason(['tokenizer.json']), null)
  assert.equal(stripUrlCredentials('https://user:tok@github.com/a/b.git'), 'https://github.com/a/b.git')
})
