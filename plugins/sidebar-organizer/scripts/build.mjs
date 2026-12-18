// Inline existing wb controls; preserve the maintained upstream distribution.
import { readFileSync, writeFileSync } from 'node:fs';
import { WB_CSS } from '../../ui-kit/src/wb-css.js';
const file = new URL('../lib/client.js', import.meta.url);
const source = readFileSync(file, 'utf8');
const start = source.indexOf('/* workbench-controls:start */');
const end = source.indexOf('/* workbench-controls:end */');
if (start < 0 || end < start) throw new Error('missing control build marker');
const block = '/* workbench-controls:start */\nconst WB_CONTROLS_CSS = ' + JSON.stringify(WB_CSS) + ';\n';
const icons = readFileSync(new URL('../../ui-kit/src/settings-icon.js', import.meta.url), 'utf8').replace(/^export /gm, '');
const next = (source.slice(0, start) + block + source.slice(end)).replace(/\/\* workbench-settings-icons:start \*\/[\s\S]*?\/\* workbench-settings-icons:end \*\//, () => '/* workbench-settings-icons:start */\nconst SettingsIcons = (() => {\n' + icons + '\nreturn { registerSettingsIcon }; })();\n/* workbench-settings-icons:end */');
if (next !== source) writeFileSync(file, next);
console.log('sidebar-organizer controls built');
