# 环境迁移（@dsh-local/environment-transfer）

把本机 DSH 环境导出为一个 `.tar.gz` 迁移包，在另一台机器（或重装后的 DSH）导入。不做云同步，不依赖账号或云存储。入口：DSH「设置 → 环境迁移」，也可从「插件 → Workbench → 环境迁移」的组件配置打开。Linear：A4A-2226。

## 导出

| 类别 | 内容 | 不包含 |
|---|---|---|
| 插件机状态 | 当前 profile 目录下的 `package.json`（依赖与组合包选择）、`cordis.patch.yml`（组件开关与配置）、`pnpm-lock.yaml`、`pnpm-workspace.yaml` 等 | `node_modules`、`*.bak-*`、日志、`*.secret` |
| 本地插件源码 | profile 中 `link:`/`file:` 依赖指向的插件目录。Git 仓库内取跟踪文件和未被忽略的文件；按共同根目录（Git 仓库根或上级目录）保留插件之间的相对位置，并记录原路径、分支、提交、远程地址（去掉 URL 中的用户信息） | `node_modules`、`.git` |
| 插件数据 | `~/.dsh` 下各插件目录（`storages` 逐项列出）、`~/.workbench`、`~/.mnemon`，可逐组勾选 | 见下方排除规则 |
| 工作区 | 工作区登记（保留原工作区 ID）；可选打包工作区文件（Git 仓库同样按 `.gitignore` 取文件） | `.git`、凭据文件；主目录或其上级目录不能整体打包 |
| 对话 | 经 DSH `SessionPersistence` 读取所选工作区的会话（头部 + 全部事件，不改写），以及事件引用的附件对象（`sha256:`） | |

始终排除：`~/.dsh/.credentials.yaml`、`.anonymous-user-id`、`cache`、`electron`、`dsh-runtimes`、`speech-to-text`、`telemetry`、`ssh-ops-logs`、`office/runtime`、`storages/session_projcache`、`storages/dsh-context`；任何位置的 `.env*`、私钥与证书（`id_*`、`*.pem`、`*.key` 等）、名称含 secret/token/credential/password 的配置类文件、依赖目录（`node_modules`、`venv` 等）、缓存目录、日志、锁文件、临时与备份文件、符号链接、单个超过 2 GB 的文件。排除项在导出页和包内 `manifest.json` 中列出。

对话、工作区文件和插件数据按原样打包，可能含私人内容；导出前需在页面确认。迁移包保存在 `~/.dsh/environment-transfer/exports/`，页面提供下载。

## 迁移包格式

gzip 压缩的 ustar（只含普通文件，长路径与大文件用 PAX 头），最后一个成员是 `manifest.json`：

- `format: "dsh-environment-transfer"`、`version: 1`、`kind: "migration" | "rollback"`
- `source`：平台、主机名、HOME、DSH 数据目录、profile 目录与名称、DSH 版本
- `files`：每个成员的字节数与 sha256（可执行文件带 `exec: true`）
- `profile`、`localPlugins`、`data`、`workspaces`、`sessions`、`attachments`：各类别的成员清单与元数据；`excluded`：排除项与原因

成员目录：`profile/`、`local-plugins/<分组>/`、`data/dsh/`、`data/home/`、`workspaces/<n>/`、`sessions/<n>.jsonl`（第一行会话头，其后每行一个事件）、`attachments/`。

## 导入

1. 选择迁移包（上传）或填写本机路径。包先解到 `~/.dsh/environment-transfer/staging/` 校验：只接受普通文件；拒绝绝对路径、`..`、重复或大小写冲突的成员、链接与设备文件；解压总量受可用磁盘空间限制；每个成员的大小和 sha256 必须与清单一致，不允许缺失或多余的成员。
2. 预览按类别列出新增、覆盖、相同、保留的文件数，以及阻断项和注意事项。可调整：
   - 本地插件：解包到目录（默认 `~/.dsh/local-plugins/<名称>`；目录中已有不同文件时阻断），或使用本机已有源码（各插件目录的包名需一致）。profile 中的 `link:` 依赖改写到所选目录。
   - 工作区目标目录（默认按 HOME 映射）、是否导入工作区文件、是否覆盖已有文件（默认不覆盖）。
   - 是否覆盖已有插件数据（默认覆盖）、导入后是否运行 `pnpm install`。
   - 文本类数据文件（json/yaml/toml/ndjson）与 profile 配置中的路径按映射（原 HOME → 本机 HOME、工作区路径、本地插件目录）在路径边界处替换；对话事件不改写，只改写会话头的 `cwd`。
3. 确认后先把将被覆盖的文件与工作区存储写成回滚包（`~/.dsh/environment-transfer/rollback/`，旁边的 `.created.json` 列出新建的文件与对话），再依次写入本地插件、插件数据、工作区文件、附件、对话、工作区登记、profile，最后按选项安装依赖。
4. 导入后需要重启 DSH，插件、插件数据与工作区登记才会生效。运行中的插件可能在重启前写回旧状态，导入后请立即重启。

回滚：在导入页选择回滚包导入，把被覆盖的文件恢复为导入前的内容（恢复了 profile 清单时会重新安装依赖）。导入新建的文件和对话不会自动删除（DSH 会话存储没有删除接口），清单见 `.created.json`。

## 依赖的宿主行为

- 对话写入用 `sessionPersistence.create/append/flush/close`，再刷新 `sessionProjectionCache`；同 ID 的会话已存在时跳过。会话格式版本不受本机支持时逐条报告失败。
- 附件存储按内容寻址（`attachments/v1/objects|file-objects/<前缀>/<sha256>`），导入时校验摘要后排他写入；`files/` 下的名称以硬链接重建。
- 工作区登记：两端 `storages/workspace.json` 的 unit 版本一致时按原 ID 合并写入（Workbench 组件按工作区 ID 保存数据）；不一致时改用 `workspaceRegistry.create` 并提示 ID 变化。
- 依赖安装使用宿主 `profileContext.packageManager` 发布的 pnpm，其次 PATH，再次 DSH 自带运行时；参数数组、不经 shell、20 分钟超时。
- 接口：`/api/environment-transfer/{state,inventory,export,download,upload,stage,preview,apply,discard}`，精确路由只对本人开放；同一时间只运行一个迁移任务。

不支持 Windows 与类 Unix 系统之间迁移。

## 检查

```bash
npm run build   # 由 src/client.src.js 生成 client.js
npm run check
npm test
```
