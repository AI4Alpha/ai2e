import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { WB_CSS } from '../../ui-kit/src/wb-css.js'
// Generic /*@@MODULE <path> as <Name>@@*/ inlining of ES modules without imports (plugins/ui-kit, same rule as the other plugin builds):
// `export` is dropped and the exported names are returned from an IIFE.
async function inlineModules(code) {
  let out = code
  for (const [all, file, name] of [...code.matchAll(/\/\*@@MODULE (\S+) as (\w+)@@\*\//g)]) {
    const names = []
    // The module's leading comment block may quote the inline marker itself; it is not part of the code.
    const body = (await readFile(new URL('../' + file, import.meta.url), 'utf8')).replace(/^(?:\/\/[^\n]*\n)+/, '').replace(/^export (async function|function|const|let|class) (\w+)/gm, (_m, kind, id) => { names.push(id); return kind + ' ' + id })
    out = out.replace(all, () => 'const ' + name + ' = (function () {\n' + body + '\nreturn { ' + names.join(', ') + ' };\n})();')
  }
  return out
}

/** The exact text of client.js; the tests compare the committed artifact with it. */
export async function buildClient() {
  const source = await readFile(new URL('../src/client.src.js', import.meta.url), 'utf8')
  // The AI2E balance and account page (former ai2e-balance component): its plugin object is built in a nested scope and applied by this one.
  const accountPage = await readFile(new URL('../src/ai2e-account-page.src.js', import.meta.url), 'utf8')
  const balanceSource = (await readFile(new URL('../src/balance-client.src.js', import.meta.url), 'utf8')).replace('    /*@@AI2E_ACCOUNT_PAGE@@*/\n', () => accountPage)
  const balance = 'const Balance = (function () {\n' + balanceSource + '    })();\n'
  const icons = (await readFile(new URL('../../ui-kit/src/settings-icon.js', import.meta.url), 'utf8')).replace(/^export /gm, '')
  const built = await inlineModules(source.replace('/*@@SETTINGS_ICONS@@*/', () => 'const SettingsIcons = (() => {\n' + icons + '\nreturn { registerSettingsIcon }; })();').replace('/*@@WB_CSS@@*/', 'const WB_CSS = ' + JSON.stringify(WB_CSS) + ';').replace('    /*@@BALANCE_CLIENT@@*/\n', () => balance))
  if (built.includes('/*@@')) throw new Error('unreplaced build placeholder in client.js')
  return built
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await writeFile(new URL('../client.js', import.meta.url), await buildClient())
  console.log('built client.js with shared Workbench controls')
}
