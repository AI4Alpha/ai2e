// Static checks: build-time library only (no DSH declaration, not in the Workbench catalog), inlineable sources, syntax.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const check = (cond, msg) => { if (!cond) problems.push(msg); };

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
check(pkg.name === '@dsh-local/ui-kit' && pkg.private === true && pkg.type === 'module', 'package identity');
check(!pkg.dsh, 'ui-kit is not a DSH component: package.json must not declare dsh');
check(!pkg.dependencies && !pkg.devDependencies && !pkg.exports, 'no dependencies, no runtime exports');
const catalog = JSON.parse(readFileSync(join(root, '..', 'workbench', 'catalog.json'), 'utf8'));
check(!Object.keys(catalog.plugins).includes('ui-kit'), 'ui-kit must not be listed in plugins/workbench/catalog.json');

const sources = readdirSync(join(root, 'src')).map((f) => 'src/' + f);
for (const rel of sources) {
  const code = readFileSync(join(root, rel), 'utf8');
  check(!/^\s*import\s/m.test(code), rel + ' must not import (it is inlined into plugin bundles)');
  check(!/https?:\/\//.test(code), rel + ' must not reference remote resources');
  check(!/^export\s+(?!async function|function|const|let|class)/m.test(code), rel + ': only export function|const|let|class name');
}
// 插件不得重复定义 ui-kit 已有的组件：既不能改写 wb- 组件本体的规则，也不能再写一套同名的自有类。
// 允许在自己的容器下做局部微调（选择器以自有类开头，如 .cfb-home-table td），那不算重复定义。
const OWN = { settings: ['settings', 'settings-head', 'settings-body', 'settings-foot', 'setting-group', 'setting-title', 'setting-row', 'setting-label', 'setting-control', 'setting-err', 'tip', 'check', 'disclosure'], table: ['table', 'table-wrap'], tabs: ['tabs', 'tab'], drawer: ['drawer', 'drawer-root', 'drawer-scrim', 'drawer-head', 'drawer-foot'], form: ['field', 'field-label', 'field-help', 'state'], popover: ['popover'], notice: ['notice', 'notice-body', 'notice-actions', 'hint', 'errorbox'], seg: ['seg'], dropdown: ['drop', 'drop-pop', 'drop-item'], page: ['page-head', 'page-title', 'page-sep', 'page-actions', 'heading', 'heading-actions'] };
const pluginsDir = join(root, '..');
for (const plugin of readdirSync(pluginsDir)) {
  const srcDir = join(pluginsDir, plugin, 'client', 'src');
  let names; try { names = readdirSync(srcDir).filter((f) => f.endsWith('.js')); } catch { continue; }
  const code = names.map((f) => readFileSync(join(srcDir, f), 'utf8')).join('\n');
  for (const [mod, parts] of Object.entries(OWN)) {
    if (!code.includes('ui-kit/src/wb-' + mod + '.js')) continue;
    const prefix = (code.match(/\.([a-z]{2,4})-page[{ .,]/) || [])[1];
    for (const part of parts) {
      check(!new RegExp('(^|[}\\n])\\.wb-' + part + '[{:\\[ ][^{}]*\\{', 'm').test(code.replace(/\$\{[^}]*\}/g, '')) || plugin === 'ui-kit', plugin + ': 不要改写 .wb-' + part + ' 本体，改 ui-kit 或在自有容器下微调');
      if (prefix) check(!new RegExp('\\.' + prefix + '-' + part + '[{:\\[ ]').test(code), plugin + ': .' + prefix + '-' + part + ' 与 ui-kit 的 wb-' + part + ' 重复，请改用 wb-' + part);
    }
  }
}

const files = [...sources, ...['scripts', 'test'].flatMap((dir) => readdirSync(join(root, dir)).filter((f) => /\.[cm]?js$/.test(f)).map((f) => dir + '/' + f))];
for (const rel of files) {
  try { execFileSync(process.execPath, ['--check', join(root, rel)], { stdio: 'pipe' }); }
  catch (e) { problems.push('syntax ' + rel + ': ' + String(e.stderr || e.message).split('\n').slice(0, 3).join(' ')); }
}

if (problems.length) {
  console.error(problems.map((p) => '✖ ' + p).join('\n'));
  process.exit(1);
}
console.log('package checks passed');
