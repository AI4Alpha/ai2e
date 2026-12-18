# @dsh-local/architecture-map

架构图：在会话视图「架构图」中浏览当前工作区项目的目录树、架构（模块依赖）和类图。图由插件在本机离线扫描源码生成，由随插件打包的 Archify 渲染器绘制，不向外部发送源码。用户要求时，AI 还可以为项目画其他类型的图（ERD、数据流、时序等），放在同一视图的「AI 生成」组。

## 用法

- 打开会话头部的「架构图」视图。项目下拉框列出当前会话的工作区目录（标「当前工作区」）、DSH 左栏的工作区和已开启定时的项目；首次打开某项目且没有图时自动生成一次。
- 同一视图也能在 DSH 右侧栏打开：右侧栏「开始」页的「架构图」卡片（排序 32，类型 `workbench-architecture-map`，面板 id `@dsh-local/architecture-map/right`，保持挂载）。内容与头部视图相同，按右侧栏所属会话的 id 取项目与数据；宿主没有右侧栏服务时不注册，头部视图不受影响。右侧栏标签不在前台（或右侧栏收起、会话在后台）时不轮询状态，回到前台后恢复；窄栏（约 320–480px）里详情改为覆盖在画布上，生成/定时/搜索下拉面板按栏宽收缩。
- 刷新图标立即生成；生成中禁用，状态区显示「生成中…」，再次触发会被跳过（不排队）。
- 展开「定时」后勾选并选择间隔（15 分钟～1 天）：插件在 DSH 运行期间按间隔重新生成；DSH 关闭时不运行，重新打开约 8 秒后对已过期的项目补生成一次（错过多个间隔也只补一次）。插件卸载或 DSH 退出时清除定时器并中止进行中的生成，被中止的那次不算一次尝试。
- 三张自动图以紧凑标签切换，数量是整张图的总量，不是当前页数量；生成时间与状态只在工具栏显示一份。图在沙箱框架中由 Archify 绘制，保留缩放、拖动、关系透镜、路径与节点查找；搜索结果可直接点击，跨分页聚焦并打开详情，回车/Shift+回车切换结果。右侧全屏包含搜索、页导航、图例和详情。
- 图较大时分页：目录树把放不下的子目录拆成子页（节点标「展开分页」，点击进入，子页根节点「返回上级」）；架构超过 36 个模块时先显示按目录汇总的总览，点汇总节点进入；类图每页最多 48 个类型，继承相连的类型放在同一页。分页下拉可直接切换，切回时恢复该页的缩放与位置。
- 单击节点在右侧看详情（模块含依赖/被依赖、每条依赖的 `文件:行`，类含成员与行号）；关系初始显示 24 条、引用初始显示 4 条，通过「更多关系」「更多依据」访问全部已扫描条目，不扩大或掩盖扫描上限。宽度不超过 720px 时详情替换画布，返回按钮恢复原画布及镜头，隐藏画布不可获得键盘焦点。双击节点或点 `文件:行` 在 DSH 右侧栏定位。
- 首次打开图页按实际渲染节点/连线边界保守适配（32px 留白、缩放不超过 100%，受 Archify 25% 最小缩放及平移约束影响）；不更改图数据或另建镜头引擎。手动镜头按项目/图页缓存；主题、详情开合及状态轮询不重建 iframe。
- 生成失败时保留上一张图，并在工具栏下方显示失败时间和原因。
- **广告位**：视图是全高画布，Workbench 广告位（`workbenchAds.AdSlot`，Linear FDE-8）放在画布下方的固定区域（视图最末，不覆盖画布，画布高度相应减少）；会话头部视图用 placement `architecture-map`，右侧栏用 `architecture-map-side`。设置页（DSH 设置、Workbench 组件设置、插件详情配置）不放。Workbench 没有提供服务或没有可显示的内容时不占位。

## AI 生成的图

自动扫描只出目录树、架构和类图。其余需要理解代码或业务的图只在用户要求时由 AI 生成，定时与刷新都不会生成或更新它们。

- 类型：`erd`（实体关系）、`dataflow`（数据流）、`sequence`（时序）、`lifecycle`（生命周期）、`workflow`（工作流）、`timeline`（时间线）、`waterfall`（瀑布图），以及 AI 版的 `architecture`、`class`（与扫描生成的图分开存放）。打包的运行时不含 `explainer` 渲染所需的模块，解释图不可用。
- 在对话里让 AI 画图，或在视图顶部点「让 AI 生成…」：选类型、可填一句说明，插件在该项目的工作区开一个新对话并发送生成请求（DSH 切到这个对话）。这个新对话用插件配置里选定的模型（见「模型」）；没有选定时面板写明缺什么并给出「打开设置」，不能提交，卡片上的「重新生成」同样被拦下并提示，不会退回宿主的默认模型。AI 保存后图出现在「AI 生成」组，开着的视图会自动选中它。
- 卡片显示标题、类型、生成时间和当时的提交（`*` 表示当时有未提交改动）；项目之后有新提交时标「可能过时」。卡片上可「重新生成」（开一个新对话，带上原标题、类型与原始请求，新图保存后替换旧图）和删除（点两次确认）。超过 8 张时分页。
- 跳源码、搜索、全屏、暗色与自动图相同：AI 给节点附了源码引用时，单击看详情、双击或点详情里的 `文件:行` 在右侧栏打开。

AI 使用三个工具（技能 `architecture-map` 写明用法）：

| 工具 | 作用 |
|---|---|
| `architecture_diagram_types` | 列出可生成的类型、一句话用途和 schema 要点；给定类型时附该渲染器 README 与示例。全部读自打包运行时的 `archify/schemas/*.schema.json`、`renderers/*/README.md`、`examples/`。同时列出项目已有的 AI 图 |
| `architecture_diagram_save` | 参数：`project`（插件已知的工作区项目，默认当前对话的工作目录）、`diagram_type`、`title`、`diagram`（Archify JSON）、`sources`（节点 id → `相对路径:行`）、`request`、`replaces` |
| `architecture_diagram_delete` | 删除一张 AI 图；自动生成的图不能删除 |

保存时 Host 依次：检查类型白名单、标题与大小（JSON 256 KiB、源码引用 400 条、每项目 40 张）；补 `meta.output`（固定，忽略 AI 给的路径）、`meta.locale`（zh-CN）、缺省的 `meta.title`；用运行时自带的 `archify validate <类型> --json` 校验 schema 与布局约束（与渲染相同的受限子进程），失败时逐条返回路径、原因与修正建议；用同一受限渲染器出图并校验查看器脚本摘要；检查源码引用（节点必须画在图里、路径只能是项目内相对路径、解析符号链接后仍在项目内、文件存在且不是 `.git` 或密钥文件、行号不超过文件行数）；记录 git HEAD 与是否有未提交改动（只读 git、参数数组、超时）、来源会话 id，再原子写入。

## 图的内容

| 图 | 节点 | 边 |
|---|---|---|
| 目录树 | 目录与文件（超过上限的文件折叠为 `+N`） | 包含关系（文件系统事实） |
| 架构 | 含源码的目录为模块，按最近的 `package.json`/`pyproject.toml` 等清单分组 | 模块间 import 汇总，边上数字为语句数，详情列出每条语句的文件与行 |
| 类 | JS/TS 的 class、interface、enum，Python 的 class，含成员与行号 | extends / implements |

边的依据分两类：**代码事实**（相对路径 import、同文件或经 import 绑定的父类型）与**推断**（Python 绝对模块名按项目路径匹配、父类型按唯一同名声明匹配）。架构图中推断的依赖画虚线并标「推断」；类图沿用 UML 记号（继承实线空心三角、实现虚线空心三角），推断的关系标「推断」。绑定到参数或变量的父类型不做推断，在详情中列为「未解析的父类型」。

Archify 对布局有严格检查（连线穿过节点、标签重叠等会拒绝出图）。某页被拒时依次尝试：换按依赖分层的摆放、去掉连线标签、只画最重的 24 条或 10 条关系、只画节点；省略了关系时页面上方注明数量，选中节点可在详情中看到全部依赖。

## 扫描边界

- 不跟随符号链接；不进入 `.git`、`node_modules`、缓存、虚拟环境、构建输出等目录；不列出也不读取 `.env*`、私钥证书、`credentials*`、`secrets*`、`.npmrc` 等文件；遵守各级 `.gitignore`（不支持 `!` 取反，只会多排除）。
- 只解析 `.js/.mjs/.cjs/.jsx/.ts/.tsx/.mts/.cts` 和 `.py/.pyi`；`vendor/`、`third_party/` 下的代码、压缩文件和 `.d.ts` 只出现在目录树。
- 上限：5 万个目录项、4000 个源码文件、单文件 512 KiB、总计 24 MiB；目录树 1500 个节点、架构 300 个模块、类图 400 个类型。超出部分不画并提示「已截断」。
- 扫描在 worker 线程中运行（3 分钟超时、1 GiB 堆上限）。每页图由 Host 自身的可执行文件（DSH 中为 Electron，以 `ELECTRON_RUN_AS_NODE=1` 按 Node 运行）在子进程中执行 `archify/renderers/<类型>/render-<类型>.mjs`：参数数组、无 shell、独立进程组、仅含 PATH/LANG 等几项的环境变量、私有临时目录、60 秒超时（先 SIGTERM 再 SIGKILL）、诊断输出 256 KiB、结果 12 MiB 上限；结果里的可执行脚本必须与 `runtime/pin.cjs` 登记的两个查看器脚本摘要完全一致。Python 用 DSH 自带的 Python（或配置 `python` 指定的解释器）以 `ast` 解析，参数数组调用、无 shell，不导入也不执行项目代码；找不到解释器时 Python 文件只列入目录树。

## 安装设置（DSH 插件详情）

- DSH 全局设置中的「架构图」（英文「Architecture map」，`settings.section` id `@dsh-local/architecture-map`，排序 140）复用下述配置页的同一组件和注入；API、权限与存储保持一致。通过可选 slot 注册，旧宿主缺少该扩展点时不影响插件详情配置；插件卸载时撤销入口。
- DSH「插件 → Workbench → 架构图 → 配置」提供安装设置；独立 bundle 同样提供原生行配置。宿主绘制标题，功能页齿轮通过可选 `workbenchSettingsNavigation.openComponent` 精确打开架构图配置；服务不可用或组件禁用时提示启用/重新加载，不回退到泛 Workbench 详情，也不静默启用组件。
- `python`：现有可执行解释器；留空自动检测。`root`：当前数据根，只读。
- 路径保存为可随设置同步的形式：主目录内写 `~/.venv/bin/python`，各台机器按自己的主目录展开；可填 `~/…`、相对主目录的 `x/y` 或绝对路径，主目录内的绝对路径保存时换成 `~/…`，主目录外的保持绝对，不含 `..`。存在性、类型与可执行检查对展开后的本机路径进行。旧文件里主目录内的绝对路径照常读取，页面显示 `~/…`，下次保存改写为该形式；旧路径已失效时仍可启动，页面可修复。设置文件和接口响应不含绝对主目录路径。
- 数据根不在表单里切换，避免保存后静默进入空目录。确需变更仍通过 Cordis Config 修改并重新加载组件；不自动迁移或删除数据。项目定时、图生成、搜索筛选与视图选择仍是日常功能。
- 保存只写 `$DSH_HOME/architecture-map/installation-settings.json`（DSH_HOME 缺省 `~/.dsh`），位置与可修改的数据根无关。仅接受上述可编辑非秘密白名单字段；私有目录 0700、文件 0600、临时文件原子替换。首次兼容既有 Cordis Config；文件中明确保存的字段覆盖 Config，其余仍用 Config，不存凭据。
- 保存区分 `current` 与 `saved`，返回 `applied: false` / `reloadRequired: true`。请重新加载 Host 组件（关闭再开启组件，或重启 DSH）；刷新业务页不应用。旧调度卸载时停止定时器并等待中止 worker，下一次激活使用新 Python；已保存图与定时留在原数据根。
- `POST /api/architecture-map/settings` 接受 `{op:"read"}` / `{op:"save",values:{...}}`，经 Connection exact route 继承 Host/Origin、浏览器认证和 non-owner Peer 403 边界，无 AI 设置写工具。summary 仅「数据源已配置」，不读取路径。业务首屏不展示安装路径；缺数据源/解释器时引导设置。
- 当前 DSH settings README:33/47 只投影 volatile 字段，本插件手写 Standard Config 没有 volatile，因此不使用 `form.state/mutate`。公开 `plugins.row.config` slot key 为 `@dsh-local/workbench#@dsh-local/architecture-map:main`，兼容 `@dsh-local/architecture-map#@dsh-local/architecture-map:main`；同一配置 UI 同时注册 root keyed `workbench.component.settings`，key 为 `@dsh-local/architecture-map:main`，不复制表单或设置 API。

## 模型（DSH 插件详情 → 架构图 → 配置）

插件自己开的对话只有一个：「生成架构图的对话」（「让 AI 生成…」与「重新生成」）。可在配置页单独选择模型，或显式开启「跟随全局默认模型」。旧设置与未配置位置不会自动跟随。没有可用模型时，该功能不可用。`architecture_diagram_*` 工具在用户自己的对话里运行，用那个对话的模型，没有设置。

- 配置页的「生成架构图的对话」支持跟随 Workbench 全局默认模型，或单独选择提供商、模型和思考等级。跟随时显示当前全局选择，关闭跟随后需重新选模型。单独选择时预选该模型自己的默认等级并立即保存；等级下拉只列该模型提供的等级，没有等级的模型显示为禁用。没有等级的旧设置仍有效，表示该模型默认。已选的模型不再出现在宿主目录里时仍显示并标「已不可用」。保存即生效，不需要重新加载组件。
- 选项来自宿主 llm 服务（提供商 → 模型 → 推理等级）。保存单独选择的模型前按目录核对：模型不存在、等级该模型不提供、宿主没有目录都会被拒绝并给出原因，不保存。
- 开对话前读取当前选择；开启跟随时读取 Workbench 全局默认模型，再按当前目录核对（模型被移除、等级不再提供、没有目录都算不可用）：不可用时返回 409（`model/no-route`、`model/model-unavailable`、`model/effort-unsupported`、`model/no-catalog`），不创建对话、不记录请求、不发消息，提示修复 Workbench 默认模型或在架构图配置中单独选择，不会自动换别的模型。可用时创建对话，取其 agent，只对这个对话 `agent.model.select({ provider, model, reasoningEffort })`；不调用 `sessionController.selectModel`（它会改全局默认模型）。选不上时不发送生成请求。
- 存储：`$DSH_HOME/architecture-map/model-settings.json`（`DSH_HOME` 缺省 `~/.dsh`），与 `installation-settings.json` 同目录，只存提供商、模型、等级或跟随标记（格式 `architecture-map-models@1`），目录 0700、文件 0600、临时文件原子替换，不在 Git 内；每次读取都读文件。浏览器拿不到任何凭据。
- 写入走与安装设置同一条 owner 鉴权路由 `POST /api/architecture-map/settings`，新增 `{op:"model-read"}`（返回已存选择、未设置的位置、宿主模型目录、全局路由 `globalRoute` 及其可用状态）和 `{op:"model-save",slots:{diagram:{provider,model,reasoningEffort?}|{followGlobal:true}|null}}`。视图用 `{op:"ai-model"}`（`POST /api/architecture-map`）读取当前是否可用，打开面板时刷新。
- 共用代码：`lib/model-route.js` 是 `plugins/ui-kit/src/model-route.js` 的逐字节副本（不要单独修改），模型选择控件来自 `ui-kit/src/model-picker.js`，构建时内联。

## 数据

保存在 `~/.dsh/architecture-map/`（配置 `root` 可改）：`projects/<key>/ai/<id>/`（AI 图：`meta.json` 含类型、标题、原始请求、生成时间、git HEAD 与是否有未提交改动、来源会话和节点到文件:行的映射，`source.json` 为校验过的 Archify 源，`view.json` 为渲染好的图页；id 为 16 位小写字母数字）、`projects/<key>/ai-requests.json`（从视图发起的生成请求，按对话记下原始请求与要替换的图）、`settings.json`（各项目的定时设置）、`projects/<key>/graph.json`（最近一次成功的图）、`projects/<key>/status.json`（最近一次尝试、成功时间、失败原因）、`projects/<key>/views/<生成>/<页>.json`（该次生成已渲染的页，首次查看时渲染；每张图的第一页在生成时就渲染，换代后旧页删除）、`runtime/archify-<版本>/`（从插件内压缩包解压的渲染器，每个 Host 进程首次使用前逐文件校验摘要，不符则重新解压）。写入均为临时文件加重命名。浏览器只按 key 和页 id 请求，路径由 Host 从工作区和会话目录解析。

图页在 `sandbox="allow-scripts"` 的 iframe（`srcdoc`，不透明源）中显示，页内 CSP 只允许登记摘要的查看器脚本和桥接脚本、内联样式与 data: 图片字体，禁止任何网络请求、子框架和表单。框架与插件页面只经 postMessage 交换节点 id：插件页面只接受来自当前框架窗口、且 id 属于当前页的消息，文件与行由 Host 下发的页映射给出，并校验为项目内的相对路径后才打开。

## 开发

```bash
npm run check   # 清单、导出、许可证、语法、client.js 是否为最新构建
npm test
node build.mjs  # 修改 src/ 后重建 client.js
```

`scripts/smoke-ui.mjs <preview-url> <ignored-output-dir>` 使用开发环境 Playwright 对现有预览执行关系/引用继续加载、跨页搜索、四档宽度/全屏/暗色和镜头连续性回归（需要已有开发依赖，不是运行依赖）。

`scripts/preview.mjs` 是仅供开发的浏览器预览（真实 Host 路由 + 替身宿主上下文；「让 AI 生成…」开的对话被记录下来，可经 `POST /__tool` 以该对话身份调用工具），用法见文件头。

## 第三方组件

随插件打包，无 CDN、无安装步骤：

- **Archify 3.2.0**（[tt-a1i/archify](https://github.com/tt-a1i/archify) 提交 `208acba8d412335185b2056fedf54b3405df43fb`，MIT；内嵌 JetBrains Mono 字体，OFL 1.1）。`runtime/archify-3.2.0-workbench.1.zip` 取自 Workbench 旧版架构图（提交 `e99244ed` 的 `desktop/code-oss/extensions/workbench-architect/runtime/`，已做过许可审查），修改说明见 `runtime/NOTICE.md`（去掉第三方品牌图标并拒绝品牌标记、增加 `Archify.view.restore` 用于恢复缩放与位置、组件 schema 去掉 HTTP `$id`，渲染器与查看器其余不变）；`runtime/pin.cjs` 记录压缩包与每个文件的 sha256 以及两个查看器脚本的 CSP 摘要，`runtime/sources.json` 记录对应上游文件。许可证与声明见 `third_party/archify/`（LICENSE、THIRD_PARTY_NOTICES.md、JetBrainsMono-OFL.txt）。
- @babel/parser 7.28.5（MIT），许可证见 `third_party/babel-parser/`。
