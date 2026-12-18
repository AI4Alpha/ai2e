// 构建 client.js：内联 ui-kit 的共用控件样式（含设置页骨架 wb-settings、复选框 wb-check、折叠块 wb-disclosure）与设置图标注册。
import { readFile, writeFile } from 'node:fs/promises'
import { WB_CSS } from '../../ui-kit/src/wb-css.js'
import { WB_TABS_CSS } from '../../ui-kit/src/wb-tabs.js'
import { WB_NOTICE_CSS } from '../../ui-kit/src/wb-notice.js'
import { WB_SETTINGS_CSS } from '../../ui-kit/src/wb-settings.js'
const source = await readFile(new URL('../src/client.src.js', import.meta.url), 'utf8')
const icons = (await readFile(new URL('../../ui-kit/src/settings-icon.js', import.meta.url), 'utf8')).replace(/^export /gm, '')
const client = source
  .replace('/*@@SETTINGS_ICONS@@*/', () => 'const SettingsIcons = (() => {\n' + icons + '\nreturn { registerSettingsIcon }; })();')
  .replace('/*@@WB_CSS@@*/', () => 'const WB_CSS = ' + JSON.stringify(WB_CSS + WB_TABS_CSS + WB_NOTICE_CSS + WB_SETTINGS_CSS) + ';')
await writeFile(new URL('../client.js', import.meta.url), client)
console.log('built client.js')
