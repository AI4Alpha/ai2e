import test from 'node:test'
import assert from 'node:assert/strict'
import { compareVersions, parseRange, compatProblems, SUPPORTED_FLOOR } from '../lib/compat.js'
import { discoverPlugins } from '../lib/catalog.js'

test('版本比较：预发布按段比较，正式版大于同号预发布', () => {
  assert.equal(compareVersions('0.2.1-rc.4', '0.2.2-rc.3'), -1)
  assert.equal(compareVersions('0.2.2-rc.5', '0.2.2-rc.3'), 1)
  assert.equal(compareVersions('0.2.2-rc.10', '0.2.2-rc.9'), 1)
  assert.equal(compareVersions('0.2.2', '0.2.2-rc.9'), 1)
  assert.equal(compareVersions('0.2.1-rc.4', '0.2.1-rc.4'), 0)
  assert.throws(() => compareVersions('latest', '0.2.1-rc.4'))
})

test('范围解析', () => {
  assert.deepEqual(parseRange('>=0.2.1-rc.4 <0.4.0-0'), { floor: '0.2.1-rc.4', ceiling: '<0.4.0-0' })
  assert.deepEqual(parseRange('>=3.18.5'), { floor: '3.18.5', ceiling: null })
})

test('兼容检查：抬高下限、缺上限、无法解析都会报告', () => {
  const ok = { engines: { dsh: '>=0.2.0-rc.1 <0.4.0-0' }, peerDependencies: { '@deepseek-ai/dsh-tools': '>=0.2.1-rc.4 <0.4.0-0', '@deepseek-ai/schemastery': '>=3.18.5' } }
  assert.deepEqual(compatProblems(ok), [])
  assert.match(compatProblems({ engines: { dsh: '>=0.2.2-rc.3 <0.4.0-0' } })[0], /下限 0\.2\.2-rc\.3 高于/)
  assert.match(compatProblems({ peerDependencies: { '@deepseek-ai/dsh-llm': '>=0.2.0-rc.1' } })[0], /上限应为/)
  assert.match(compatProblems({ engines: { dsh: 'latest' } })[0], /上限应为/)
  assert.deepEqual(compatProblems({}), [])
})

test('仓库里每个组件的 DSH 版本声明都覆盖 ' + SUPPORTED_FLOOR + ' 到 0.4.0 之前', () => {
  for (const plugin of discoverPlugins()) assert.deepEqual(compatProblems(plugin.pkg), [], plugin.id)
})
