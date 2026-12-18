#!/usr/bin/env node
// 生成 Workbench 离线包：当前提交（HEAD）里已跟踪的插件源码与安装说明，打成一个 tgz；不含未提交改动、node_modules 与凭据。
//   node plugins/workbench/scripts/pack.mjs [--out <目录>]     默认输出到仓库根的 dist/（已被 .gitignore 忽略）
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(import.meta.url), '../../../..')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 20 }).trim()
const at = process.argv.indexOf('--out')
const outDir = resolve(at > 0 && process.argv[at + 1] ? process.argv[at + 1] : join(root, 'dist'))
const version = JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8')).version
const sha = git('rev-parse', '--short=9', 'HEAD')
const name = 'workbench-' + version + '-' + sha
const file = join(outDir, name + '.tgz')
fs.mkdirSync(outDir, { recursive: true })
execFileSync('git', ['archive', '--format=tar.gz', '--prefix=' + name + '/', '-o', file, 'HEAD', '--', 'plugins', 'INSTALL.md', 'README.md', 'CHANGELOG.md', 'package.json'], { cwd: root, timeout: 120000 })
const digest = createHash('sha256').update(fs.readFileSync(file)).digest('hex')
fs.writeFileSync(file + '.sha256', digest + '  ' + name + '.tgz\n')
const dirty = git('status', '--porcelain', '--', 'plugins', 'INSTALL.md')
process.stdout.write(file + '\n' + (fs.statSync(file).size / 1048576).toFixed(1) + ' MB  sha256 ' + digest + '\n' + (dirty ? '注意：以下未提交改动不在包内：\n' + dirty + '\n' : ''))
