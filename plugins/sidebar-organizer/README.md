# 布局整理器（dsh-sidebar-organizer）

上游 [TLEWA/dsh-sidebar-organizer](https://github.com/TLEWA/dsh-sidebar-organizer) 0.11.2（MIT，许可与署名见 `LICENSE`、`NOTICE.md`），随 Workbench 一并安装；上游完整说明见 `README.upstream.md`。

- `lib/index.js` 与上游一致；`lib/client.js` 基于上游已构建的发行文件（上游源码不在 npm 包内）维护。`collectSidebar` 在 Workbench 侧栏接管时不整理左侧栏，避免两个写入方互相重排。设置页复用 Workbench 控件样式、紧凑分组与固定反馈位置，不显示不可操作的空区域。
- 包名、模块 id、布局存储键与路由保持上游原样，已装上游版本的布局不丢。
- 会话标签只额外接纳带 `data-dsh-ssh-ops-tab="true"` 的 SSH 按钮，且必须位于 `data-conversation-tabs` 内；保持按钮原有动作与 ARIA 语义，以 `host:ssh` 跨语言参与已有布局排序，不强制覆盖用户自定义顺序。唯一旧 `host:ssh-terminal` / `host:ssh-终端` 记录会保留排序与收纳状态迁到 `host:ssh`；存在多个旧记录或新旧并存时不猜测归属。
- 默认布局见 `../workbench/default-layout.json`，由 `bootstrap.mjs` 在宿主还没有布局文件时预置。
- 全局设置与原生组件「配置」共用同一表单；组件键为 `@dsh-local/workbench#sidebar-organizer` 与 `dsh-sidebar-organizer#sidebar-organizer`。仅注册展示入口，不改变启停权限或布局存储。
- `npm run build` 只将现有 `ui-kit` 的控件 CSS 内联到发行文件，不安装依赖或改写上游宿主逻辑。
- 升级上游版本：对照当前本地差异重新应用侧栏守卫、设置入口与呈现改动，更新版本号与 `scripts/check.mjs` 的版本校验，并重新核对默认布局里的条目 id。
