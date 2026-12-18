import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const file = path => new URL(path, import.meta.url);
const read = path => fs.readFileSync(file(path), 'utf8');
export function buildClient() {
  const journal = read('./src/dom-journal.js').replace(/^export /gm, '').trimEnd();
  const embed = text => text.split('\n').map(line => line && '    ' + line).join('\n');
  const source = read('./src/client.src.js').replace('    // DOM_JOURNAL', () => embed(journal));
  const modules = ['navigation', 'sidebar-dom', 'sidebar-client', 'web-sidebar-dom', 'web-sidebar-client', 'panel-group-dot', 'switch-theme'].map(name => read('./src/' + name + '.js')
    .replace(/^(?:import |export \{).*;\n/gm, '').replace(/^export /gm, '').trimEnd()).join('\n\n');
  const worktreeSettings = ['../ui-kit/src/wb-css.js', '../ui-kit/src/wb-select.js', '../ui-kit/src/wb-tabs.js', '../ui-kit/src/wb-settings.js', './src/worktree-settings.js']
    .map(path => read(path).replace(/^export /gm, '').trimEnd()).join('\n\n');
  const settingsIcons = 'const SettingsIcons = (() => {\n' + read('../ui-kit/src/settings-icon.js').replace(/^export /gm, '') + '\nreturn { registerSettingsIcon }; })();';
  const client = source.replace('    // SETTINGS_ICONS_MODULE', () => embed(settingsIcons)).replace('    // SIDEBAR_MODULES', () => embed(modules))
    .replace('    // WORKTREE_SETTINGS_MODULE', () => embed(worktreeSettings));
  return client;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  fs.writeFileSync(file('./client.js'), buildClient());
}
