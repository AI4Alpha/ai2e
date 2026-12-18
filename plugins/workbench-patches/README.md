# Workbench补丁

DSH 原生「插件 → Workbench → Workbench补丁 → 配置」内分组查看 workbench:DSH补丁（隐藏意见反馈入口）及任务看板、Reviewer、上下文、Git、SSH状态。宿主目前只有 bundle→平面组件行；这里是行配置页的分组，不是递归组件树。新包仅声明 dsh.component，不新增独立bundle或sidebar。

默认保持原隐藏入口组件的可选关闭状态。复用原 rowId @dsh-local/hide-contact-feedback:main；bootstrap将旧独立bundle选择迁移，保留旧包依赖和disabled覆盖，仅已知旧行的moduleName改为新包。旧包 `@dsh-local/hide-contact-feedback` 已删除，profile 里指向它的 `link:` 依赖由 bootstrap 作为「目录已不存在的旧链接」自动移除；反馈observer共享引用计数，最后一个使用者卸载时恢复DOM。

## 桌面侧栏预览

`sidebarPreview` 默认为关闭，不影响原有反馈入口补丁。仅在 desktop 显式启用，且 DSH 0.2.1-rc.4 的侧栏和账号模块已发布的可执行脚本指纹、页面模块修订均相符时，才挂载可撤销的侧栏适配。不替换内置账号组件，也不改写安装包；关闭、卸载或模块同步时恢复宿主界面；若无法确认同步后的版本，刷新页面后才重新校验。工具箱打开服务可用时，底部菜单显示「工具箱」并打开原生浮层；服务缺失时不显示这一项，原有工具箱入口不变。

原装侧栏保留顶部「更多」。客户端只识别与已验证发布指纹完全一致的可选侧栏打开器；在底部「插件」可接管原生动作时，才由侧栏所有者收起原入口。维护目录提供离线生成器：仅从匹配 0.2.1-rc.4 已知哈希的侧栏源码生成打开器，校验产物哈希和语法，不执行或写入输入源码。生成器不负责安装、加载或改写配置，不纳入默认批量维护。关闭预览、卸载或检测到宿主版本变更时回退；关闭版本提醒不会恢复适配，需要刷新页面重新校验。

### 侧栏打开器本地发布源与配置覆盖

`buildSidebarOwnerSource(readMember)` 从本机原版侧栏包的同步读取函数取得文件，逐项校验清单、宿主入口、许可证与 8 份本地化资源。返回供暂存的文件映射，只有客户端脚本经过转换，其余文件保持原版字节；函数不落盘、不安装，也不执行输入源码。

`planSidebarOwnerOverlay({ profile, version, entries })` 接收启用前已合成的配置行，只接受 `desktop`、`0.2.1-rc.4`、未自定义且启用的原版侧栏，以及已启用的 Workbench 补丁兼容行。返回同一覆盖层的 `enable`、`rollback` 两种替代内容，不写配置、不重载。启用覆盖同时选择本地侧栏候选并开启 `sidebarPreview`；候选路径相对于覆盖文件。配置不替换账号模块，也不切换 Workbench 组件。

热撤销时，在同一次配置更新中移除候选行、显式恢复原版 `ui-sidebar` 的 `disabled: false`，并恢复 Workbench 补丁原有配置。仅删除启用覆盖不会重置运行中原版侧栏行的禁用状态。检查宿主重新发布的模块记录，确认原版侧栏已恢复，再移除候选文件。

## 账号菜单的侧栏适配（web rc.3 / rc.5、desktop rc.4）

web 配置同样用 `sidebarPreview: true` 开启（改对应 profile 的 cordis.patch.yml；默认关闭）。账号是 Workbench 组件 `@dsh-local/account`，只按模块 id 识别，不锁字节、不比指纹；它的账号面板结构——标题、原生行、唯一分隔线、最后一行「设置」——由测试守住，模块 id 与 `plugins/account`、Workbench catalog 的一致由 `npm run check` 强制。独立的第三方包 `ai4a-dsh-account` 不再识别。Host 对 profile `web` 与 `desktop` 返回 `runtime.webSidebar`：当前 DSH 版本只能是 0.2.2-rc.5、0.2.2-rc.3 或 0.2.1-rc.4（rc.5 宿主上侧栏仍是 rc.3 的 Workbench 侧栏打开器，只接受它的已发布脚本指纹，原版 rc.5 侧栏未审核、会被拒绝），并带上侧栏已发布脚本的 SHA256 + 页面模块修订。每个版本记一组已审的侧栏指纹（rc.4 同时接受原版侧栏和 Workbench 侧栏打开器两种发布脚本，见上节），客户端再次核对。版本、侧栏指纹、模块缺失、模块修订变化任一不符即不挂载、不读写 DOM，并在页面控制台留一行带原因的警告（`module-missing` / `version` / `fingerprint` / `module-revision`），不再完全静默。

**侧栏指纹只在 release 前锁定。** 受支持版本的 `sidebar` 可以是 `null`：develop 上先支持、暂不锁定（账号仍校验，侧栏脚本不比对）。release 前运行 `npm run check:release`，任一版本仍是 `null` 就失败；锁定即审核——在真实宿主上读 `/api/workbench-patches` 的 `runtime.webSidebar.sourceHashes.sidebar`，实机验证适配后，把它写进 `src/web-sidebar-dom.js` 的 `WEB_SOURCE_PROFILES`。

desktop 只在官方账号模块已不存在（即 Workbench 账号组件把它停用）、上节的官方账号适配读不到来源时才使用这一套；官方账号模块在时仍走上节的适配，二者不会同时挂载。rc.3 的侧栏行外面包着一层条目元素，rc.4 的行按钮直接在导航里，适配器两种都识别，隐藏的始终是同一个被核对过的节点。

保持原生 rc.3 侧栏与 Workbench 账号组件，只把「插件」「工具箱」两项收进账号面板（插入在「设置」之前）。公开插槽没有让第三方账号面板增加条目、也不能隐藏固定的「插件」行或工具箱侧栏按钮的入口，所以用可撤销的 DOM 适配：隐藏原行/原按钮（不重挂载、不改 React 节点），面板打开且结构为已审形态时才插入条目；结构不符则还原侧栏条目。「插件」经 `pluginNavigation.openList`，「工具箱」经下文补丁提供的 `toolboxNavigation.open`；服务缺失时该项既不收起也不出现。「收藏」不在 web 适配范围（web 未安装 dsh-bookmarks）。右下角工具箱悬浮按钮不属于侧栏，不变。维护代价：DSH 升级到新版本后，在 `WEB_SOURCE_PROFILES` 增加该版本（develop 上可先 `sidebar: null`），release 前锁定；账号组件自身的改动不需要重测指纹。

## 「面板」分组的提示点

侧栏收起的「面板」分组按钮只在展开菜单后才渲染各面板的图标，所以分组行本身看不到面板的提示点。本组件提供进程内服务 `workbenchPanelDots`（`set(panelId, tone | null)`，色调为 `red`、`yellow`、`blue`、`green`，其它值按没有处理）；面板在自己的提示点变化时发布，适配器在「面板」按钮的图标角上显示分组成员（实验面板、部署面板、监控面板）里最高的一个色调（红 > 黄 > 蓝 > 绿），都没有就不显示。适配器只给自己创建的一个节点，不读面板的 DOM，卸载时移除；找不到唯一的「面板」按钮时什么也不做。

## Worktree 英文命名

Workbench 补丁启用时，在已核实的 DSH 0.2.2-rc.3 / 0.2.1-rc.4 中为原生 Forge 的工作树创建补充英文命名，不替换 Forge 或修改安装包。根据首条用户文本，通过配置的 provider / model / level 生成英文短名，并加 6 位随机后缀；目录和分支使用同一名称，总长不超过 20 字符。未配置时使用当前对话模型与最低可用推理强度。4.5 秒超时、路由失效或输出不合法时保留原生命名，不重试原生创建。

模型选择在本组件配置页的「Worktree 命名模型」中设置，可勾选「跟随全局默认模型」（每次命名时读取 Workbench 当前全局默认；未设置全局默认时不替换，使用原生名称），也可单独选择提供方/模型/强度，默认仍跟随当前对话，通过 Host owner-only 精确 Fetch 接口保存非秘密模型 ID；不保存凭据，不修改全局模型。停用组件或显式设置 `worktreeNaming: false` 撤销接入。Forge 创建过程中的临时名称可能仍为原生随机名，完成记录和实际目录/分支以创建返回值为准。已有工作树不会改名。

## 用户显式维护

在仓库根目录运行（Host导入、启动、重载均不写第三方文件；无AI写工具或Remote写入口）：

~~~bash
node plugins/patches/apply.mjs --check
node plugins/patches/apply.mjs
node plugins/patches/apply.mjs --revert
~~~

旧路径仅转发到本包 maintenance/apply.mjs（processPatches原API保留）。默认仅desktop；--profile、--root、--dsh-home仍接受显式目标。停用Workbench补丁只停止运行时适配，不自动撤销任何已落盘修复；即使组件关闭，Workbench只读status仍识别历史补丁。

同一个包可登记多个版本：PATCHES每项是 pkg+version+file，hashes.json 以“包名@版本”为键（如 `dsh-ide-git@0.27.4`、`dsh-ide-git@0.34.3`），每个版本有自己的补丁文件与原始/打补丁后 SHA256，互不共用。处理时按 profile 里已装版本选择对应条目，每个包每个目标只输出一行；没有对应条目的版本报告version-mismatch（version列出已登记版本）且不写。备份、还原、--check都按所选条目进行。新增版本需重新对该版本的原始文件生成补丁并登记哈希，不在未登记版本上套用。当前 `dsh-ide-git` 登记 0.27.4（desktop）与 0.34.3（web）。

同版本的来源变体嵌在同一个 PATCHES 条目的 `variants` 内，哈希独立使用“包名@版本#变体”键，按全部文件的完整哈希组合唯一选择，每包仍只返回一行。任务看板 1.1.5 保留历史本地基线（`65f776…` → `27b2e3…`），另支持固定提交 `a4fb549560b619b8881512c8cc52d8843bb20a21` 的 `fixed-upstream`（`2b01e8…` → `9bc987…`）；新定义包含全部原维护改动及监听、样式的 effect 返回清理修复。两种输出独立，反向各自恢复精确输入，不把旧基线伪称为公开提交原版。未知、歧义或跨来源混合组合拒绝写入。

维护脚本对每个包先核实精确版本、全部目标文件pre/post SHA256；混合前后状态报告partial，未知hash报告conflict且不写。先在临时目录转换、检查全部输出hash和语法，再备份所有目标文件、写入并二次校验；运行中失败恢复本次所有文件并报告rolled-back或rollback-failed。每次操作的备份在目标包.workbench-patches-backups下，结果返回backup路径。每包使用独占锁防并发写；崩溃遗留.workbench-patches-lock时拒绝写入，由用户确认无维护进程后移除该锁目录。每包独立事务，不承诺跨包或进程崩溃后的自动原子恢复；partial时用户须先根据备份清单还原同一包全部文件再check，不盲目重放。所有子进程参数数组、30秒超时、1MiB输出上限。不运行上游代码、不读取凭据。

已登记 `previousPatchedSha256` 的旧修订仅在全部文件恰为上一版或本版补丁、且既有备份包含全部精确原版文件时才允许升级。升级先从已核对备份暂存原版，应用新版并校验，再备份当前安装修订和写入；缺备份或未知字节仍拒绝。`--revert` 同样恢复到精确原版。权限错误报告 `permission`，不误报旧锁。

Git 输入栏的关联工作树按目录名展示；会话开始后关闭仓库选择，未开始会话保留选择。侧栏按会话实际 cwd 查询 Git 返回的 checkout/primaryPath，生成项目 → 工作树 → 对话展示行，不修改工作区归属；无可核实关系时保留原分组。

### 可选：工具箱打开服务（desktop 1.9.0 / web 1.12.0）

按 profile 分别登记：desktop 只接受与发布版完全相同的 `dsh-toolbox-ui@1.9.0`，web 只接受 `dsh-toolbox-ui@1.12.0`（`dsh-toolbox-ui-1.12.0.replace.json`，替换内容与 1.9.0 相同，七处锚点已核对各出现一次，hashes 键为 `dsh-toolbox-ui@1.12.0`）；其他 profile 与版本一律不写。它在原生工具箱 overlay 挂载后发布可选的 Cordis 客户端服务 `toolboxNavigation.open(): boolean`；复用原生打开动作，保留原有悬浮按钮和侧栏入口，不更改 Host 或 DSH 安装包。

~~~bash
node plugins/patches/apply.mjs --patch dsh-toolbox-ui --profile desktop --check
node plugins/patches/apply.mjs --patch dsh-toolbox-ui --profile desktop
node plugins/patches/apply.mjs --patch dsh-toolbox-ui --profile desktop --revert
~~~

三种操作都要求显式选择补丁和 `desktop` 或 `web`（web 用 `--profile web`）；不接受 `--root`、其他 profile 或共享链接目标。不加入默认批量维护或 Host 状态扫描；停用 Workbench 补丁不会回滚此文件。安装包版本或原始/补丁后哈希不符时拒绝写入；升级后先重新复核，不能强制套用本补丁。落盘检查不代表运行中的桌面已加载新客户端。

## 离线宿主来源暂存

`maintenance/isolated-host.mjs` 的 `stageIsolatedHost(bytes)` 仅接受固定 npm 发布的 `@deepseek-ai/dsh-user-approval@0.2.2-rc.3` 压缩包，同时校验 SHA512 integrity、SHA256 和全部成员哈希；来源见 `maintenance/dsh-user-approval-source.json`。它只创建系统临时目录下的新隔离根，不发现、不执行、不安装当前 ASAR 或全局 CLI。归档中的绝对路径、父目录跳转、链接和未知成员拒绝。

普通 `processPatches` 拒绝直接处理 user-approval、api-remotes 和 api-gateway，单包暂存不能作为三包集合的维护目标。`maintenance/host-collection.mjs` 提供独立的 `stageHostCollection(archives)` 与测试用 `processHostCollection({root,mode})`：固定三份 SHA512/SHA256、全部成员、补丁定义与 pre/post 指纹，整组只接受全原版或全补丁状态；全预检和全备份后才写，任一包失败恢复整组，包括恢复或删除原本不存在的 helper。备份保留每个目标的原字节或 absent 清单。回滚后逐文件重新校验 hash/absent 以及整组原状态；不一致报告 `rollback-failed`，不将无异常写入等同于恢复成功。

运行 `node plugins/workbench-patches/maintenance/host-collection-verify.mjs` 可从登记的固定公开 URL 有界下载三份归档，验证完整性后执行三包事务与故障测试，不依赖 ignored 副本；下载文件和测试根在结束时清理。

`host-collection-source.json` 当前是机制测试候选锁，尚未 finalize，不是安装许可。CLI 宿主选择仍明确拒绝，且禁止混用 `--root`、`--profile` 和 `--dsh-home`；默认批量、bootstrap 与 Host 状态不包含宿主集合。清单提供来源完整性与版本绑定，不是抵御恶意同进程的授权令牌。

## 固定实际宿主目标计划

`node plugins/workbench-patches/maintenance/apply.mjs --host-target cli-web --plan` 只读核实固定全局 CLI 入口 realpath、rc.3 包身份、入口指纹与三包全部发布成员的 pre/post 状态。已安装包内独立 `node_modules` 依赖树不属于发布 tarball 成员，不参与补丁且不写入；未知发布成员仍拒绝。当前 CLI 不提供安装写分支。底层事务仅接受 resolver 产生的同进程固定目标 capability，不能传入任意 root 或伪造 JSON grant；备份、锁、写前复核和回滚读回沿用三包事务。

`--host-target desktop-asar --plan` 仅返回签名后果与先决条件，不写 archive。当前 App 有 Developer ID 签名与 sealed resources；替换 ASAR 将破坏资源签名，必须先备份整 archive、独立适配 rc.4、确认重包工具和签名处理，不能静默改包。

## 维护边界

仅包含非自研DSH/第三方适配；自研业务组件与image-limits不归入这里。五个常规补丁和可选工具箱补丁的目标版本、维护定义和hash均在maintenance；升级后不沿用旧版本守卫。修改后运行本包check/test及Workbench check/test，客户端源与生成文件一并提交。许可和归属见NOTICE。
