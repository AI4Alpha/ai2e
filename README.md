# ai2e

AI2E 的 DeepSeek Harness（DSH）插件集，一次安装一组插件：AI4A 账号与 AI2E 余额、审核、Linear 委托、架构图、Agent 技能、团队记忆等。

DeepSeek Harness (DSH) plugins from AI2E, installed as one bundle: AI4A account sign-in with the AI2E balance and API keys, a review gate for consequential agent actions, Linear delegation, architecture maps, agent skills, team memory and more.

只需要账号登录与 AI2E 余额、用量、密钥时，安装 [ai2e-auth](https://github.com/AI4Alpha/ai2e-auth)。本插件集已包含它，两者不要同时安装。

## 包含的插件

安装后在 DSH「插件 → ai2e → 包含的组件」里逐个开关。

| 插件 | 作用 |
|---|---|
| ai2e（组合包） | 管理下面全部组件；全局默认调用模型；广告位服务（Carbon 广告与云服务推广同框轮播，没有内容时不显示） |
| AI4A 账号 | 用 AI4A 账号登录并授权 ai2e；侧栏账号菜单显示昵称、邮箱、余额；输入框下显示 AI2E 余额；「AI2E 账户」页管理套餐、用量与密钥，创建密钥时自动写入模型线路 |
| 审核 | AI 把提交、推送、PR 合并、issue 与任务标记等动作提交成审核单，用户在面板通过或驳回；高风险动作必须用户确认 |
| Linear 委托 | 委托给应用的 Linear issue 按间隔获取，每个 issue 开一个对话处理并写回 |
| 架构图 | 离线扫描工作区项目，生成目录树、架构图与类图，节点可跳到源码 |
| ai2e 技能 | 注册界面设计与动效、REA 逆向、Figma、Playwright、截图、GitHub CI 修复等 Agent 技能 |
| 图片尺寸上限 | 进入对话的图片长边压到上限以内，避免多图请求因单边超限失败 |
| 提示词改写 | 发给模型的请求在出站前按规则替换文本 |
| 环境迁移 | 把插件状态、插件数据、工作区与对话导出为迁移包，在另一台机器导入；凭据不导出 |
| 布局整理 | 侧栏与标签按钮长按拖动排序、收纳（基于 [TLEWA/dsh-sidebar-organizer](https://github.com/TLEWA/dsh-sidebar-organizer) 0.11.2 修改，MIT） |
| ai2e 补丁 | 只读显示对第三方插件的本地补丁状态，由用户显式运行脚本维护；默认关闭 |
| 记忆 | 接入自部署的 cognee，用 AI4A 账号访问个人、项目、团队记忆并每轮自动召回 |

各插件的配置与限制见 `plugins/<目录>/README.md`。

## 安装

需要 DSH 0.2.1-rc.4 或更高、低于 0.4。

- **在 DSH 里安装（桌面版用这个）**：打开「插件 → 添加插件」，填入 npm 包名 `@ai4a/ai2e`。
- **插件市场**：在 DSH 插件市场搜索 `ai2e` 安装。
- **命令行**：`--profile` 写在 `add` 前面（`add` 之后的参数会原样交给 pnpm）。桌面版的 desktop profile 由应用管理，命令行装不进去，请用上面的「添加插件」。

  ```bash
  dsh plugin --profile <profile 名称> add @ai4a/ai2e
  ```

- **Release 安装包**：在「插件 → 添加插件」填入 `https://github.com/AI4Alpha/ai2e/releases/download/v0.1.5/ai2e-0.1.5.tgz`（或把它放在上面命令里的 `@ai4a/ai2e` 位置）。
- **从源码链接**（开发用）：clone 本仓库后在根目录运行，先预览再执行：

  ```bash
  node plugins/workbench/bootstrap.mjs --dry-run
  node plugins/workbench/bootstrap.mjs
  ```

  组件以链接方式指向本目录，安装后不要移动它；Host 代码更新后用 `node plugins/workbench/bootstrap.mjs --reload <目录名>` 重新加载或重启 DSH。

已经单独装了上游 `dsh-sidebar-organizer` 时，请先移除它，否则两个同名包会冲突。

## 配置

凭据只由用户在对应组件的配置页填写，存进 DSH 凭据，不写进插件配置。

- AI4A 账号：在侧栏账号菜单登录，授权 ai2e 时操作权限选「读写」；默认连接 `account.ai4a.dev` 与 `ai2e.ai4a.dev`，可在组件配置里修改。
- 审核、Linear 委托、架构图：先在组件配置里选择所用的提供商、模型和思考等级（没有默认值）。
- 记忆：先登录 AI4A 账号，再填写记忆服务地址。

## 开发

```bash
npm install        # 只装测试用的开发依赖
npm run check
npm test
npm run release    # 在 dist/ 生成 Release 用的安装包与 SHA256SUMS
```

推送 `v<版本>` 标签后，GitHub Actions 检查、打包，创建 Release 并发布到 npm（可信发布，不存令牌；同一版本重跑不会重复发布）。各插件的 `client.js` 是提交在库里的构建产物，改了客户端源码要用该插件自己的构建脚本重新生成。

## 许可

MIT，见 [LICENSE](LICENSE)。第三方部分保留各自许可：布局整理见 `plugins/sidebar-organizer/LICENSE` 与 `NOTICE.md`；技能见 `plugins/workbench-skills/skills-lock.json` 中各技能的许可文件。
