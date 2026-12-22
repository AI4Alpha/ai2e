# ai2e（@ai4a/ai2e）

项目原生组合包。在 DSH「插件 → ai2e → 包含的组件」管理所有项目组件，包含 ai2e 技能；自身不注册侧栏或自定义 main 页面。各业务组件保留原有入口与配置。

## 安装与更新

```bash
node plugins/ai2e/bootstrap.mjs --dry-run
node plugins/ai2e/bootstrap.mjs
```

一次链接 catalog 中全部包，profile 仅选择 ai2e。可选组件默认 disabled，旧安装中已启用的可选组件保留；旧禁用包转为其全部行的 disabled 覆盖。原 profile patch 配置与 !!js 不求值保留；ai2e 补丁迁移仅将已知旧行的 name 从 hide-contact-feedback 改为新模块，rowId与disabled保留。profile 的 workbenchComposition 标记防止重复迁移；重新选中的独立子包会被归一化，不重复贡献组件。

DSH 原生详情从本包的有序 patch 列表读取组件；build 从各子包原 patch 生成 components.patch.yml，保留 id/name/config 与部署面板两个顶层行。仅为可选组件添加默认 disabled，不修改子包原文件。子包的 link 依赖保留以解析 Host、locale 和元信息，不再作为独立组合包选中。

| 选项 | 行为 |
|---|---|
| --dry-run | 预览，不写文件、不运行 pnpm |
| --reload <目录名或包名,...> | 刷新整个 ai2e 组合包，保留组件开关 |
| --reload-wait <秒> | 去掉与恢复组合包之间等待，默认 3 秒 |
| --uninstall | 停止整组，移除本包链接，保留子依赖、配置、数据、补丁 |
| --profile / --dsh-home / --pnpm | 指定目标与包管理器 |

改动前对 package.json、pnpm-lock.yaml、cordis.patch.yml 做 600 权限备份。失败恢复配置文件；手动回滚复制同一次备份并运行 pnpm install。完整步骤见 [INSTALL.md](../../README.md)。退出码：0 成功，1 失败，2 参数错误。

## 管理与状态

原生组件开关使用 DSH 的公开 pluginManager.setPluginEnabled(entryId, enabled)，不再启用独立子包。需要作为一组操作的部署面板覆盖两个行；重新加载只恢复原来启用的行，不改变部分禁用选择。原生详情的逐行开关亦真实生效。

workbench_plugins_status 为只读工具：公开 listBundles 提供 ai2e rows，listPlugins 提供真实 enabled/fiberPhase。结果仅投影 rowId/moduleName/entryId/disabled/运行状态，不返回组件 config 或凭据。磁盘安装信息与实际运行状态区分；宿主接口不可用时明确报告，不能把链接存在当成已运行。

组件启停在 DSH 原生插件详情，业务配置在对应组件入口。ai2e 的配置专用 client 不注册 sidebar/main、不增加组件行；在原生 ai2e 详情的 bundle 配置区承载指定组件设置；全局「设置」同时提供各已启用组件的配置入口，两处使用同一个表单、鉴权接口和存储。ai2e 补丁组件的配置页分组显示 ai2e:DSH补丁及五项第三方落盘状态（不是native递归组件树）。维护定义单真源在 [ai2e 补丁](../workbench-patches/README.md)，旧 [补丁工具](../patches/apply.mjs) 转发路径保留。默认只处理desktop，版本与精确哈希不符拒绝改动。管理器在补丁检查或显式维护调用时才加载维护模块；维护文件缺失或损坏会在补丁状态中报错，不阻断聚合包基础服务的模块加载。安装器仍要求完整维护包。Host启动/重载不写第三方文件，组件停用不自动撤销落盘修复；HTTP状态端点只读，写操作由用户显式运行本地脚本。

### 全局默认调用模型

ai2e 全局设置在「设置 → ai2e」和「插件 → ai2e」详情顶部，内容相同：全局默认调用模型，以及部署面板组件启用时的「GitHub 同步仓库」（授权与仓库绑定，由部署面板经 `workbenchSync.GithubSettings` 提供，配置、连接器、部署与监控页面共用）。业务 client 可调用 `ctx.get('workbenchSettingsNavigation')?.openGlobal()` 打开这里（同步 boolean，导航不可用时返回 false）。

在全局设置里选择提供商、模型和思考等级并保存。审核、Linear 委托、架构图和工作流可以在各自的模型设置中按用途开启「跟随全局默认模型」。只有开启的项目使用全局选项；原有独立设置与 DSH 普通对话、已开始的对话和生图设置不受影响。更新后的默认模型用于后续调用。未设置或所选模型或等级不再可用时，跟随的调用不会改用其他模型。

### 指定组件设置导航桥

DSH 公开的 `pluginNavigation` 只有 `openList()` 与 `openBundle(packageName)`，没有可外部调用的原生 row page 导航。此桥不是新增原生 `openRow`：它打开 ai2e 原生包详情，在其中呈现调用方指定的原有设置 UI，并提供「返回组件列表」与「关闭」。正常打开 ai2e 详情不会恢复上次旧目标；返回、关闭、离开 Plugins、离开包详情或 client 卸载均清除内存目标，不持久化。

业务 client 可选调用（不得将缺失服务加入自己的必需 inject）：

`ctx.get('workbenchSettingsNavigation')?.openComponent('@ai4a/experiment-board:main')`

返回值是同步 boolean：只有 catalog 内原始 rowId、ai2e 聚合 key 的原生 row config 与共享设置 renderer 都存在、公开导航可用时才返回 true。缺少导航、未知 rowId、组件禁用/未加载、未接入共享 renderer 或配置区未声明均返回 false，不退回包总览冒充成功；调用方应提示先启用组件或重新加载后重试。已打开后 renderer 消失会在桥内显示同样恢复提示，绝不自动启用组件。

组件接入时保留原 `plugins.row.config`，再注册**同一个**设置组件与原有注入：

```js
ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
  name: 'workbench.component.settings',
  key: '@ai4a/experiment-board:main', // 原始 rowId；不加 ai2e 前缀
  locale: NS,
  inject: () => ({ ctx, connection, store }),
}, InstallationConfig))
```

宿主的 context 级 `ctx.slots.renderSlot` 仅可渲染 root，不能直接渲染 manager 独占的 `plugins.row.config`。因此 ai2e 的 `plugins.bundle.config` 注册通过 `children: { 'workbench.component.settings': { kind: 'keyed', scope: 'root' } }` 声明自己拥有的共享槽，组件只用该注册派生的 props `renderSlot('workbench.component.settings', { view: 'page' }, { entryKey: rowId })` 渲染。所有 entry 探测通过公开 `slots.entriesOfSlot` 检查 key，不读取 renderer、私有路由或 DOM。业务组件继续使用自己的 store/API 与保存权限；桥不读取 config/秘密，不调用写 API，不传普通 `form.mutate`，不改变原生标题或隐私 summary。

### 推荐位（Carbon Ads 与返佣推广）

Linear FDE-8（代码里沿用 `AdSlot`、`workbenchAds` 名称）。一个推荐位是一张与页面其他卡片一致的卡片（最宽 480px）：左侧网站标识，标题与说明，右上角「推荐」和打开图标，可选的高亮优惠行。Carbon 广告和 [ads.json](ads.json) 里的返佣推广（云服务器等）在同一张卡片里轮流显示。启用 Carbon 时它排第一，推广条目随机排序；卡片在视野内（面积 ≥ 242500px² 时 30%，否则 50%）且页面在前台时每 30 秒换下一条，只有一条时不换。

`ads.json` 随版本发布：

- `carbon.zone`：发布者 zone key，为空时不请求 Carbon。`carbon.test: true` 时请求带 `ignore=yes`（能取到广告但不计展示）。开发时可用环境变量 `WORKBENCH_CARBON_ZONE`、`WORKBENCH_CARBON_TEST=1` 覆盖，Carbon 演示 zone 为 `CVAIKKQM`（Classic）和 `CWYIC2QJ`（Cover）。
- `promotions`：`{ id, title, text, offer?, url, icon?, titleEn?, textEn?, offerEn? }`，`url` 为返佣推广链接，必须是 https；没填链接的条目不显示。`text` 是卡片说明，`offer` 是下方高亮的优惠行（不填则没有这一行）。`icon` 可选；不填时 Host 读推广落地页的图标。英文文案成对填写时在英文界面使用。

Carbon 部分按其 API integration 规则：

- Host 路由 `POST /api/workbench/ads`：`{op:'slot'}` 返回 Carbon 是否启用与推广条目；`{op:'serve', placement}` 每次调用请求一次 Carbon（不重试、不缓存），附带调用方的 useragent 与 placement，图片由 Host 下载后以 base64 返回，统计地址留在 Host；`{op:'rendered', token}` 触发广告主 pixel，`{op:'viewed', token}` 请求 statview，每条广告各一次。
- 每次轮到 Carbon 都重新请求；没有投放（无 statlink）、失败或未知形态时本次挂载不再请求 Carbon，改显示推广。Cover 六个字段齐全才按 Cover 处理（卡片用其 logo、公司名、描述和行动号召），否则按 largeImage → smallImage → logo 选 Classic 图片（不裁剪，按比例缩放在标识位）。
- 发给 Carbon 的只有广告位名称与 useragent，不含会话内容、路径或账号。
- 整张卡片一个链接（新标签、`rel="sponsored noopener"`），右上角标「推荐」，Carbon 另加不在主链接内的「ads via Carbon」链接；图片显示后上报 rendered，在视野内满一秒（后台标签页重新计时）上报 viewed；换走或卸载时释放图片对象 URL。

都没有内容时不渲染任何东西，所以推荐位只放在内容末尾。自研插件可选调用，不要把 `workbenchAds` 加进必需 inject：

```js
const Ad = ctx.get('workbenchAds')?.AdSlot
return Ad ? h(Ad, { placement: 'review-list' }) : null // placement：小写字母开头，字母数字和连字符，最多 32 个字符
```

## 开发

```bash
npm run build     # 生成 components.patch.yml 与自包含 client.js；源码与产物一同提交
npm run check
npm test          # 临时 DSH_HOME：干净安装、迁移、重复、启停、卸载与回滚
```

覆盖型配置包（只改内置组件配置、没有组件行的包）只贡献原生 overrides，不伪造组件行；随整体 ai2e 选择生效和停止。若旧 profile 已安装但明确未选中该覆盖包，迁移会在任何写入前拒绝，需用户先决定是否纳入聚合，不会禁用它所覆盖的 DSH 内置组件。

新增组件先登记 catalog.json，然后重新构建。bootstrap 自身零依赖，新 clone 无需手工安装 node_modules。独立插件仍保留各自包边界，不修改 DSH 本体。
