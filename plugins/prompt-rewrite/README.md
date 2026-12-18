# 提示词改写（@dsh-local/prompt-rewrite）

发给模型的请求在出站前按规则替换文本。默认把 `DeepSeek Harness`（不分大小写）改成 `DSH`，用于提示词含该关键词时会被限流（429）的线路，例如 Gemini。

## 使用

- 在 DSH「插件 → Workbench → 包含的组件」里开关「提示词改写」；点组件名进入设置页修改规则，保存后立即生效，不用重新加载。
- 设置保存在 `~/.dsh/prompt-rewrite/settings.json`；没有这个文件时用本包 `cordis.patch.yml` 里的默认值，设置页「恢复默认」会删除该文件。字段：

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 关闭后不改写 |
| `keepPaths` | `false` | 为 `true` 时路径里的命中不改：紧跟在 `/` 后，或后面紧跟 `.app`（如 DSH 应用包路径）。默认 `false`，因为每轮运行时上下文都带应用包路径，保留就仍会发出关键词；代价是模型看到的应用包路径不是真实路径 |
| `routes` | `[]` | 只对 provider 或 model 名包含其中任一项（不分大小写）的请求生效；空表示所有线路 |
| `rules` | `[{from: DeepSeek Harness, to: DSH}]` | 按顺序执行；`from` 默认按字面匹配；`regex: true` 按正则，`to` 可用 `$1`、`$&`；`caseSensitive: true` 区分大小写 |

## 改写范围

- 改：各角色消息的文本块（系统提示词、运行时上下文、工作区说明、技能目录、工具结果、历史回复）、一次性 `system` 字段、工具描述及参数 schema 里的 `description`。
- 不改：`reasoning` 块（可能带签名）、工具调用参数、图片与文件引用。
- 会话日志保存原文；只有发给模型的请求被改写。规则是确定性的，同样的输入总得到同样的输出，不破坏前缀缓存。

## 实现

路由 `/api/prompt-rewrite`：`GET` 返回当前设置、来源（`file` 或 `config`）和默认值；`POST {settings}` 校验后原子写入（600）并立即生效；`POST {reset: true}` 删除设置文件。客户端把同一设置页注册到 `workbench.component.settings`（`prompt-rewrite`）和 `plugins.row.config`。

监听 `llm/stream` waterfall（`global`）。该事件的 `next()` 固定使用原请求，所以组件对有命中的请求生成改写副本，调用 `LlmRuntime.stream(副本)` 重新进入同一 waterfall；副本记在 WeakSet 中，再经过本监听器时直接放行。排在本组件之前的监听器会对副本再运行一次：检查点 flush 幂等；会话标题只处理 agent-loop 标记过的原请求，副本不会重复触发；时间线的上下文快照以副本为准。

## 开发

```bash
npm run check
npm test
```
