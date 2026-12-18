# Workbench DSH 插件

Workbench 以 DSH（DeepSeek Harness）为基座，功能以 DSH 插件交付。本目录存放自研插件和对第三方插件的本地补丁。

## 插件

| 目录 | 包名 | 用途 |
|---|---|---|
| `workbench/` | `@dsh-local/workbench` | Workbench 原生组合包：一步安装全部组件，在 DSH 插件详情管理；不占左侧栏；提供广告位服务 `workbenchAds.AdSlot`（Carbon 与云服务器返佣推广同框轮播，zone key 与推广链接在 `ads.json`，为空不显示） |
| `architecture-map/` | `@dsh-local/architecture-map` | 架构图：离线扫描工作区项目生成目录树、架构、类图，一键与定时刷新，节点跳源码 |
| `review/` | `@dsh-local/review` | 审核：AI 提交审核单（commit、push、PR 合并、issue/任务标记、对话确认），用户在面板通过或驳回，通过后由 AI 执行并回报；驳回带意见返工后提交新一轮；便宜模型初审只给意见，高风险动作必须用户确认 |
| `image-limits/` | `@dsh-local/image-limits` | 图片尺寸上限：新进入对话的图片（截图、Computer Use、MCP、`read_image`）长边压到 2000 像素以内，旧会话已入库的大图在发请求时也按此缩小，避免多图请求因单边超限返回 400 |
| `prompt-rewrite/` | `@dsh-local/prompt-rewrite` | 提示词改写：发给模型的请求在出站前按规则替换文本，默认把 `DeepSeek Harness`（不分大小写）改为 `DSH`，路径里的保留；规则与生效线路在组件配置里修改，用于提示词含该关键词会被限流（429）的线路 |
| `environment-transfer/` | `@dsh-local/environment-transfer` | 环境迁移：把插件机状态（profile 与本地插件源码）、插件数据、工作区与对话导出为 tar.gz 迁移包，在另一台机器导入；凭据不导出，导入前写回滚包，导入后重启生效（Linear A4A-2226） |
| `account/` | `@dsh-local/account` | AI4A账号：AI4A 账号（Casdoor OIDC）登录并授权 ai2e，侧栏账号菜单显示昵称、邮箱、余额，可一键创建 ai2e API Key 写入模型线路，线路跟随 ai2e 网站上的 Key 同步（Linear A4A-2116）；以插槽优先级替换 DSH 官方账号菜单，停用即恢复；输入框下方显示 AI2E 余额（原 ai2e-balance 组件，已并入）；独立的「AI2E 账户」页含套餐（余额与充值、订阅用量、更多套餐链接）、用量、密钥（创建时选 Agent 协议、预算、删除），账号菜单「API 管理」打开它 |
| `workbench-patches/` | `@dsh-local/workbench-patches` | Workbench补丁：配置页分组管理 `workbench:DSH补丁` 与第三方插件补丁状态，显式脚本维护版本锁定修复；`sidebarPreview` 在 desktop（rc.4）与 web（rc.3）各自版本锁定地启用侧栏适配，web 把「插件」「工具箱」收进账号面板 |
| `linear-agent/` | `@dsh-local/linear-agent` | Linear 委托：委托给应用 dsh 的 issue 按间隔获取，每个 issue 开一个对话处理，并以 dsh 身份写回 |
| `workbench-skills/` | `@dsh-local/workbench-skills` | 注册 Workbench 开发用的 Agent 技能（设计与动效、逆向研究、Figma、Playwright、CI 等） |
| `team-memory/` | `@dsh-local/team-memory` | 记忆：接入自部署的 cognee（cognee-ai4a），用 AI4A 账号访问个人全局、个人项目、项目、团队四种记忆；每轮按会话所在项目（Git 远程）自动召回，AI 工具 `workbench_memory_search`/`_save`/`_forget`（存入项目、团队记忆和删除前请用户确认），仅在「设置 → 记忆」与插件配置页浏览、搜索、编辑记忆，创建团队，按邮箱加入或移除成员（Linear A4A-2320） |

`ui-kit/` 是**构建期库**，不是 DSH 组件：共用的 `wb-` 控件样式与自绘选择菜单 `WbSelect`，各插件的 `build.mjs` 用 `/*@@MODULE ../ui-kit/src/… as 名@@*/` 内联进自己的 `client.js`（无 `dsh` 声明、不在 `workbench/catalog.json`、无依赖），说明见 [ui-kit](ui-kit/README.md)。架构图、部署面板、审核、Linear 委托、工作流、连接器等插件均有消费；修改共享模块后须重建实际引用它的客户端产物。

每个插件是独立的包：组件的 `package.json` 用 `dsh.component.patch` 指向 `cordis.patch.yml`（只有 `workbench/` 声明 `dsh.bundle`；组件若也声明 `dsh.bundle`，DSH 插件页会把它和 Workbench 里的同一组件各列一次），`exports` 暴露 Host 入口（`.`）和客户端入口（`./client`，有界面的插件才有）。`client.js` 是提交在库里的构建产物。

## 加载

DSH profile 通过 `link:` 依赖解析所有组件，仅在 `dsh.profile.bundles` 选择 Workbench 原生组合包：

```bash
node plugins/workbench/bootstrap.mjs --dry-run   # 预览
node plugins/workbench/bootstrap.mjs             # 链接全部组件并迁移为 Workbench 原生组合包
```

组件开关在 DSH「插件 → Workbench → 包含的组件」管理；Workbench 本身无侧栏入口，业务入口保留。新增组件登记 [catalog.json](workbench/catalog.json) 后重新构建聚合 patch。说明见 [Workbench](workbench/README.md) 与 [INSTALL.md](../README.md)。desktop profile 由桌面应用管理，`dsh plugin --profile desktop …` 会被拒绝。

有 HMR 时组合选择变化会重新加载；Host 代码或清单更新后运行 `node plugins/workbench/bootstrap.mjs --reload <插件目录名>` 刷新整体组合，或重启 DSH。该命令保持组件开关，不重新插入独立子包。插件数据保存在 `~/.dsh/` 下，与源码位置无关。

## 检查

```bash
(cd plugins/ui-kit && npm run check && npm test)
(cd plugins/review && npm run check && npm test)
(cd plugins/workbench-skills && npm run check && npm test)
(cd plugins/linear-agent && npm run check && npm test)
(cd plugins/architecture-map && npm run check && npm test)
(cd plugins/image-limits && npm run check && npm test)
(cd plugins/environment-transfer && npm run check && npm test)
(cd plugins/account && npm run check && npm test)
(cd plugins/workbench && npm run check && npm test)
```

## 第三方插件补丁

标签顺序由一张表决定：[`ui-kit/src/tab-order.js`](ui-kit/src/tab-order.js)（会话头部 `conversation`、右侧栏 `sidebarRight`）。自建插件构建时内联它；下面补丁里的 `order` 数字必须与表一致，`workbench-patches` 的 `npm run check` 会对照。新增或调整标签顺序只改这张表；增加新的补丁版本时，在 `workbench-patches/maintenance/tab-order.mjs` 的 `PATCHED_TABS` 里登记它写入顺序的位置。

`workbench-patches/maintenance/` 保存对已安装第三方插件的本地改动；`patches/apply.mjs` 仅作旧路径兼容转发。以与原版的 diff 形式维护；压缩成超长行的文件改用精确替换补丁（`*.replace.json`：目标文件、原版与应用后的 sha256、若干只出现一次的 `{from, to}` 子串）。升级或重装插件后改动会丢失，需重新应用。

| 补丁 | 针对版本 | 内容 |
|---|---|---|
| `dsh-task-board-1.1.5.patch` | `@etony668/dsh-task-board` 1.1.5 | 看板跟随当前会话的工作目录，切换项目只在当前会话内生效；过期请求不再覆盖新状态；只有点中链接本身才跳转到看板；「任务看板」标签 order 20→2 |
| `dsh-context-0.85.1.replace.json` | `dsh-context` 0.85.1 | 「编队」标签 order 30→4，「上下文」标签 order 20→45 |
| `dsh-ide-git-0.27.4.patch` | `dsh-ide-git` 0.27.4 | 「Git」标签 order 30→6；输入栏同步按钮；分支菜单追加远程分支；`gitCommitNavigation` 服务（`open({ commit, search: true })` 时在历史搜索框填入短哈希而不是直接打开该提交，A4A-2272） |
| `dsh-ide-git-0.34.3.patch` | `dsh-ide-git` 0.34.3 | 同上功能，针对 0.34.3 重写（web profile）；输入栏分支菜单对齐 VS Code 的签出选择器（本地/远程/标签分组、领先落后数、新建与分离检出；另补丁宿主 `src/host/read.js` 返回作者与标签指向的提交）；同一包的多个版本各有补丁与 `hashes.json` 中的“包名@版本”条目 |
| `dsh-ssh-ops-0.4.10.patch` | `dsh-ssh-ops` 0.4.10 | 「SSH」按钮不是注册的会话视图，而是插件直接插入标签栏的按钮：改为放在「Reviewer 配置」标签之前（按该标签文字识别，找不到时放最后；dsh-answer-reviewer 已卸载，现在就放最后） |

```bash
node plugins/patches/apply.mjs --check    # 只报告状态，未应用时退出码为 1
node plugins/patches/apply.mjs            # 默认仅应用到 desktop profile
node plugins/patches/apply.mjs --revert   # 还原为原版
node plugins/patches/apply.mjs --profile desktop --dsh-home <目录>   # 只处理指定 profile / DSH 目录
```

只读工具 `workbench_plugins_status` 与 Workbench补丁配置页报告补丁状态；bootstrap、组件启动与重载均不修改第三方文件。需要维护时由用户显式运行上述脚本。补丁写入前核实精确版本及全部目标文件哈希，临时转换、校验、备份；失败尝试恢复并准确报告结果。停用组件不撤销已落盘补丁，恢复使用 `--revert`。

补丁只针对表中的版本；版本不符时脚本不会修改文件。
