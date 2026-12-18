# 图片尺寸上限（@dsh-local/image-limits）

新进入对话的图片（截图、Computer Use、MCP 工具、`read_image`）在存入附件时，长边压到设定值以内，默认 2000 像素；旧会话里已经入库的大图，在发给模型的请求里同样把长边压到这个值。避免会话里图片多了以后，因为某张图单边过长，之后每次请求都返回 400。

## 使用

- 在 DSH「插件 → Workbench → 包含的组件」里找到「图片尺寸上限」：开关它即启用或停用；停用时恢复 DSH 内置的长边上限（8192）。
- 在 DSH 全局「设置 → 图片长边上限」或组件配置页填写长边上限（512–8000 的整数像素），保存后立即生效（之后入库的图片，以及之后发出的请求），不用重新加载。设置保存在 `~/.dsh/image-limits/settings.json`。
- 依据：Anthropic Vision 文档规定单次请求超过 20 张图时每边最多 2000 像素，不超过 20 张时每边最多 8000 像素。超过 2000 的值在图片多的会话里仍可能报 400。

## 实现

- Host 端依赖内置附件存储服务 `attachments`（`@deepseek-ai/dsh-attachment-local`）。DSH 没有公开的运行时设置接口，组件替换该存储实例上的 `normalizationPolicy`（每次入库时读取）中的 `maxDimension`，停用时只撤销自己的改动。存储没有这个字段时不做改动，设置页显示「当前未生效」。
- 路由 `/api/image-limits`：`GET` 返回已保存值、当前生效值和内置值；`POST {maxDimension}` 校验后原子写入设置文件（600）并立即应用。
- 客户端在 `settings.section`（`@dsh-local/image-limits`）、`workbench.component.settings`（`image-limits`）和 `plugins.row.config`（`@dsh-local/workbench#image-limits`、`@dsh-local/image-limits#image-limits`）复用同一设置页、翻译和 API。

- 请求阶段：DSH 的模型线路（llm-pi-ai）只按总像素预算（`requestImagePixelBudget`）缩小请求用图，不看单边，所以长宽比极端的旧图（如 800×5000 的长截图）缩小后长边仍可能超过 2000。组件另外包装附件存储的 `readImageRequest`（线路取请求用图的唯一入口），把请求目标的长边压到设定值以内，等比缩小；请求用图按目标尺寸另存缓存，不改写已存附件。存储没有该方法时不做改动，状态里 `requestLive` 为 false。

## 限制

- 已经存进会话历史的图片不会改写，只在发请求时缩小；缩小后的请求用图与原图尺寸不同。
- 总像素预算仍是 profile 配置，不在本组件内；它与长边限制互补，组件不修改它。
- DSH 按内容去重附件：同一张图之前读过，再读仍用旧的存储结果。

## 开发

```bash
npm run check
npm test
```
