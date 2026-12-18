# @dsh-local/ui-kit

Workbench 插件共用的控件样式与菜单，**构建期库**：只被各插件的 `build.mjs` 内联进自己的 `client.js`，不是 DSH 组件（`package.json` 无 `dsh` 声明，不在 `plugins/workbench/catalog.json`），没有依赖，不用外链。

| 文件 | 内容 |
|---|---|
| `src/wb-css.js` | `WB_CSS`：`wb-` 前缀的控件样式（按钮 `wb-btn`/`-primary`/`-ghost`/`-danger`、图标按钮 `wb-icon-btn`、输入框 `wb-input`、下拉触发器与菜单、标签 `wb-tag` 及语义色变体、开关 `wb-switch`：`<button type="button" role="switch" aria-checked class="wb-switch">`，36×20，配合 `wb-switch-row` 排成「文字 + 开关」一行）。只用 `--dsw-alias-*` 令牌，明暗主题随宿主 |
| `src/settings-icon.js` | `registerSettingsIcon(ctx, id, Icon)`：新宿主用公开 `settings.section.icon`；仅 0.2.1-rc.4 对已核实的设置弹窗导航做 SVG 兼容投影。复用业务纯 SVG 图标，16px / currentColor，不改变导航回调。完整公开 section ledger 的本地化标题必须唯一且 DOM 结构匹配，否则保留原生齿轮；语言/注册变化重新映射，卸载按属性恢复自己仍持有的样式。不支持事件、URL、HTML 或有状态图标，渲染失败保留原样。 |
| `src/wb-action-menu.js` | `createWbActionMenu(React)`：操作菜单；`label`、`items [{key,label,onSelect,disabled?,danger?}]`、`disabled`、`renderTrigger(buttonProps)`。触发器必须透传buttonProps；方向键/Home/End跳过禁用项，Esc关闭归还焦点，选择先归还再执行业务回调，Tab和外部点击退出；视口边缘翻转/限高，复用WB_DROP_CSS。只含动作，不承担业务授权。 |
| `src/wb-select.js` | `createWbSelect(React)` 返回自绘选择菜单 `WbSelect`：触发器 `role=combobox`，浮层 `role=listbox`，选项 `role=option`；键盘上下/Home/End/Enter/Esc；点击外部、滚动、缩放关闭；浮层 `position:fixed` 贴触发器定位，空间不足向上翻 |

| `src/wb-drawer.js` | `WB_DRAWER_CSS` 与 `createWbDrawer(React, Dialog)`：侧边抽屉（标题栏、滚动内容、固定页脚、可选底部提示条；`size` 为 `md` 560px 或 `lg` 880px）。焦点圈定、Esc、点遮罩关闭和无障碍属性由 Base UI 的 Dialog 提供 |
| `src/wb-table.js` | `WB_TABLE_CSS`：数据表格样式（`wb-table-wrap` 外框、`wb-table`；可点击行 `data-clickable`，选中行 `aria-selected`），结构用原生 table |
| `src/wb-tabs.js` | `WB_TABS_CSS` 与 `createWbTabs(React)`：下划线页签，方向键 / Home / End 切换；属性 `items [{ id, label, badge? }]`、`value`、`onChange`、`label`、`idPrefix` |
| `src/wb-form.js` | `WB_FORM_CSS`：表单字段（`wb-field` / `wb-field-label` / `wb-field-help` / `wb-field-req`，标签在上）、分区卡片（`wb-card` / `wb-card-title` / `wb-card-head`）、状态点（`wb-state`，`data-tone` 为 `ok` / `warn` / `error`） |
| `src/wb-notice.js` | `WB_NOTICE_CSS`：提示条（`wb-notice`，`data-tone` 为 `info` / `warn` / `error`；`wb-notice-body`、`wb-notice-actions`） |
| `src/wb-page.js` | `WB_PAGE_CSS`：页头（`wb-page-head` 内一个 `h1` 和 `wb-page-actions`；`wb-page-title` 超长省略，`wb-page-sep` 竖线） |
| `src/wb-popover.js` | `WB_POPOVER_CSS` 与 `createWbPopover(React, Popover)`：点按钮弹出的面板（提示清单、小表单）；定位、点外部 / Esc 关闭、焦点归还由 Base UI 的 Popover 提供 |
| `src/wb-settings.js` | `WB_SETTINGS_CSS`：设置页骨架（`wb-settings` 内 `-head` 固定、`-body` 唯一滚动区、`-foot` 保存条高度不变）、分组与字段行（`wb-setting-group` / `-title` / `-row` / `-label` / `-control` / `-side`，`wb-setting-err` 预留行高，行上 `data-invalid`）、悬停提示 `wb-tip`（`data-tip` 文本，`data-tone` 为 `warn` / `error` 着色）、复选与单选 `wb-check`、折叠块 `wb-disclosure` |
| `src/wb-validate.js` | `validateField(value, rule)`、`validateAll(values, rules)`、`validateMessage(error, lang)`：字段格式检查（整数、数字、枚举、时间戳、网址、长度、正则 `pattern`、必填），纯函数，中英提示 |
| `vendor/base-ui.cjs` | `@base-ui/react` 1.9.0（MIT）中实际用到的组件（Dialog、Popover），预打包为一个文件，`react` / `react-dom` / `react/jsx-runtime` 由宿主提供；许可证在 `third_party/`。用 `node scripts/vendor-base-ui.mjs` 重新生成，新增组件前先确认有插件需要 |

**尺寸只有三档**，所有插件统一使用，不再各自定义：

| 档位 | 类名 | 高度 | 用在哪里 |
|---|---|---|---|
| 标准 | `wb-btn`、`wb-icon-btn`、`wb-input`、`wb-select` | 28px（图标按钮 28×28） | 页面工具栏、表单、对话框 |
| 页头 | 在标准类上加 `wb-btn-lg`、`wb-input-lg`；`WbSelect` 的 `className` 加 `wb-select-lg` | 32px（图标按钮 32×32） | 页面顶栏的设置、刷新、筛选与搜索，与表头 32 对齐 |
| 紧凑 | 在标准类上加 `wb-btn-sm`；`WbSelect` 的 `className` 加 `wb-select-sm` | 22px（图标按钮 22×22），字号 12px | 卡片内、文字行内、列表行内，放不下标准档的位置 |

标签 `wb-tag` 固定 20px。新控件先选档位，不在插件里另写高度。

接入（插件 `src/client.src.js`，构建器是 `/*@@MODULE <文件> as <名>@@*/` 内联）：

```js
/*@@MODULE ../ui-kit/src/wb-css.js as WbCss@@*/
/*@@MODULE ../ui-kit/src/wb-select.js as WbSelectKit@@*/
const WbSelect = WbSelectKit.createWbSelect(React);
// 在插件 <style> 里放入 WbCss.WB_CSS
```

`WbSelect` 属性：`options [{ value, label, description?, disabled? }]`、`value`、`onChange(value)`、`disabled`、`placeholder`、`id`、`aria-label` / `aria-labelledby`、`aria-describedby`、`aria-invalid`、`aria-required`、`className`（加在外层）、`onFocus`、`onOpenChange`。字段标签和说明 ID 由调用方提供并指向实际节点；验证属性传递给 combobox 触发器，列表沿用同一命名。ARIA 必填不等于原生表单约束或提交字段，不会自动生成隐藏输入。

```bash
npm run check && npm test
```

## 组件与接入

每个模块是不带 import 的 ES 模块，由插件自己的构建脚本内联进 `client.js`。结构写法见各文件开头的注释。

| 模块 | 提供 | 类名 |
| --- | --- | --- |
| `wb-css.js` | 按钮、图标按钮、输入框、下拉外观、开关、标签 | `wb-btn` `wb-icon-btn` `wb-input` `wb-switch` `wb-tag` |
| `wb-select.js` | 下拉选择（`createWbSelect`） | `wb-select` |
| `wb-page.js` | 页头：标题 + 右侧操作 | `wb-page-head` `wb-page-title` `wb-page-actions` |
| `wb-tabs.js` | 下划线页签（`createWbTabs`，带键盘切换） | `wb-tabs` `wb-tab` |
| `wb-notice.js` | 提示条：说明、警告、错误 | `wb-notice` |
| `wb-table.js` | 数据表格 | `wb-table-wrap` `wb-table` |
| `wb-form.js` | 表单字段、分区卡片 | `wb-field` `wb-card` |
| `wb-drawer.js` | 侧边抽屉（行为用 Base UI Dialog） | `wb-drawer` |
| `wb-popover.js` | 弹出面板（行为用 Base UI Popover） | `wb-popover` |
| `wb-settings.js` | 设置页骨架、字段行、悬停提示、复选框、折叠块 | `wb-settings` `wb-setting-row` `wb-tip` `wb-check` `wb-disclosure` |
| `wb-validate.js` | 字段格式检查（纯函数） | — |
| `wb-load.js` | `createWbLoad(React, { cache, signature?, timeoutMs? })`：只读请求；输出 `status/value/error/reload` 和 `refreshing/stale/updatedAt`。同一缓存对象与键仅允许最新发起且仍有效的请求提交；后台失败保留快照并暴露错误，成功清错并更新快照时间 | — |

接入两种写法，取决于插件的构建脚本：

- 源码里写占位：`/*@@MODULE ../ui-kit/src/wb-page.js as WbPage@@*/`，然后把 `WbPage.WB_PAGE_CSS` 拼进插件样式。
- CommonJS 源码：`const { WB_PAGE_CSS } = require('../../../ui-kit/src/wb-page.js')`。

规则：

- 引用了某个模块，就不要在插件里再定义同名部件的样式；`npm run check` 会拒绝。需要微调时，在插件自己的类名下覆盖。
- 抽屉和弹出面板依赖 `vendor/base-ui.cjs`，只有用到这两个组件的插件才需要打包它。
- 新组件只在有插件真实需要时添加。

## 预览页

`node scripts/preview.mjs` 生成 `dist/preview.html`（不提交），用模拟数据渲染上面每个组件，可切浅色 / 深色和 860 / 660 / 420 容器宽度。主题变量在生成时从本机安装的 DSH 读取。新增组件时在 `scripts/preview-app.js` 加一节。
