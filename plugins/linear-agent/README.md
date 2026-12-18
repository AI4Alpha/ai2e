# @dsh-local/linear-agent

Linear 委托：按间隔获取 Linear 上委托（delegate）给应用 dsh、负责人（assignee）是本机用户的 issue，每个 issue 在本机开一个 DSH 对话处理，并以应用 dsh 的身份写回。负责人始终是人，插件不改它。

## 进程内会话来源服务

Host 插件通过 `ctx.get('linearSessionOrigin')` 获取只读服务；`await service.ownsSession(sessionId)` 返回严格 boolean。仅现有归属 ledger 中匹配 sessionId、workspaceId=linear、created=true、kind=issue、provenance=host-session-create@1 的有效记录返回 true；独立 kind=weekly 的周报不包含在 issue 委托来源契约内。改名不影响归属，标题不参与判断；外部复用、缺失/损坏记录均返回 false。每次读持久证据，不触发回填、会话恢复、Linear 或凭据读取。

服务仅通过 `ctx.provide` 注册，无 HTTP/Agent 工具入口；卸载时注销，旧引用与未完成查询失效。消费者只认严格 true，缺失、异常或 false 表示未证实归属，不可回退标题推断。维护流程不再凭 state 的 startedAt/via 回填创建证据；新 provenance 仅由宿主 sessionController.create 成功后的 onCreated 回调传入；一般 recordCreated(created=true) 不自动取得该标记。历史 ledger 保持不变且不补标记：旧版本推断回填与实际创建记录无法区分，因此旧记录返回 false，保守回到普通行为。

同步展示契约：`promptReady === true` 后，`ownsSessionForPrompt(sessionId)` 仅供同步系统提示隐藏，不作权限或工具授权证据。初始化异步恢复最多 4096 个目录条目、每个回执最多 8192 字节；读取、格式或上限失败则保持未就绪，普通提示不隐藏。恢复只认上述严格证据及匹配文件名；不升级旧记录，不写删磁盘。初始化期间成功新建落盘的记录合并进快照，之后只有本进程成功新写入的证据更新；已有文件冲突/复用不更新。运行期间快照合计超过 4096 条时清空并保持未就绪，直到 provider 重新加载；不影响异步真实 ledger 校验。外部进程改删磁盘不即时刷新快照，重新加载 provider 才重读；工具仍每次 async 查真实 ledger。卸载注销并使旧引用、晚到恢复失效；没有 watcher 或同步 I/O。

## 前提

1. **应用 dsh**：工作区管理员在 Linear 设置 → API → Applications 新建应用 dsh，并打开 **client credentials**。在 DSH「插件 → Workbench」详情的「Linear 委托」组件点「配置」，填写 Client ID 与 Client Secret，点「保存并验证」。插件用 `grant_type=client_credentials` 向 `https://api.linear.app/oauth/token` 换取应用身份的令牌（30 天，无刷新令牌），申请的权限默认 `read,write,app:assignable`（配置 `scopes`）。
2. **本人账号**：在同一处填写个人 Linear API key（Linear 设置 → Security & access → Personal API keys）。插件只用它查一次 `viewer { id name displayName email }` 确认本机负责人，之后每 6 小时复查一次；不用于获取 issue 或写回。没有确认本人账号、或 key 被撤销时，不处理任何 issue（页面显示原因）。

凭据都存在 DSH 凭据里：应用凭据与令牌在记录 `linear-agent/app`，个人 key 在记录 `linear-agent/owner`；不写进插件配置或插件自己的文件，也不会发到浏览器或日志。令牌在到期前 3 天自动重新换取，不需要手动处理；收到 401 先重换一次，仍失败（应用被删除、Secret 轮换等）就显示「授权失效」并暂停获取，直到重新填写或点「重试授权」。

## 连接诊断

在原生插件配置页「应用授权」行点击「连接诊断」，确认列出的操作后运行。应用未授权、本人账号未确认或已有诊断运行时不可启动；多个团队时需要选择团队。诊断只由页面手动触发，不作为 Agent 工具暴露。

- 使用插件运行时的应用凭据创建唯一 `[dsh-e2e-agent-activity]` 临时 issue，负责人为本人、委托给应用 dsh；不设置项目，避免进入日常委托处理。
- 无论中间步骤成功与否，都尝试把本次临时 issue 移入回收站并读回确认（不是永久删除，30 天内可恢复）；失败时尝试取消及归档，报告残留对象。归档不等于删除，清理失败不能覆盖原始诊断错误。
- 结果只按创建、清理两步展示，不读取或创建 Agent Session，不发送 agentActivityCreate。运行中通过同一 authenticated 页面路由短轮询只读 `diagnostic.view`，当前步骤旁转圈，由 Host 真实阶段驱动；结束或卸载停止轮询，运行中不可重复启动或关闭弹窗。凭据不进入浏览器或报告；成功响应仅表示诊断请求已执行，权限结论以各步实际结果为准。

## 行为

- **获取**：每 `intervalSeconds` 秒（默认 30，最少 30）发 **1 个** GraphQL 请求，取得应用用户、`viewer.delegatedIssues` 中未结束的 issue（按更新时间）以及每个 issue 最近 10 条评论、标签、「被阻塞」关系（`inverseRelations` 中 `blocks` 类型）和附件（识别关联 PR）。只有开新对话时最近评论不全、认领、写回或已跟踪的 issue 离开委托列表时才有额外请求。查询复杂度按官方规则估算约 4.5k 点（单次上限 10k）。
- **额度**：读取每次响应的 `X-RateLimit-Requests-*` 与 `X-RateLimit-Complexity-*`（[Linear 文档](https://linear.app/developers/rate-limiting)，OAuth 应用每小时 5000 次请求、2,000,000 复杂度点，以响应头为准）。任一项剩余不到 10% 时按指数退避放慢（间隔 × 2^连续轮数，最晚到额度重置，额度恢复后清零），期间「立即获取」仍可手动触发；被限流（HTTP 429 / `RATELIMITED`）时按 `Retry-After` 或重置时间等待，响应没给恢复时间时从 15 分钟起翻倍（最长 2 小时），期间「立即获取」不提前重试。页面获取状态里显示下一次获取的时间。
- **处理条件**：同时满足才处理——delegate 是 dsh、assignee 是本机负责人、不带排除标签、**issue 有 Linear 项目**、**该项目在「项目目录」里配置了本机工作目录**。没有项目的 issue 记为「缺少项目」，项目没配目录的记为「缺少工作区」：都不开对话、不认领、不改状态、不写回，「任务」页顶部的警示条列出受影响的项目与 issue 数，缺少工作区的项目可从条内打开原生插件设置选择工作区，保存后下一轮开始处理。已有对话的 issue 被移出项目、或项目的工作目录被删除时暂停（不停止、不删对话，期间评论暂存），恢复后回到原对话。
- **停止后的状态**：取消委托或改派后停止的 issue，Linear 状态之后还可能变化（例如随后才完成）。未结束的这类记录每小时最多重新读取一次、每轮最多读 1 个；完成、取消或删除后改记对应的停止原因，不再按停止那一刻的状态显示。
- **只处理本人负责的 issue**：assignee 是本机负责人才处理。他人负责或没有负责人的 issue 不开对话、不认领、不写回，在列表末尾置灰显示。已有对话的 issue 负责人改成别人时停止对话，改回本人后回到原对话。
- **状态流转**：插件按「事件 → 目标 Linear 状态」推进 issue，按团队配置，在原生插件配置页「状态流转」用下拉选择（选项是团队实际状态，带颜色、按未开始 / 进行中 / 已完成 / 已取消分组，按 Linear 的位置排序；不能手填）。配置存状态 id，Linear 里状态改名不影响；状态被删除或找不到时页面标红，该事件改走「需要人处理」，不静默回退。`cordis.patch.yml` 的 `workflow` 按名称写默认值，第一次拿到团队状态时解析成 id 保存，「恢复默认」重新解析。团队状态与 Linear 项目列表单独查询并缓存 30 分钟（页面打开、「刷新状态」或遇到未知状态时更新），不计入每轮 1 个请求。

  | 事件 | 默认目标 | 何时发生 |
  |---|---|---|
  | start | In Progress | 处理中状态（Todo / Rework）的 issue 被接手或退回后继续 |
  | completedNoPr | Done | `linear_issue_submit_review`：不需要人处理、没有关联 PR |
  | completedWithPr | Auto Review | 同上，有关联 GitHub PR |
  | prReady | Merging | Auto Review 中 PR 检查全部通过、没有要求修改、可合并 |
  | prMerged | Done | PR 已合并（插件合并或人合并） |
  | prNeedsChanges | Rework | 检查失败、要求修改、冲突、被关闭未合并，或自动合并因冲突 / 检查失败 |
  | needsHuman | Human Review | `needsHuman=true` 或「问题 / 待确认」有内容、`linear_issue_request_human`、续跑用完、合并需要人（权限、目标分支不允许）、目标状态失效 |
  | ownerFeedback | Rework | 负责人在 Human Review / Auto Review / Merging 下留言 |

  状态分类（同一处配置，多选）：处理中（默认 Todo、In Progress、Rework：开始处理、对话接收更新）、暂停（默认 Backlog、In Review、Release：对话暂停、不改状态）、结束（默认 Done、Canceled、Duplicate，另加 completed / canceled 类型：停止对话）。needsHuman / completedWithPr / prReady 的目标分别是「待人工评审」「自动评审」「合并中」阶段，对话暂停、新评论暂存，负责人留言触发 ownerFeedback 并把评论送进原对话。被未结束的 issue 阻塞（blocked by）时不开始；状态查询失败时保持现状。
- **Merging（自动合并）**：`autoMerge: true` 时插件一次只合并一个 PR：合并前用 gh 再查一次状态与目标分支（必须在 `mergeBaseBranches`，默认 `[develop]`），用 `gh pr merge <url> --<mergeMethod> --match-head-commit <sha>`（参数数组、无 shell、60 秒超时）合并，成功后在 issue 上留言记录 PR 与合并提交并转 prMerged；冲突或检查变红转 prNeedsChanges，权限等转 needsHuman，原因都送进原对话。`autoMerge: false` 时停在 Merging 等人合并，合并后转 prMerged。只对本插件处理、负责人是本人、不带 symphony 标签的 issue 执行。
- **PR 状态**：优先用 Linear 附件 metadata（GitHub 集成写入，键随集成而定，缺失视为不可用）；给不出结论时用 `gh pr view <url> --json state,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,baseRefName,headRefOid,mergeCommit` 只读查询（参数数组、无 shell、15 秒超时、输出上限 1 MB、同一 PR 2 分钟内不重复）。gh 使用其已配置的认证，插件不读取令牌；`githubCli: false` 可关闭（同时关闭自动合并）。
- **续跑**：对话一轮结束（空闲 2 分钟以上）而 issue 仍在处理中、也没有交接时，向原对话送一条续跑提示，最多 `maxContinuations` 次（默认 2）；用完后走 needsHuman 并 @负责人。退回处理中或负责人有新评论时计数清零。只在对话空闲时投递，不打断正在跑的回合。
- **没有 PR 的提交确认（可选路径）**：默认 completedNoPr 直接转 Done。把 completedNoPr 配成 Auto Review 这类状态时，交接时传 `commits`，插件在 Auto Review 下用本地 git 与 `gh api` 只读确认提交已在远端分支、检查没有失败后转 prMerged；检查失败转 prNeedsChanges；提交无法确认时交接改走 needsHuman。
- **模型**：原生插件配置页「模型」里的「处理 Issue 的对话」和「项目周报对话」分别支持单独选模型或显式「跟随全局默认模型」。工作台默认模型在「插件 → Workbench」配置；只影响选择跟随的用途和之后新开的对话。Issue 未设置就不开新对话，周报未设置仍沿用 Issue（页面标「同处理 Issue」）。显式跟随时全局模型未配置、已移除或思考等级不可用，不改用其他模型；尤其是周报不会退回 Issue 模型。
  - 单独选择的提供商、模型、思考等级来自宿主模型目录；没有指定等级的旧配置仍使用模型默认等级。模型设置保存在 `<root>/_models.json`（`format: linear-agent-models@1`，权限 600，原子替换），只记录路线、`{followGlobal: true}` 或 `null`，不含凭据。`getModels` / `setModels` 继续使用相同的鉴权 API；自定义路线在保存时校验，所有路线在开新对话时校验。模型选择只应用到新建的会话，不改变 DSH 默认或已有对话。
  - 模型未设置时不会认领新 Issue，也不会占用周报周期。路线不在模型目录时，新 Issue 会记录模型错误，周报按失败规则重试；两种情况下都不会创建使用其他模型的对话。
- **一个 issue 一个对话**：新 issue 开一个对话，标题为 `【Linear委托】<编号> · <标题>`（项目周报对话同样以【Linear委托】开头；已带该前缀的不重复添加），第一条消息带链接、描述与评论。issue 与对话的对应关系存在 `$DSH_HOME/linear-agent/state.json`（默认 `~/.dsh/linear-agent/`），重启后不会重复开；送达失败的消息排队下一轮补送。dsh 自己写的评论（认领、Workpad、确认等）不当作人的反馈，也不回送。
- **工作目录**：按 Linear 项目选择对话的工作目录。原生插件配置页「项目目录」随时可以添加、修改和移除：Linear 项目从 Linear 项目列表里选（按项目 id 保存，改名不失效），本机工作目录从 DSH 已打开的工作区里选（宿主服务 `workspaceRegistry.list()`，即左侧栏项目列表；选项两行显示名称与路径；拿不到时改为手填绝对路径），保存后下一轮生效；已配置但不在已打开工作区里的目录标「未打开」，不自动删除；插件配置 `projects` 里的映射标为「插件配置」，页面填写的优先。没配置目录的项目不处理（见「处理条件」）。
- **多台电脑**：同一个人可能在多台电脑上运行插件。负责人过滤决定「这台电脑的用户要不要处理」，认领决定「由这个人的哪一台电脑处理」：开始处理前在 issue 上留一条认领留言（含本机 16 位机器号 `dsh-claim:…`），再读回评论；dsh 写的认领留言里最早的一条胜出，其余机器删除自己的留言并显示「其他机器处理」。
- **写回**（以 dsh 身份）。对话里可用工具：
  - `linear_issue_workpad`：创建或覆盖 issue 上唯一一条 Workpad 评论（标题行 `workpadHeading`，默认 `## Codex Workpad`）；
  - `linear_issue_request_human`：按 needsHuman 转（默认 Human Review；目标失效时只留言）并 @负责人说明需要的操作；
  - `linear_issue_submit_review`：完成交接（参数 plan / result / questions / needsHuman / commits），留三段式评论（## 方案 / ## 结果 / ## 问题 / 待确认，只有需要人处理时 @负责人），按状态流转转到 needsHuman、completedWithPr 或 completedNoPr 的目标；目标是结束状态时对话结束；
  - `linear_issue_context`：查看本对话对应的 issue；
  - `linear_weekly_report_publish`：只在项目周报对话里可用，见下文「项目周报」。
  同一业务轮次只保留一条待答人审请求；并发、改写或重试返回原评论，负责人新意见送达后才开始下一轮。自动问题提醒仍按十分钟节流，原生权限申请使用独立同步，不受它影响。

- **原生权限审核与 Linear 指令**：启用审核组件后，宿主 `approval/request` 自动进入审核列表；审核面板与 Linear 回应同一个挂起调用，不发送「继续执行」消息、不重放命令。Linear 权限评论列出申请编号、有效期、原因与操作；负责人新增完整一行指令：
  - `/dsh approve <申请编号>`：仅允许这一次。
  - `/dsh reject <申请编号>`：拒绝这一次。
  - `/dsh permissions <申请编号> <read-only|workspace-write|danger-full-access>`：只调整这条申请所属的已加载对话，持续到再次调整；不改全局默认、审批策略或其他对话，不自动批准当前挂起请求。已有调用保留发起时的权限。编号在该申请有效期内仍可用于明确收窄权限，过期后需使用新的申请编号。
  - 每次执行重新读取当前负责人身份、issue 委托/归属及原始评论，拒绝他人、应用、编辑后评论、预先写入或已失效的指令。普通「采用/同意」不授权，指令不投递给模型；不确定的响应不自动重试。此通道信任 Linear 账号与 API 返回的作者身份，不证明键盘前一定是真人；任何获准使用该用户账号写评论的客户端也具有其账号权力，不能当成隔离的第二因素。
  - `danger-full-access` 取消本对话后续调用的沙箱隔离；选择前须确认风险。审批策略若原为 `never` 会保持不变，不隐式切成 `ask`；设置操作与单次授权完全分离。
  - 当前权限桥限制单次请求最长等待十五分钟（插件有效期，不是宿主原生超时）；拒绝、取消、过期、通道不可用分开记录。宿主重启/插件卸载后旧能力失效，不从磁盘恢复 resolver。通过审核/Linear 后，宿主原生卡片可能短暂残留；其迟到结果不能再次授予权限。
  - 原生待审请求同步为「需要人处理」，期间业务反馈排队而非打断挂起操作；权限授予只表示授权，不表示命令执行成功。

  没有修改 assignee、delegate 或标为 Done 的对话工具；Done 只由插件在 Auto Review 确认 PR 合并或提交已交付后转。
- **功能页**：分「Issue 委托」「Project 周报」两个业务标签，默认打开 Issue 委托；页面占满面板宽度（左右 24，窄屏 16），标题行 56 高，右上固定「设置 → 刷新」两个 32×32 图标按钮（标题旁没有设置入口，刷新图标不转）。两个表格同一表框（表头 32、行 44、每页最多 20 条），显示总数（0/1 issue、2 issues；0/1 project、2 projects），翻页不额外请求数据。Issue 列为「编号、标题、阶段、项目、最近变化、对话」：阶段列显示处理状态与 Linear 状态/细节，需要人处理的项（需要人处理、待人工评审、被阻塞、缺少项目/工作区、对话丢失等）排最前，用文字标记加左侧色条；「对话」列是行内「打开对话」按钮（标题点击保留为鼠标捷径）；窄面板隐藏项目与最近变化两列，改放到标题下的小字，表格可横向滚动。最近变化取 Host 的 activityAt，最近送达时间放在提示里。Project 周报列为「项目、工作区（相对主目录的路径）、阶段、最近变化（链接到 Linear update）、操作」；操作列是带悬停提示的图标：自动周报开关、生成周报、删除工作区（点击后弹出确认；只解除项目与目录的绑定，不删除目录里的文件），撰写中的项目前面多一个「打开对话」图标。缺配置警示打开 DSH 原生插件详情；不再渲染内部「配置」「状态流转」标签页或隐藏的设置表单。任务页不显示本机完整路径、账号邮箱、Client ID 尾号，错误细节不把原始本机诊断投影到任务页。
- **告警与状态保持**：页头下有一个固定 20 高的状态槽：错误（live region）、退避恢复时间（限流 / 额度不足）、未授权或已关闭的获取状态，以及数据时效（「上次更新时间」；出错或退避时改为「以下为 {时间} 的数据」，列表保留旧数据）。限流退避期间刷新按钮禁用，刷新不绕过退避；无倒计时。Issue 委托页同一时刻最多显示一条单行可操作告警：授权 / 本人账号问题优先；其次缺少项目或工作区——只描述第一个仍缺工作区的项目，按钮「选择工作区」打开原生设置并定位该项目，缺 Linear 项目的 issue 只给出文字说明（需在 Linear 设置）；最后才是没有任何项目目录。告警不占用列表位置。Project 周报页沿用授权与项目目录提示。当前标签、「全部 / 需人工处理」筛选与页码保存在插件级状态里，切到周报或打开原会话再回来时保持。
- **添加 Issue / 添加工作区**：页头设置图标左侧的「+」菜单，两个模态对话框，只在用户点击确认后执行，不作为 agent 工具暴露（`lib/creation.js`，接口 `createMeta` / `createIssue` / `addWorkspace`）。
  - 添加 Issue：选团队、Linear 项目（必选，没有项目的 issue 不会被处理）、标题、正文与标签；assignee 固定为插件确认的本人账号，delegate 固定为应用 dsh，没有确认本人账号或应用未授权时拒绝。
  - 添加工作区：选已有 Linear 项目（已绑定的置灰）或新建项目，选 DSH 已打开的工作区或新建目录。项目没有本地工作区（新建项目或未绑定）时，默认新建 `~/workbench/<项目名>` 同名目录（主目录内缺失的上级目录一并创建；主目录之外只创建最后一级）；添加 Issue 选到未绑定项目时，也会先创建并绑定该目录，失败则不创建 issue。添加 Issue 可同时新建标签（同名不区分大小写则复用）。Linear 没有该项目（按名称不区分大小写匹配）时创建；本机目录不存在时只创建最后一级（上级必须存在）并加入 DSH 工作区列表；提交前列出将发生的动作。已绑定其他目录的项目拒绝，不静默覆盖；Linear 创建不可逆，之后的本机步骤失败时项目保留，重试按名称复用，不重复创建。
  - 周报行开关：「Project 周报」每行可单独开关该项目的自动周报（默认开；`setWeeklyProject`，存 `weekly.projectSwitch`），图标在操作列。关闭后不自动生成，「立即生成」仍可手动；重新开启时，开启前已过的发布时刻不补发。
- **广告位**：左侧栏「Linear 委托」页内容末尾（两个业务标签下都在列表之后，placement `linear-page`）放 Workbench 广告位（可选服务 `workbenchAds.AdSlot`，Linear FDE-8）；数据首次读到前不显示，DSH 设置与插件配置里的设置页不显示。Workbench 没有提供服务或没有可显示的内容时什么都不显示。
- **原生设置**：DSH「插件 → Workbench」详情，点「Linear 委托」组件的「配置」。应用授权、本人账号、项目工作区映射、模型、状态流转和自动合并策略使用原有共享状态与 authenticated endpoint 保存，不通过通用 Config 或草稿存储秘密。标题与面包屑由 DSH 负责。原生配置摘要只说明配置范围，不显示账号或路径。兼容旧独立安装的 `@dsh-local/linear-agent#linear-agent` 与聚合安装的 `@dsh-local/workbench#linear-agent` 行键，原始行 id 与存储键不变。
- **设置导航**：使用可选的公开 `pluginNavigation.openBundle('@dsh-local/workbench')`，打开 Workbench 详情后由用户点击 Linear 组件「配置」；不假定公开接口支持直接打开行页。旧独立安装仍在其原生包详情提供配置控件；未装 Workbench 时可从 DSH 插件列表手动打开独立包详情。无导航权限时保留任务功能并显示如何打开设置的提示，不增加硬注入依赖。
- **禁用与恢复**：关闭 Linear 组件后，DSH 会卸载它的 Host 及 Client，因此此组件自己的自定义设置控件与接口也会消失；并不保证禁用时可直接编辑。先用 DSH 原生组件开关重新启用，设置控件恢复，原存储与凭据保持不变。
- **控件与列表**：沿用原有暗色 token、键盘选择器、tag 输入、未保存/放弃修改及二次确认；布尔设置项（自动合并）用共享 ui-kit 的 `wb-switch` 开关；设置表单正文最大 760。任务每页最多 20 个，切页不请求、刷新保持页码；需关注的优先，其余按最近变动倒序，他人负责的置灰在最后。完成后 7 天内没有变动的任务不显示，Host 记录保留。

## 闲置对话自动归档

- 只归档本插件明确创建的 Issue、返工复用和项目周报对话，不按标题识别，不删除对话或 Linear 记录。创建后立即记录归属，即使后续模型应用或投递失败也不会遗漏；仅复用的外部对话不因标题或项目相似而纳入。
- 连续 **6 小时没有任何会话事件更新**才有资格归档，包括工具调用和系统事件的最后时间，而非仅最后用户消息。宿主必须明确报告 Agent 空闲、两类消息队列为空，且没有作业、权限等待或其他活动；冷会话、缺少元数据或读取失败时保留，不主动恢复会话读取正文。
- 待投递消息、暂停期间暂存反馈、待人工处理、自动评审、合并中，以及周报撰写／发布中均保留。正常活动轮询或处理进行中也不会归档；没有待办的空闲对话即使仍关联 Issue，也可在满足 6 小时条件后归档，关联关系和历史不删除。
- 本地维护独立于 Linear API、应用授权、模型选择和周报开关：启动 1 分钟后首次检查，之后每 5 分钟检查。组件或 `enabled` 关闭后停止，不在停用后补做归档。归档前重新读取业务状态、事件版本和宿主活动，跨实例锁和成功回执防止重复操作。
- 归属回执保存在 `<root>/_sessions/`，不包含对话正文；维护结果通过 Host 实例的 `archiveMaintenance.status()` 提供检查、归档、跳过、失败和不支持计数。手动恢复已归档对话后，不会因同一成功回执立即再次自动归档。宿主公开归档接口没有原子版本条件，因此最后检查与宿主归档之间仍是保守的 best-effort，不保证与外部并发更新完全原子；不停止任务来强制归档。

## 项目周报

设置页不再有周报区块，也没有全局开关：自动周报默认开，由「Project 周报」每行的图标按项目开关。发布时刻固定为 UTC 周一 00:00（页面不可改）；插件配置 `weeklyReport.weekday` 可改周几，旧版本存下的周几仍沿用，旧的全局「关」不再生效。`validateWeeklySettings` 仍在 `lib/weekly.js` 校验。

- **范围**：只处理「项目目录」里配置了本机工作区的 Linear 项目（页面填写与插件配置 `projects` 合并）。周期固定为 7 天：自动发布取发布时刻之前的一周，「立即生成」取此刻之前的一周；漏发的周不累积进来。材料里的周期按本机时区显示。
- **跨实例周报去重**：在生成汇总／创建周报对话前，以及 AI、模板等每条发布路径写入前，按项目稳定 ID 分页读取远端 Project updates。UTC 自然周为周一 00:00 至下周一 00:00；范围不按作者限制。当前周已有系统范围标记、旧插件固定落款或明确周报标题时跳过，不把普通动态都当周报。分页／游标／响应无效、查询失败或端口缺失时停止生成或发布，不按“无周报”继续。插件发布正文由 Host 添加项目与周标记，调用者不得自带系统标记。
- **去重边界**：本机仍使用发布占位防重复调用；不同机器最后查询与创建之间没有 Linear 原子幂等条件，两个实例同时确认为空仍有竞争窗口，不承诺 exactly-once。旧无标记且无明确周报标题的任意 AI 正文无法可靠识别。远端已有周报记为跳过，不冒称本次新发布；页面显示「本周已有周报，未重复发布」并可打开那条周报，与「本周无变动，未发布」分开（这种跳过发生在读取提交与 issue 之前，不代表本周期没有变动）。
- **变动判定**：git —— 在工作区仓库里 `git -C <cwd> log --since=… --until=… --max-count=501 --format=… HEAD`（参数数组、无 shell、15 秒超时、输出上限 1 MB）有提交；不是 git 仓库或读取失败视为没有 git 变动并记录原因（页面「git：…」）。issue —— 一次低频 GraphQL 查询（不计入每轮 1 个请求）：项目里本周期更新过的 issue（创建 / 完成 / 取消时间与最近 10 条状态历史）、本周期的评论（按所属 issue）、当前进行中的 issue；本周期有新建、状态变化、完成 / 取消或评论的 issue 算变动。两者都没有就跳过，页面显示「本周无变动，未发布」。
- **内容**：插件先确定性地汇总（提交列表与数量、提交信息里提到的 issue、有变动的 issue 与新增 / 完成 / 取消 / 状态变化 / 评论数、进行中数量），再在该项目的工作区开一个专用对话（标题「<项目名> 周报 <日期>」），把汇总与要求（中文、只用汇总里的事实、不编造）送进去；AI 写好后调用 `linear_weekly_report_publish`（参数 `body`、`health`：onTrack 默认 / atRisk / offTrack）以应用 dsh 身份发布 Project update。工具只能发到这个对话对应的项目、只发一次（再次调用、其他对话或被新生成取代的对话调用都会被拒）。宿主不提供会话服务时退回模板直接发布汇总（需要已选好周报或 issue 的模型，见「模型」）。
- **周报内容**：给写作对话的材料除计数与提交外，还有本周期有变动的 issue 的描述与周期内评论摘录、进行中 issue 的描述，以及本周期新建、合并或关闭的 PR（标题与正文摘录）。PR 用 `gh pr list` 在工作区目录读取（参数数组、无 shell、20 秒超时、输出上限 4 MB），只在 `githubCli` 开启时读取；读不到时材料里写明原因，周报照常生成，只有 PR 变动也算有变动。提示词要求按主题总结实际进展、覆盖每个有变动的 issue 和 PR，不逐条罗列，也不拿完成数当结论。摘录总长有界，issue 越多每个摘录越短；提交逐条列出，上限 300 个（此前只列 50 个，超出的只给数量）。
- **调度**：后台每小时检查一次，到了发布时刻一小时内执行（DSH 启动 1 分钟后首次检查；不到期的检查只读本地记录；定时器由 `ctx.effect` 托管，插件配置 `enabled: false` 时不检查），到所选周几与时刻后执行。DSH 当天没开时下次打开后补发一次（多周没开也只补最近一个周期）；第一次检查之前、以及某个项目重新开启之前已经过去的发布时刻不补发。同一周期不重复发布（记录每个项目的周期、Project update id 与链接）。失败 1 小时后重试，同一周期最多 3 次；周报对话 3 小时内没有发布算失败，重试时开新对话。
- **页面**：每个已配置工作区的项目一行：上次发布时间（链接到 Linear 里的 update）、本周期状态（未开启自动发布 / 待发布与发布时间 / 检查中 / 周报撰写中（可打开对话）/ 已发布 / 本周无变动，未发布 / 本周已有周报，未重复发布（可打开那条周报）/ 失败与原因、重试时间），「立即生成」（用户操作，同样受变动判定约束，记在当前周期上，之后同一周期不再自动执行）。

## 只读服务 linearReview（给审核插件）

Host 里用 `ctx.provide('linearReview', …)` 注册的进程内只读服务（`lib/review-feed.js`）：审核插件定时扫描「待负责人处理的 Human Review issue」。不经 Remote / 网关暴露，不返回任何令牌；插件停用时随 `ctx.effect` 清理注销。

```js
const feed = ctx.get('linearReview')            // 服务缺失（旧版 / 未装 / 已停用）时为 undefined，调用方按「不可用」跳过
await feed.listHumanReview({ signal, fresh: true }) // fresh 绕过缓存，供状态撤销/审批边界使用；signal 可选
// → { ok: true, issues: [{ identifier: 'A4A-2195', title, url, state: 'Human Review', updatedAt: ISO, projectName: string|null, projectPath: string|null, assigneeName: string|null }], fetchedAt: ISO, fresh: boolean, complete: boolean }
// → { ok: false, code: 'not-configured' | 'unauthorized' | 'unavailable', message }
```

- **范围**：本机负责人（「本人账号」已确认的身份）名下、状态名为 Human Review（不区分大小写）、状态类型不是 completed / canceled 的 issue，按更新时间新的在前。用已确认本机负责人的个人 API key 发只读 GraphQL 查询（不依赖应用令牌） `issues(filter: {assignee.id = 负责人, state.name eqIgnoreCase "Human Review", state.type nin [completed, canceled]})`，每页 50 条、最多 10 页，只取标识、标题、链接、更新时间、状态、项目名、负责人名；服务再按同一条件复核一遍结果。不新增令牌存储，不写 Linear。
- **projectPath**：该 issue 的 Linear 项目对应的本机目录（绝对路径），没有项目或项目没配置目录为 `null`。解析与委托流程一致——`resolveProjectCwd(issue, mergeProjects(config.projects, state.projects))`：映射的键是项目 id 或项目名（名称不区分大小写，id 优先），页面保存的映射（`state.json` 的 `projects`）覆盖插件配置的 `projects`，值必须是绝对路径。审核插件用它决定审核单登记到哪个工作区。它只在进程内服务的返回值里：不写入状态文件、日志或其它对外字段；映射读取失败时一律为 `null`，不影响清单。
- **错误**（都不抛异常，消息不含令牌）：`not-configured`——没有确认本机负责人或个人 key 不可用；`unauthorized`——个人 key 被拒绝、负责人已标失效或没有权限；`unavailable`——网络、限流、接口异常、调用方中止。
- **缓存与完整性**：完整成功结果缓存 60 秒（同一负责人），普通并发调用共用一次请求；失败与分页不完整不缓存。`fresh: true` 强制新读取，不加入此前已开始的普通请求；新鲜请求并发可合并，较旧响应不能覆盖较新缓存。返回的 `fresh` 表示本次是否实际取数（缓存命中为 false）；`complete` 只有明确读到分页终点才为 true。分页缺字段、游标停滞、达到上限时为 false，不可据此撤销缺项申请。缓存里只有 Linear 返回的 issue（含项目 id 与名称），`projectPath` 在每次调用时按当时的映射重新解析，所以在页面改了项目目录后下一次调用就生效，无需等缓存过期。授权与负责人状态每次调用都先本地检查，缓存不会遮蔽「清除授权」之类的配置变化。请求超时沿用 Linear 请求的 20 秒。
- 该查询不计入委托每轮 1 个请求，使用个人 key 的只读查询额度。

## 配置（cordis.patch.yml）

| 字段 | 默认 | 说明 |
|---|---|---|
| `intervalSeconds` | 30 | 获取间隔（秒，最少 30） |
| `scopes` | `[read, write, app:assignable]` | 换取令牌时申请的权限 |
| `projects` | `{}` | Linear 项目 id 或名称 → 本机工作目录（绝对路径）；页面选择的优先 |
| `workflow.transitions` | 见上表 | 事件 → 状态名（默认值，首次解析成 id 后以页面为准） |
| `workflow.activeStates` / `pausedStates` / `terminalStates` | 见上文 | 状态分类（默认值） |
| `autoMerge` | true | Merging 阶段插件自动合并 PR |
| `mergeMethod` | squash | `squash` / `merge` / `rebase` |
| `mergeBaseBranches` | `[develop]` | 允许自动合并的目标分支 |
| `maxContinuations` | 2 | 对话空闲时最多续跑次数（0 表示不续跑） |
| `githubCli` | true | 用 gh 只读查询 PR / 提交、合并 PR |
| `excludeLabels` | `[symphony]` | 带这些标签的 issue 不处理（由 Symphony 处理） |
| `workpadHeading` | `## Codex Workpad` | Workpad 评论的标题行 |
| `machineLabel` | 空 | 认领留言里显示的本机名称 |
| `weeklyReport` | `{enabled: false, weekday: 1}` | 项目周报默认设置（页面保存的优先），见「项目周报」 |
| `root` | `$DSH_HOME/linear-agent` | 映射、获取状态、状态流转配置与周报记录的目录 |
| `enabled` | true | false 时不做后台获取 |

旧的 `activeStates`、`terminalStates`、`inProgressStateName`、`humanReviewStateName`、`autoReviewStateName`、`reviewReturnStateName`、`doneStateName` 仍可读，映射到对应事件或分类。

## 加载

通过 Workbench 聚合包加载，在 DSH「插件 → Workbench」详情管理组件开关（见仓库根目录 `INSTALL.md`）。改动 Host 代码或清单后运行：

```bash
node plugins/workbench/bootstrap.mjs --reload linear-agent
```

（或重启 DSH）。

## 开发

```bash
npm run check     # 清单、语法、client.js 不含凭据
npm test          # 有状态 mock Linear、端口、模型设置（存储、校验、应用）与客户端配置 slot 回归
npm run build     # 由 src/client.src.js（行首的 INCLUDE 把 src/*.js 片段贴进同一个工厂）与 lib/view-model.js 等生成 client.js
NODE_PATH=<含 react 与 react-dom 的目录> npm run smoke   # 页面服务端渲染冒烟（可选）
```

`lib/linear-api.js` 是真实 Linear provider；`test/mock-linear.mjs` 是同一端口的有状态 mock（授权失效、不可达、限流与额度、分页、新评论、delegate / assignee / 标签 / 阻塞关系变化、个人 key）。协调器不区分两者。
