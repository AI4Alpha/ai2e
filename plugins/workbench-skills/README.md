# @dsh-local/workbench-skills

把 Workbench 开发用的 Agent 技能注册进 DSH。技能放在 `skills/<名称>/`，每个是一个技能包：`SKILL.md` 加上可选的 `references/`、`assets/`、`scripts/`、`agents/`。

## 工作方式

Host 行（`index.js`）在 `ctx.skills` 上注册 provider `workbench-skills`（`lib/provider.js`）：

- 列表：扫描 `skills/*/SKILL.md`，只解析 frontmatter（`name`、`description`、`whenToUse`、`metadata`、`disable-model-invocation`、`user-invocable`，规则与 DSH 自带的 `@deepseek-ai/dsh-skill-filesystem` 相同）。frontmatter 缺失、格式不支持、字段不合法或 `name` 与目录名不一致的技能会被跳过，并在日志里记一条警告。
- 加载：每次都重新读取 `SKILL.md`，返回正文，并把该技能目录作为资源根（`resourceBase`），`skill` 工具据此告诉模型技能内相对路径的解析位置。
- 路径：实际路径（解析符号链接后）不在 `skills/` 目录内的条目一律忽略。
- 优先级：rank 600，与 DSH 打包技能相同。项目 `.dsh/skills`、`.agents/skills` 与用户 `~/.dsh/skills`、`~/.agents/skills` 中的同名技能优先。
- 插件没有依赖。frontmatter 用 `lib/frontmatter.js` 中的 YAML 子集解析：块映射、标量序列、普通/引号标量、`|` / `>` 块标量与注释；流式集合、锚点、别名、标签会使该技能被跳过。

新增、删除或改名技能后需重启 DSH（或重新加载插件）才会出现在技能目录里；只改正文或资源文件不需要。

## 技能

| 技能 | 来源 | 许可 |
|---|---|---|
| `animation-vocabulary`、`apple-design`、`emil-design-eng`、`find-animation-opportunities`、`improve-animations`、`review-animations` | [emilkowalski/skills](https://github.com/emilkowalski/skills) | MIT，见 `third_party/emilkowalski-skills/LICENSE` |
| `reverse-engineer-anything` | [morluto/rea](https://github.com/morluto/rea) | MIT，见 `third_party/morluto-rea/LICENSE` |
| `figma-use`、`figma-implement-design`、`figma-create-design-system-rules` | openai/skills（curated） | Figma Developer Terms，见各技能目录的 `LICENSE.TXT` / `LICENSE.txt` |
| `gh-fix-ci`、`playwright`、`playwright-interactive`、`screenshot` | openai/skills（curated） | Apache-2.0，见各技能目录的 `LICENSE.txt`（Playwright 两个另有 `NOTICE.txt`） |

`review-animations` 设置了 `disable-model-invocation: true`，只能由用户显式调用。

`skills-lock.json` 记录每个技能的来源、上游锁定值 `computedHash`（有记录时）、许可文件和当前内容的 `vendoredHash`（算法见文件内 `hashAlgorithm`）。emilkowalski/skills 的 6 个技能与上游锁定值一致；`reverse-engineer-anything` 与锁定值不一致，原因没有记录。修改任一技能后要更新 `vendoredHash`，并在该条目写明本地改动，`npm run check` 会核对。

## 加载

```bash
node plugins/workbench/bootstrap.mjs --profile web --reload workbench-skills --dry-run
node plugins/workbench/bootstrap.mjs --profile web --reload workbench-skills
```

需要宿主已挂载 `@deepseek-ai/dsh-skill`（`ctx.skills`）；没有时插件行不激活。

## 检查

```bash
npm run check   # 清单、导出、locale、图标、语法，以及 skills-lock.json 与技能内容一致
npm test        # provider 列表、frontmatter 解析、正文加载、路径限制、坏 frontmatter 跳过
```
