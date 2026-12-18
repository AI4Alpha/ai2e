// Compose original component patches into the native Workbench bundle.
import { readFileSync, writeFileSync } from 'node:fs'
import { discoverPlugins } from './lib/catalog.js'
import { componentRows } from './lib/components.js'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildComponents } from './lib/components.js'
export { buildComponents } from './lib/components.js'
const root = dirname(fileURLToPath(import.meta.url))
// Same inliner as plugins/linear-agent/build.mjs: `/*@@MODULE <path> as <Name>@@*/` becomes that import-free ES module's code.
export function inlineModule(code, name, file) {
  if (/^\s*import\s/m.test(code)) throw new Error(file + ' must not import anything to be inlined')
  const names = []
  const body = code.replace(/^export (async function|function|const|let|class) (\w+)/gm, (_all, kind, id) => {
    names.push(id)
    return kind + ' ' + id
  })
  if (/^export\s/m.test(body)) throw new Error(file + ': only `export function|const|let|class name` is supported')
  return 'const ' + name + ' = (function () {\n' + body + '\nreturn { ' + names.join(', ') + ' };\n})();'
}
export function buildClient() {
  const rows = Object.fromEntries(discoverPlugins().filter(p => p.inCatalog && !p.self)
    .flatMap(p => componentRows(p).map(row => [row.rowId, p.title])))
  return readFileSync(join(root, 'src/client.src.js'), 'utf8')
    .replace(/\/\*@@MODULE (\S+) as (\w+)@@\*\//g, (_all, file, name) => inlineModule(readFileSync(join(root, 'src', file), 'utf8'), name, file))
    .replace('{}; // WORKBENCH_ROWS', JSON.stringify(rows) + ';')
    .replace('{}; // WORKBENCH_ZH', JSON.stringify(JSON.parse(readFileSync(join(root, 'locale/zh.json'), 'utf8')).settings) + ';')
    .replace('{}; // WORKBENCH_EN', JSON.stringify(JSON.parse(readFileSync(join(root, 'locale/en.json'), 'utf8')).settings) + ';')
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'components.patch.yml'), buildComponents())
  writeFileSync(join(root, 'client.js'), buildClient())
  console.log('components.patch.yml and client.js written')
}
