# @dsh-local/review

审核插件（Linear A4A-2195）：普通业务审核单有两种来源，进同一个列表——AI 完成任务后用 `review_submit` 提交，或审核插件自己定时扫描工作区发现需要审核的对象后创建。用户在面板通过或驳回；通过后插件通知对话，由 AI 执行 commit、push、PR 合并、任务标记等原操作并回报结果。驳回带意见，返工后向同一审核单提交新一轮。需求与设计决定见 Linear A4A-2195（插件）与 A4A-2175（并入的八插件任务）。

插件不重写 commit、push、合并等操作，也不拦截现有的 git 操作；门禁是流程：AI 通过工具提交，通过后才执行。运行时 skill `review` 向 AI 说明这个流程。

## Linear 委托会话提示隔离

同步 `PromptSection.text` 仅在 `linearSessionOrigin.promptReady === true` 且 `ownsSessionForPrompt` 严格返回 true 时隐藏审核提示。未初始化、失败、未知或卸载均保持普通提示，不按标题推断。此快照只是展示投影：仅恢复时和本进程成功创建后更新，不即时反映外部磁盘改删，不作为权限或工具授权证据。所有审核工具继续每次异步读取真实 ledger，注册准入与执行分别校验；原生权限、问题和学习通道不变。

## 风险门阀（A4A-2225）

Host 使用 low / medium / high / critical 四级风险，默认高风险及以上人工。AI门阀只可自动通过：严格JSON为 {decision:approved|manual,comment}。approved且Host授权/CAS/规则版本均满足才记录ai_approved（AI通过）；人工批准记录approved（通过），decision历史仍approved并保留by/authority，两态都等待执行后回报。历史system+approved保留原授权兼容，不迁移。交易、生产、破坏性和原生权限仍人工，不能由模型或学习补充降级。

其余情况（manual、未配置、模型异常/超时/格式不合法、无法核实自动授权）保持pending并交人工，reviewAssignment=human、gateState=manual，恢复原有面板通过/驳回及独立返工选择、计数和提示。AI不写rejected、不发返工；旧rejected/startAi输出非法转人工，不无限自动重试。相同内容、策略、模型与有效规则快照下人工接管稳定；内容/策略/模型/指令变化才可重新评估，旧在途结果不能覆盖人工决定。Host不足不能把AI approved强转system rejected。

自动批准记录policyRevision/threshold/风险与来源/内容版本/规则版本，不是用户点击。人工仍经owner鉴权、版本校验决定，插件不执行原操作。两批准态通过既有通知链执行且冻结范围、不能二次决定/重复通知；executed不可重放，execution_failed保留失败历史。只读核验不需审核；有界进度与关闭任务权限不混淆。

gate、reviewer、describer 的直接 LLM 调用共用每个 ReviewBoard 一个 FIFO pool，默认 3，上限设置 1–16，最多排队 64；降限不杀活跃调用，取消排队立即移除，忽略 abort 的活跃模型保留许可直到真实完成，避免虚假并发空位。插件关闭取消排队并阻止迟到 gate 授权。会话创建只选择模型并委托宿主 agent；不属于本插件直接 LLM pool，不能把该并发设置称为宿主所有会话的全局并发上限。

## 用户可编辑的审核规则 skill

插件随包提供 review-policy，注册到 DSH 技能目录；它与供开发 agent 使用的 review 流程说明不同。用户可在 DSH 技能管理中创建同名用户版本，或编辑用户技能路径 ~/.dsh/skills/review-policy/SKILL.md（DSH_HOME 自定义时跟随该根目录）。默认资源位于本包 skills/review-policy/SKILL.md，升级不会复制或覆盖用户版本。

申请描述生成、初审和风险门阀每次调用都读取公开技能注册表选出的有效规则；无注册表的兼容环境只读取标准用户路径／随包默认文件。用户可指导申请格式、风险判断和低于阈值的批复建议，但不能用文本改变 Host 阈值、权限、owner、结构契约、执行或 CAS。规则正文、来源和 SHA256 版本进入调用审计；模型处理的数据不能要求改技能或绕过规则。

规则修改在下一次调用生效。自动授权前再次读取有效规则并在最终变更点核对文件指纹，旧规则模型结果不能继续批复；没有可核对文件的虚拟 provider 可提供模型建议，但不能自动授权。用户规则损坏、不可读或超过 64 KiB 时保留待人工，不静默回退旧许可。原生归档和其他非模型确定性检查不受技能文本支配。

### 结构化审核操作手册

随包 skill 按角色、上下文、动作证据、裁决、AI 返工与归档分层；配套 references/tool-workflows.md、references/lifecycle.md 与 evals/cases.json。初审/门阀是无工具循环的文本调用，不会因为 skill 写了工具名就获得工具能力；调查和执行由具备实际工具的会话及宿主适配器负责。驳回不自动代表启动返工：已有结构化字段漏投影、扫描开发草稿、重复/过时对象、等待人工选择和已在途处理默认不启动；真实可修、已委派且输入/权限齐备的问题才考虑返工。

skills/review-policy/scripts/audit-reviews.mjs 是显式输入的离线只读快照审计工具：`node skills/review-policy/scripts/audit-reviews.mjs <snapshot.json>`。接受含 rounds 的 review_get 快照或原始记录数组，统计状态、历史返工和会话引用；旧工具遗漏 notify 时标 partial/missingFields，历史差异只覆盖工具实际返回的最后轮 evidence，不联网、不执行动作、不写记录，也不作最终归档资格判定。缺少历史 startAi 时保留 unknown；原始来源与插件 created 登记区分，execution_failed 继续保护。

## 人工与失败样本的任务结束学习

每次人工通过/驳回及随决定提交的意见/补充输入、执行失败与巡检处理失败按工作区/申请/轮次/事件索引/内容与结果版本生成幂等样本，绑定实际处理session，不存完整业务证据或对话。原会话任务（包括用户手动失败处理）真正结束后，先review_learning_pending，再review_learning_complete显式声明task_completed=true、稳定task_id及逐样本根因、lesson或no_rule_change_reason和验证摘要。idle/改标题/reportExecution不自动完成任务，不创建学习对话。

样本存于审核root/_learning下独立私密ledger，原子写及工作区锁；lesson只作有界低优先级skill补充，规则版本进入门阀CAS；用户同名skill文件和正文不覆盖；用户规则存在时学习作为单独低优先级参考段交给模型，冲突时用户明确规则优先。文本限长并拦常见秘密/路径，调用方仍需脱敏，不能承诺自动识别所有敏感信息。失败后的成功重试不删除失败样本；无可推广经验记录理由，不编造优化。

仅审核插件明确created=true记录或创建归属ledger证明新建的失败处理会话，标题加【执行失败】；复用的用户原会话及仅回报失败的actor不改名，不凭标题判断；不重复前缀、保留完整原标题，读取标题失败/并发改名/缺能力时跳过并返回有界诊断，不唤醒或恢复Agent。失败仍保护不自动归档，等待用户处理；处理完再在同一对话学习，不以移除标记当完成。

## 闲置处理对话归档

只记录本插件明确新建的对话（包括创建后模型设置或投递失败），以及历史 notify/rework.created=true 的确切记录，不按标题匹配，不收录复用的来源对话。每轮现有维护扫描检查：完整事件元数据最后更新时间连续 30 分钟无变化、当前宿主 Agent 明确 idle 且无排队消息、无活动作业或挂起权限、无关联待审/已批准待执行/执行失败申请时，调用宿主公开归档接口；不删除、不停止正在运行的任务。

只读取 header/revision 与事件的 seq/type/time/surface，不读取消息正文，不用列表里的“最后用户提示时间”替代最后活动时间，不恢复未知冷会话。能力缺失、元数据不完整、没有明确空闲 Agent 或读取失败时保留对话。归档前和宿主活动检查尾部再次核对事件版本、审核状态及领导者身份；成功回执与每对话跨进程锁避免重复归档，失败可在下轮重试。

现有宿主公开 archiveSession 没有原子 expectedRevision 参数，因此这里是可恢复归档的保守 best-effort，不保证最后原生 setState 等待窗口内绝无新事件。不会为补偿竞争擅自取消归档，避免覆盖用户决定。记录位于审核数据根目录 _sessions，维护状态 sources.maintenance.sessions 提供检查、归档、跳过、失败与不支持计数。

### 扫描对象进入门阀

扫描自有 push 的可信上下文绑定工作区 ID、工作树 scope、source key、完整 HEAD、remote 名称、非强制 refspec、branch/upstream/ahead 与 endpoint 指纹；不向浏览器传仓库路径或 endpoint 原文。配置为 ext::、自定义 helper 或不支持 endpoint 的 origin 保留人工；所有读取均只读、不推送、不联网。日志条目可按上限截断，reviewTruncated 明确标记，完整目标身份仍绑定上下文；无法自动通过则保持pending转人工。

每周期权威完整检查后，对原 ID 的 pending scan commit/push、同 key 且 action 完全相同的记录补齐可信上下文；不升级 AI 来源、已批准、已驳回或有决定/执行历史的记录。context 进入内容版本，旧 CAS 不能批准新上下文；升级后锁外进入专用模型门阀，而非仅修改风险显示。失败或 incomplete 观察不会增加可信权限；已有可信上下文若被同 key 新观察证明不完整或 endpoint 不安全，则降级并改变内容版本，旧在途模型结果不能授权。目标动作变化仅使旧证明失效，不偷偷替换动作。扫描来源的 Git 申请只在新鲜扫描同步后进入门阀，不按列表读取或扫描前维护中的旧证明自动批复。旧 gate-runner-unavailable 不会永久缓存：真实 runner 变更增加评估代次，重新核对策略与内容；实际模型风险升高与明确声明不会被 Host fallback 纠偏降掉。执行前仍需按授权快照复核实际 Git 目标，不能把扫描时 endpoint 指纹称为与外部 Git 配置全原子锁定。

## 30 天审核历史保留

复用扫描领导者维护周期，将最后更新严格早于 30 天、状态为 executed / rejected / withdrawn 的已结束申请可恢复归档到审核 root 的 _archive/<workspace>/<id>.json，不硬删除原记录内容。pending、approved、ai_approved、execution_failed 和模型/通知/返工活动仍受保护；有返工或通知会话时，只有宿主明确报告已归档或 idle 才能归档记录，元数据不支持或未知时保留。因此不承诺所有终态一到 30 天必定移动。没有明确有效 updatedAt、未来时间或较新的历史回执均保留。

常规 list 只列活动目录；get(id) 可只读访问归档并返回 archived:true，update 或直接 resubmit 不能重新建立该历史 ID，创建新申请也不重用已归档 ID。转移在工作区跨进程锁内重读完整记录并校验领导身份，拒绝符号链接与目标碰撞；采用独占硬链接后移除活动入口，保留完整原 bytes，异常中断的同 inode 双入口可继续完成。跨文件系统不支持硬链接时保留活动记录并报告失败，不降级硬删除。扫描禁用时不后台运行，无独立 daemon 或模型调用；sources.maintenance.retention 记录检查、保留、归档和失败计数。

### 180 天永久清理

30 天可恢复归档保持不变。已归档且状态为 executed / rejected / withdrawn 的记录，按最后有效更新时间（不是归档日）严格超过 180 天后，沿用活动会话、待处理回执、模型运行及未知元数据保护，再永久移除归档 JSON 正文。pending、approved、ai_approved、execution_failed、同 ID 仍存在活动记录、符号链接、损坏或未来时间记录不会删除。归档和删除可在同一维护周期发生；这不代表按归档日重新计时。

永久删除在工作区锁内重新读取完整归档快照，校验 inode、单链接、活动目录不存在同 ID 和领导身份，然后 unlink 并 fsync 归档目录。不保留申请正文、意见、证据、查询或备份副本。仅保留 _purged/<workspace>/<id> 的零字节 ID 保留标记，防止旧链接因 ID 重用指向另一条申请；删除后的 get(id) 返回 NOT_FOUND。标记先持久化再删除正文，删除失败保留正文并可重试；标记本身冲突或路径不安全时 fail-closed。该永久删除规则与 30 天归档不同，生产加载必须经过覆盖此不可逆范围的独立授权，不能复用仅允许归档的加载审核。

## 执行与返工巡检

领导者维护周期被动检查已批准或已驳回后选择启动 AI 的申请。明确投递失败、会话不存在，或宿主确认 idle 且自决定、投递、最近会话活动的最大时间起超过 30 分钟仍无结果，记为 execution_failed 并附 processingFailure。通知回执缺失仅在决定后 1 分钟、没有本进程在途投递时记 dispatch_missing。运行中、任务/作业活动、原生权限等待、元数据不明或读取失败时保留，不恢复冷会话、不读正文、不执行命令。

失败目的区分 execution / rework：驳回后的返工失败仍是 rejected 决定，没有执行授权；可原 ID 重新提交新轮。重试通知依最新决定分别投递原批准动作或返工说明，成功后恢复对应监控状态，保留失败历史。明确新 Git HEAD 范围且原执行会话已确认空闲时，旧授权标记 scope-changed、retryable:false，禁止旧动作重放或成功回报；新范围在原 ID 新轮重新审核，保留旧批准与失败历史。仍忙时不伪造失败、不扩大旧范围。巡检只根据支持的公共 metadata，未知中断类型不会虚构为错误；可在后续 idle 超时识别无回报。

## 处理对话目标与关联

确认浮层和详情消费宿主只读deliveryTarget：存在且未归档显示当前标题，已删除/已归档或无关联显示新对话，未知显示无法确认；预览不提前创建或恢复Agent。实际投递前重新核对存在、归档与工作区，明确失效才新建；未知读取失败保守返回而非重复创建。

原source身份不改，逐轮notify/rework最新兼容视图外追加notifyHistory/reworkHistory。sessionLinks聚合来源/历次处理/执行/失败关系及当前标题、存在/归档状态；创建失败仍保留已新建会话归属。初次投递与重试共用准入保护，不并发新建并双投同一批准动作；成功或已执行动作不重放。

## 审核通知

右下提示保留完整审核卡结构：待审核标题与关闭、正文标题、工作区与类型、完整摘要与动作说明、详情入口和决定按钮；原生权限另保留完整 requestedMode 与本次授权限制。宽度上限 400px，窄屏自适应；高度随内容自然换行，不固定高宽比，也不因输入卡的位置改变卡片宽度。唯一可见 `data-shell-bottom` 存在时卡底贴其 top，否则距窗口底边 20px（兼顾 safe area）。只测量宿主 DOM，尺寸变量仅写自有卡片；正文随窗口高度滚动，不裁成两行摘要。不以避让或贴合对话输入框为约束，优先保持完整内容与舒展比例。

弹层全量读取到的权威列表同一次驱动提示队列、待审计数和当前工作区提示点；关闭提示不减少待审计数。相同 JSON 快照不重新发出 feed 更新，后台读取到相同列表不替换可见内容或重播入场动画；仍保留静默状态轮询以发现外部处理、取消和过期。

### 关闭与驳回的通知退避

关闭按钮或 Escape 仅关闭当前提示，不是后端驳回，不影响待审计数和列表操作。按“工作区 ID + 审核单 ID”累计真实关闭与弹层成功驳回次数：首次冷却 15 分钟，第二次 30 分钟，第三次及以后 60 分钟封顶。冷却期间同一审核单即使内容版本更新也不再弹；到期后只有未消费的新内容版本仍待审才提示最新版本，原关闭版本永不因时间到期自行重弹。

批准、失败提交、迟到/过期回调和自动退出不累计退避；后端终态不会立即清零历史，后续同 ID 新一轮仍遵守已累计退避。冷却只延后通知，不延后或自动执行任何命令。纯队列不持有计时器；界面静默读取成功时（包括列表相同的情况）检查到期，隐藏页恢复后再检查。

沿用原 localStorage key，保存格式升级为 v2：保留 v1 已消费版本，并合并按动作 ID 去重的通知事件；迁移不会虚构旧关闭时间。多窗口读入/合并不减少次数，也不因轮询延长截止时间。收到 storage 事件时先合并并重读，仅当前存储缺少本地已知事件或消费记录时才写回并集，避免无变化时反复写入。localStorage 不提供原子跨窗口 CAS；失效或配额不足时只保证当前页面生命周期内抑制，并显示未持久化提示。不同工作区与不同审核单不互相冷却。实际存储 key 按页面 origin 隔离，当前浏览器同 origin 的窗口共享；不同设备、不同浏览器配置或不同 profile 端口不共享，不能称为 owner 全局免打扰。

## 原生权限申请（A4A-2221）

审核主行通过公开的 `approval/request` 中间件接管当前宿主进程的原挂起申请。通道就绪并暴露响应能力后，不再调用下游原生提示入口，因此不创建第二个无法公开撤销的授权框；返回 allowed-once/rejected/cancelled 是结算同一次 DSH 原请求，不重放命令、不发执行/返工 followup、不创建执行会话，也不改变永久权限。只有响应能力暴露前的通道不可用才交还原生入口一次；暴露后的打开失败、超时或卸载必须关闭失败，不能转交造成双持有。已由旧版本打开的原生框不通过私有 gateway 或修改借用 signal 撤销，本实现不声称能回溯删除旧框。

- 原生申请以 `type: permission`、`source.kind: native` 投影到相同列表、详情和待审计数，不依赖模型配置、扫描或初审。
- 每次申请生成 16 位随机审核 ID；内容版本绑定宿主实例、原生申请 ID、会话、工作区、调用、权限范围和有效期。决定必须传展示时的 `expectedRevision`，不能复用已处理、取消、过期的申请。
- 面板决定仍由已认证 Remote owner 发起；普通 Remote 入参不能自称 Linear 负责人。进程内 `ctx.get('reviewPermissions')` 提供 `list({sessionId})`、`subscribe(listener)` 与 `respond({id,sessionId,expectedRevision,decision,evidence})`，不注册 AI 响应工具。
- Linear 适配器负责执行前重新读取 issue、负责人、评论并确认真实负责人；传入 `evidence` 必须含 `authority: linear-owner`、`issueId/commentId/authorId/assigneeId/verifiedAt/sessionId/requestId/expectedRevision/decision`，作者须等于负责人，证据至多 60 秒，申请、会话、版本与决定必须逐项匹配。该进程内协作并非对任意插件进程代码的安全隔离。
- `nativePermission.state` 区分 `pending/settling/approved/rejected/cancelled/expired/unavailable/response_unknown`。原生批准表示授权，不代表操作执行成功；拒绝不会启动返工。缺回执、矛盾回执或响应异常为未知终态，不自动重试。关闭审核提示仅隐藏当前版本，既不拒绝也不取消原生申请。
- 适配器使用 15 分钟应用级有效期；这不是宿主内建的权限 TTL。到期返回取消并以 `expired` 记录。原生 abort、失效 agent、策略不再为 ask、插件卸载均不能获得授权；原生入口不可用不抢先否定仍可用的审核通道。
- live resolver、pending 与本次宿主寿命内的终态审计只保存在内存，不写入普通审核 JSON。重启后不恢复旧响应能力，旧 ID 不能继续批准；本实现不承诺跨重启的完整权限历史或跨进程同步原生请求。普通业务审核仍按下节持久化。

## 原生用户问题与选项（A4A-2239）

通过公开 `user-questions/request` 单一接管受支持的通用阻塞问题，按原始问题 ID/选项标签展示单选、多选、其他文字及跳过；回答原 `{answers:[{id,selected,custom?}]}`，不是通过/驳回。只有已认证 owner 可通过 answerQuestion Remote 提交绑定工作区/会话/内容版本的完整批次，不注册 AI 代答工具。回答后状态 answered；取消/过期/未知不冒充回答成功。不调用 ask 重放、不新建处理会话、不 steer 答案到其他会话。

含 wait（包括无限等待的 timed 工具路径）或特殊 intent 的请求保守交给原生机制，暂不接管这些独立语义。公开 single-owner answerer 就绪后不创建第二个原生问题框；接管前不支持/未就绪可 next 一次，暴露 responder 后失败不再 fallback。取消错误按 UserQuestionError/ASK_ABORTED 公共 wire 合同返回。权限与问题响应能力仅存内存，重载/重启不恢复旧能力；等待期间工作区移动、agent替换、版本过期均使旧答复失效。

## 任务停止边界的学习检查

公开 agent/turn-stopping 是已等待的回合停止边界；钩子只读本会话待学习metadata，等待已启动的原生样本写入后检查，再用同一 agent.steer 提醒：原任务实际结束才调用学习工具，未结束不得伪造完成。子会话同样适用，不依赖被抑制的普通提交指导。相同工作区/会话/样本指纹在当前模块进程内最多提醒一次，异常投递也不无限重试；去重缓存上限4096，模块彻底重新加载或进程重启后可能再次提醒。

停止边界在助手流文本已经显示之后，不是 before-final-token，也不证明业务任务结束；钩子不直接调用学习完成、不生成经验、不执行/重放/归档或新建会话。审批通知和执行回执同时带明确学习义务与pending metadata，避免只回报执行就忘记复盘。原生自由文字答案只保存事件hash与回答数量等metadata，学习上下文不复制原问题/selected/custom，经验须由原对话人工处理完成后提炼。

学习工具先按注册wire合同校验，缺字段/错误类型/未知别名在读取service、扫描审核或写入账本前返回INVALID，并指出task_id、results[i].sample_key等具体字段路径；错误不回显传入原文或任意属性名。pending附completionContract，明确sampleKey映射为sample_key、task_id必填、lesson与no_rule_change_reason恰选一项。严格拒绝samples/items/sampleResults、sampleKey/generalized_lesson等猜测别名，不自动纠正身份或代声明任务完成。该参数错误与Web认证或原业务执行失败分别诊断，不相互归因。

## 审核列表组合筛选（A4A-2240）

保留状态页签、类型及工作区筛选，补关键词/来源/风险的AND组合与清除。仅搜索列表已授权可见标题、概要和类型，不读取隐藏证据/action；计数遵守全部查询维度但不受当前状态页签限制。权限/问题独立类别，AI通过/人工通过/已回答独立状态。进入详情返回和轮询保留条件，下一张待办也遵守完整条件；会话scope固定工作区，清除不解除scope。无匹配显示简短结果提示，不将筛选无结果当成全部任务已处理。

## 审核存储锁恢复

工作区写锁记录持有进程、主机、进程实例与随机令牌。只有同主机持有进程被系统明确判定不存在时才将旧锁隔离保留并重新获取；活跃进程、权限不明、远端主机、损坏元数据和旧空锁不按时间自动抢占。释放前核对令牌与目录身份，不删除已被替换的锁。短期元数据互斥目录异常遗留时同样保守停止，需单独诊断恢复。

## 审核单

存放在 `~/.dsh/review/<工作区 id>/<审核单 id>.json`（`$DSH_HOME` 优先；行配置 `root` 可改为绝对路径），与源码位置无关。ID 为 16 位小写随机字符（数字与字母），新建时独占创建，碰撞则重新生成。

| 字段 | 说明 |
|---|---|
| `type` | `commit`、`push`、`sync`（分支同步，只由定时扫描创建）、`pr_merge`、`issue_mark`（issue 勾选与状态）、`task_mark`（任务看板）、`confirmation`（对话中的权限/方案/状态确认）、`other`（其他，以上都不适用；需写明动作） |
| `content`（每轮） | 审核内容（Markdown，上限 4000 字符）：写明具体要审核的对象与范围（「develop 上 3 个未推送提交：abc1234 …」「PR #12 的合并」），要具体可核对，不能只写「请审核」。推荐三段式：`## 总结`（一句总述 + 至多 3 条要点）、`## 详细`（每个文件一行）、`## 风险`（0–3 条），格式见下「审核内容格式与渲染」；没有标题的纯文本（旧单）照常显示。旧审核单没有时按空处理，不迁移 |
| `origin`（每轮） | 来源：`{ kind: 'ai' \| 'scan', reason, conversation?: { sessionId, title \| null }, workspace: { id, title }, related?: [{ kind: 'commit'\|'branch'\|'pr'\|'issue', label, url? }], at }`。`reason` 是为什么需要审核（一句话）、`related` 是相关对象，由 AI 提供；`conversation`（对话 id 来自调用身份，标题从会话服务读，读不到为 null）、`workspace`、`at` 由插件填写，AI 无法伪造。扫描单没有 `conversation`，`reason` 写明扫描的工作区与扫描时间 |
| `source` | `{ kind: 'ai' \| 'scan', sessionId, key? }`：`ai` 带第一次提交的会话；`scan` 没有来源对话，`key` 是被扫描对象的稳定标识（去重与撤销用）。没有 `kind` 的旧文件按 `ai` 显示 |
| `status` | `pending` 待审、`ai_approved` AI通过、`approved` 人工通过、`rejected` 驳回、`executed` 已执行、`execution_failed` 执行失败、`withdrawn` 已撤销（系统） |
| `rounds[]` | 每轮：提交内容（摘要、证据）、待执行动作、风险、初审意见、用户决定（含意见）、执行结果、返工记录、通过通知记录（`notify`） |

待执行动作是结构化描述：`{ description, argv?: string[], cwd?, params? }`，参数数组不经 shell；`confirmation` 可以没有动作，其余类型（含 `other`）必须写明动作。

状态流转：`pending` → `ai_approved`（仅自动通过）/ `approved`（人工通过）/ `rejected`（人工驳回）/ `withdrawn`；两种通过态 → `executed` / `execution_failed`（通过后不能再驳回：通过会立刻启动处理对话，再驳回会和正在执行的对话冲突）；`execution_failed` 可再次回报；`executed` 不能再回报（避免重复执行）。**`rejected` 是终态，直到 AI 经 `review_submit`（带 `review_id`）提交新一轮回到 `pending`（轮次加一，历史保留）**：用户不能再通过或再次驳回已驳回的单，服务端会拒绝（`CONFLICT`），面板也不显示按钮；`withdrawn`、`executed`、`execution_failed` 同样没有决定按钮，两种通过态都不再显示决定控件。

`withdrawn` 是终态，只由扫描在「对象已消失而单子仍待审」时设置：在该轮追加一条系统决定（`decision: 'withdrawn'`，`by.kind: 'system'`，意见「对象已变化，自动撤销」）。它不是驳回：不触发返工，用户不能再通过或驳回，AI 不能重新提交或回报。选用新增终态而不是复用 `rejected` + 系统决定，是因为 `rejected` 允许 AI 重新提交与用户改判，会让「系统撤销」被误当成可返工的驳回，状态机要多处特判。

## AI 工具

| 工具 | 作用 |
|---|---|
| `review_submit` | 提交审核单；`content`（审核内容）与 `reason`（为什么需要审核）必填，缺失、空白或没有信息量会被拒绝并给出明确错误，可选 `related`；带 `review_id`（被驳回的）则提交新一轮，新一轮同样要显式传 `content` 与 `reason` |
| `review_get` | 读取审核单，`next` 字段给出下一步 |
| `review_list` | 按状态、类型列出 |
| `review_report_execution` | 两种通过态执行后回报成功/失败，失败等待用户手动处理，不自动重放 |
| `review_learning_pending` | 读取原会话人工/失败待复盘样本，不代表任务结束 |
| `review_learning_complete` | 显式任务结束后按样本完成根因与经验/不改规则理由，形成独立skill补充 |

没有通过/驳回工具：只有经 Remote 认证的面板用户可以决定。工具默认作用于当前会话所属工作区，也可传 `workspace_id`。

## 提示 AI 提交审核

Host 行向系统提示注册一段 `plugin:review`（`ctx.systemPrompt.section`，所有非子会话都会带，几行文字、给出工具名）：下面这些动作必须先 `review_submit` 并等用户在面板决定，通过后才执行并 `review_report_execution`——默认类型 `push`、`pr_merge`、`issue_mark`、`task_mark`，以及 AI 判断为交易、生产部署、破坏性的操作（声明 `risk_tags`）。`commit` 默认不强制，行配置可加。段落写明「没有 `review_submit` 工具时跳过本规则、照常工作」，所以工具缺失不会让 AI 卡住。`guidance: { enabled: false }` 关闭整段。没有 `systemPrompt` 服务时其余功能照常。运行时 skill `review` 说明完整流程。

## 通过 / 驳回后启动对话

AI自动通过或人工通过后按既有通知设置投递；人工驳回仅在选择启动处理时投递，不因AI未通过开返工。**投递无论成败，结果都记进该轮**（`notify` / `rework`，包含对话 id、标题、失败时的错误码），不会是空：

- **通过**：投递一条用户消息——审核单 id、标题、审核内容、来源与触发原因、提交说明、用户通过时写的意见、已批准的动作与参数数组（高风险的会注明）、「执行后调用 review_report_execution」。AI 来源投递到来源对话，来源对话不存在才新开；扫描来源没有来源对话，在该工作区新开对话（标题含审核单 id；插件新开的对话标题都以【审核】开头，已带前缀的不重复添加），同一审核单之后再通知复用它。
- **驳回**（意见可留空）：默认启动处理对话，AI 来源回原对话（不存在才新开），扫描来源新开对话；消息带驳回意见、审核内容与来源。扫描来源的消息还会说明「这是扫描发现的对象，驳回表示暂不处理；若无需改动请回复确认，不要重复提交；确有修改才用 review_submit(review_id=…) 提交新一轮」。驳回时可勾选「不要启动 AI 处理」，只记录意见（`rework: 'none'`）。
- 对话已不存在、投递失败、宿主没有会话服务：不撤销通过或驳回，错误码记入该轮，详情页「审核记录」节点显示失败原因与「重试通知」按钮（`retryNotify`，owner，写操作）。重试**幂等**：该轮已经成功投递就不再投递；选择了「不启动 AI 处理」的驳回不能用它启动。
- 详情页在时间线节点和侧栏显示「处理对话」链接，点击经宿主的 `uiWorkspace.openSession` 在 DSH 里打开；`getReview` 带每个相关对话是否还存在（`sessions`，经 `sessionController.resolveAgent` 判断，与投递时相同），不存在显示灰色「对话已不存在」。
- 行配置 `notifyOnApprove: false` 关闭通过后的通知。
- 详情页“下一个待审”保留当前阅读顺序，并追加打开页面后新到的申请；决定后立即重读，可见页面每 10 秒同步最新状态，已被其他页面处理的跳过。没有下一项时留在当前详情，不再显示底部“返回列表”或自动返回，返回列表只使用左上角返回。

**历史上「通过后没有通知」的根因**：web 的 `dsh --profile web` 在 15:02 启动，而通知代码（commit 5ae05c26d）在 15:16 才提交；最初的审核插件版本（12:28，74388571f）里没有任何 `notify` 代码。Host 侧的 `lib/` 只在进程启动（或 `bootstrap --reload`）时加载，所以那个进程跑的是旧版 `decide`，通过后既不通知也不写失败记录；client.js 是按请求读取的，新面板与旧 Host 并存。不是行配置覆盖，也没有被吞掉的异常（`notifyOnApprove` 在任何配置里都没被设为 false）。更新 Host 代码后需要重载聚合包或重启。

## 统一对象生命周期

工作区主目录的 push 审核由 AI 提交与扫描共用一个稳定槽位；工作树继续保留独立槽位。最早的现有 ID 作为 canonical，历史重复 pending 先将最新 submittedAt 范围迁入 canonical 并改变内容版本，再标记 superseded 系统撤销，保留原文件及历史。拒绝后的新范围追加轮次；已批准范围不被新提交或扫描扩大，执行历史不被改写。来源变更与旧动作会写入可展开的 evidence，旧内容版本不能批准新范围；具有 scopeChange 或 issueVersion 的受管修订单必须传 expectedRevision，旧客户端省略版本会被拒绝。

所有持久写入及槽位选主共用跨进程工作区锁；锁内重读并做 CAS。扫描基于旧快照的撤销/修订另核对 observed revision 与 status，不匹配则留待下次扫描。进程异常留下的锁最多等待 5 秒后 fail-closed，不自动盗取。

Human Review 的列表、详情、决定边界通过只读 fresh 完整快照校验：离开 Human Review 的未决定对象撤销；仍在 Human Review 但验收内容更新时原 ID 修订、CAS 失效，已批准对象不扩展。明确 params.issue / 扫描 key 是主对象，related issue 只是上下文，不能用来保活失效目标或撤销普通 push。fresh/complete 不足时不推断消失，决定需状态验证的 issue 则拒绝；原生 permission 详情和决定不等待无关 Linear 网络。同步依赖下一次读取/扫描与上游响应，不承诺所有实例瞬时同步。

### 扫描周期的全量本地维护（A4A-2224）

扫描领导者按独立维护周期枚举所有已登记工作区的现存审核单，不依赖用户打开列表、模型设置就绪或 git 成功。正常发现新对象前后各维护一次；模型阻塞时仍按扫描间隔执行本地维护。scan.enabled=false 不后台运行。维护结果位于 sources.maintenance，正常扫描保留 before/after 与合计，未扫描时只更新维护状态，不伪造 scannedAt。

本地维护只处理可证明的条件：AI/scan push 共用既有工作区/工作树槽位；commit 仅明确 action.cwd 为该工作区、argv 为无重定向 git commit 且完整动作、内容、证据、风险均相同才去重。只有描述文字、没有可证明目标的 AI commit 及其他不明对象保留，不按标题猜测。重复 pending 标 superseded 并保留历史；已批准范围不扩大。已有记录顶层 expiresAt/validUntil/deadline 为明确 epoch 毫秒或带时区 ISO 时，仅 pending 到期撤销；没有期限不按创建时间猜 TTL，不读取业务 action.params.deadline，也不声称提交接口已自动附加有效期。

结构不符合支持的 submission/action 契约的 pending 由系统撤销；无法读取或无法确认的记录不删除。LLM concern、网络失败、缺失或 partial 元数据不是不合格或消失证据。外部对象失效仍由既有权威 complete coverage/fresh 状态处理，不在纯维护中猜测。所有持久变更保持工作区跨进程锁、写前领导者校验、内容版本与状态守卫。原生权限仍由当前 live registry 的失效机制负责，无额外 daemon、执行或模型调用。

## 定时扫描

普通业务审核有两种触发：AI 主动提交，和审核功能自己定时扫描；原生权限事件见上节。扫描有四个来源，规则相同（每个对象只有一张申请：状态变化时在原申请上改版本、对象消失自动撤销为 `withdrawn`、驳回过的同版本不再创建、只有领导者进程扫描、一个来源失败不影响其它）：git（未推送提交、未提交改动、分支同步，工作区自己与同一仓库的其他工作树都扫）、未合并 GitHub PR（默认关）、Linear Human Review issue。下面先写 git 的两个基础对象，再写「分支同步与工作树」，最后是新增的两个来源（见「新增来源」）。

`scan.gitChanges` 默认 `false`：新配置及未显式配置该项的旧配置均不创建 commit/push 扫描候选；只有布尔值 `true` 才开启（包括其他工作树）。关闭不会把旧 Git 单当作对象消失，不修订、撤销或补齐其自动批准上下文，也不再生成描述/初审；手工申请不因该开关被撤销。旧单不会因关闭而自动执行或重新投递，已有授权及独立维护的显式过期/重复处理规则不变。分支 sync、PR/Linear 各自开关与交易、生产、破坏性动作的人工权限边界不变。

扫描让审核不依赖 AI 记得提交：每隔 `scan.intervalMinutes`（默认 30 分钟，启动后约 30 秒第一次）遍历 `workspaceRegistry` 里的每个工作区，用只读 git（参数数组、不经 shell、15 秒超时、输出上限 256 KB、`GIT_OPTIONAL_LOCKS=0`、默认不 fetch、不联网（`scan.fetch` 默认关，见下）；上游以本地记录的远程跟踪分支为准，可能比远端旧；整次扫描 2 分钟总超时，一个工作区失败不影响其它）检查：

| 发现 | 创建的审核单 | key |
|---|---|---|
| 领先上游的未推送提交（仅 `scan.gitChanges: true`） | `push`，证据为分支、上游与提交列表（至多 20 条），动作 `git push <remote> HEAD:<上游分支>`（不含工作区路径，不用强制推送） | `push:<HEAD 的 sha>` |
| 未提交改动（仅 `scan.gitChanges: true`） | `commit`，证据为 `git status --short` 摘要（至多 30 行），动作只写明由 AI 检查改动并提交（不预设提交信息，没有 argv） | `commit:<状态行集合的哈希>`（只受文件集合与状态影响，同一批文件内容继续编辑不换 key） |

非 git 目录、路径不存在、没有上游（仍检查未提交改动）、detached HEAD、git 失败或超时都静默跳过，原因记在扫描状态里（`_scan/state.json`）。

去重、撤销、驳回都由审核单本身承担，不另存「候选」：

- **每个对象（槽位）同时只有一张未结束的申请**。槽位是 key 去掉随状态变化的部分（`lib/scan/keys.js` `slotOf`）：commit / push / sync 按工作区或工作树各一个，PR 每个工作区一个（该工作区所有未合并非草稿 PR 合成一张），issue 按 issue 各一个。对账是纯函数（`lib/scan/reconcile.js` `planSlots`）：
  - 同版本（key 相同）已有申请：不动，所以驳回过的版本不会被反复创建；
  - 槽位里有**待审**的申请而对象变了（新提交、新的改动集合、PR 有新提交、issue 有更新）：在原申请上**改版本**——用新内容替换尚未审核的最新一轮（轮次不变，该轮的 `revision` 加一；没被审核过的旧版本不留），重新描述与初审，不再另建一张；
  - 槽位里的申请已**驳回**而对象又变了：同一张申请追加一轮重新待审（驳回的那一轮保留）；
  - 槽位里的申请已通过、还在处理：不动也不新建，等执行完；已执行、执行失败、已撤销的不占槽位，对象再变化时新建；
  - 同一槽位里多余的待审申请（旧版本留下的重复）撤销为 `withdrawn`（「同一对象已有另一张申请，自动合并撤销」）。
- 对象不在了（已推送、没有需要提交的改动、分支已同步、PR 全部合并或关闭、issue 移出 Human Review）而审核单仍是 `pending` 或 `rejected`：自动取消（`withdrawn`）；已通过但一直没回报执行、或执行失败的申请，闲置 30 分钟后也取消（问题已被处理，不必再等回报或重试；30 分钟是给正在执行的 AI 留出回报时间）；已执行的永远不动。
- **AI 提交的申请**没有绑定扫描对象，靠申请里写明的事实判断（`lib/scan/resolve.js`）：push 类申请（`type: push`，或动作命令是 `git push`）的 `params.commit` / 相关对象里的提交 sha 都已在当前分支的上游里（`git merge-base --is-ancestor`，只读）→ 取消；issue 申请的 `params.issue` / 相关对象里的 issue 编号上一轮扫描还在 Human Review、这一轮不在了（名单记在 `sources.linear.seen`，读取失败时沿用上一轮）→ 取消。待审与已驳回的都处理；认不出 sha 或编号、提交不存在、没有上游、从没在 Human Review 里见过的一律不动，由用户决定。AI 提交 push 或 issue 申请时在 `params` 里写明 `commit` 或 `issue`，申请才会自动取消（`withdrawn`，见上）。只撤销本次确定检查过的类型：git 失败的那一类不算消失；已通过但还没执行的单不动。撤销过的对象以同一 key 重新出现时可再新建。
- 扫描来源的审核单同样走初审（reviewer）：初审现在走宿主 `llm` 服务（不需要对话或父 Agent），所以扫描单也有初审意见；`reviewer.auto: false` 则不初审。
- 通过扫描来源的审核单后新开对话通知，见上节。驳回只记录。

**多个进程只扫一次。** 同一台机器上可能同时跑 web 和 desktop（共享 `~/.dsh`）以及多个实例，扫描只由一个领导者进程做，其它实例只读 `_scan/state.json`：

- 锁文件 `<root>/_scan/leader.lock` 记录 `{ instanceId, pid, host, heartbeatAt, intervalMs }`。获取：先把完整内容写进临时文件再 `link` 成锁（原子独占创建）。
- 持有者每隔「间隔 / 3」刷新心跳，每次动手前先读回确认锁还是自己的（睡眠恢复后被接管就立刻让位）；正常退出（`ctx.effect` 清理）同步删除自己的锁。
- 别的实例可接管：心跳超过 3 个间隔，或同机且持有者 pid 已不存在（崩溃后几秒内接管）。接管先确认锁没变，再 `rename` 原子替换，稍等后读回确认自己是最终持有者，不是就让位。保证：锁文件任何时刻只有一个内容，所有「领导者」每次心跳、每次扫描前都对照它，所以接管竞争最多造成一个心跳周期内的重复扫描（扫描只读，创建审核单前还会再查一次是否已有同 key），之后只剩一个。
- 跟随者每个周期（至多 10 秒）看一次锁，所以领导者退出后很快有人接上。

**页头。** 右上角保留「插件设置」「刷新」两个图标，刷新同时读取列表与请求扫描（扫描时间在最左，宽度不够时隐藏）；插件设置经 `workbenchSettingsNavigation.openComponent('review')` 打开审核组件配置，宿主没有导航时在页头下说明去 DSH 插件列表打开。列表和扫描时间每 10 秒在后台刷新一次（页面不可见时不刷新；刷新不进入加载状态，失败时保留已显示的内容）；待审核为空时显示柔和圆底的盾牌勾图标加一行「没有待审核的项」，其他页签保持空白。

**刷新与扫描。** 点击刷新立即后台读取已有列表，并接受一个扫描请求；接受回执不代表扫描完成。请求用独立 ID 文件保存在 `_scan/requests/`，由领导者处理，跟随实例通过至多约 1 秒的轮询检查请求；请求 ID 精确消费，不清除后来到达的请求。连续点击复用在途工作。页面只在本次操作等待期间每秒读取结果，实际完成、失败、卸载或 120 秒等待上限后停止短轮询；超时仅表示尚未确认完成，可再次刷新，不停止后台扫描。关闭扫描时刷新仍只读列表。自动 10 秒刷新与窗口聚焦读取不会发起扫描。

扫描事实发现与持久化不等待逐张 AI 门阀，也不在手动路径前后重复执行全量维护；新申请先以待审状态出现，模型随后走原共享并发、可信输入与内容版本复核，明确批准后才有执行授权。归档、过期对账与执行巡检按原周期独立单飞运行，不因刷新绕过。`scannedAt` 表示事实发现完成，不是模型及维护全部结束；`timings.discoveryMs` 与维护 `durationMs` 分开记录。`progress` 区分排队、扫描、完成、失败，并保留最近 16 批请求终态回执，避免多窗口结果相互覆盖。停用或领导者变化后禁止迟到写入。

未做：「对话待确认」的扫描。

### 分支同步与工作树（`sync`）

只读、不联网（除非开启 `scan.fetch`），沿用同样的安全约束（参数数组、不经 shell、超时、输出上限、`GIT_OPTIONAL_LOCKS=0`、`-c core.fsmonitor=false`）。**「落后」「上游已删除」都以本地记录的远程跟踪分支为准，也就是按上次 fetch**；审核内容里写明「按上次 fetch（<时间>）」，时间取 `.git/FETCH_HEAD` 的修改时间（没有这个文件写「时间未知」）。

**当前分支**（`git for-each-ref` 一次读出所有本地分支的上游与 ahead/behind）：

| 状态 | 审核单 |
|---|---|
| 只领先 | 仍是 `push` 单（见上） |
| 落后 | `sync`，种类 `behind` |
| 分叉（既领先又落后） | `sync`，种类 `diverged`；此时不再建 `push` 单（直接推送会被拒绝） |
| 没有上游（未发布；仓库有远端才算） | `sync`，种类 `unpublished` |
| 上游已被删除（gone） | `sync`，种类 `gone` |

**其他本地分支**（没有被任何工作树检出的）：每个工作区聚合成**一张** `sync` 单（当前分支的问题也并在这张里），内容逐条列前 5 条，超出写「…另有 N 项」；这里「只领先」也算。已合并到默认分支（`origin/HEAD`，其次 `develop` / `main` / `master`）且没有上游或上游已删除的陈旧分支不算。同一仓库登记了多个工作区时，只有登记顺序里第一个工作区做这个聚合与未登记工作树的扫描，避免重复创建。

**其他工作树**：对每个 git 工作区跑 `git worktree list --porcelain`，其他工作树也扫（未提交改动 → `commit`，领先上游 → `push`，分支同步 → `sync`，一个工作树一张）。跳过 bare、prunable、路径不存在、本身已登记为另一个工作区的（由那个工作区自己扫）；最多 20 个，超出的记为 `limit`。单据登记在**所属工作区**；标题与内容里写工作树**目录名**（「未提交改动（工作树 alpha）：3 项」），key 带范围 `wt-<目录名>`（同名目录加路径哈希前 4 位区分）。**任何字段（审核单、扫描状态）都不出现绝对路径。** 工作树里的 `commit` / `push` 单没有可读的 diff，不走 AI 描述。

**`sync` 单的字段与动作**。`action.params` 只写结构化描述：`{ branch, ahead, behind, kind }`（`kind` 为 `behind` / `diverged` / `unpublished` / `gone` / `ahead`，聚合单为 `many`，另带 `branches` 个数与前 10 项 `items`；工作树里的带 `worktree` 目录名），**没有会改仓库的 argv**。动作说明：落后可快进 → 由 AI 在该工作区 `git pull --ff-only` 并回报；分叉 → AI 先说明分叉与可选做法（合并或变基），按用户通过时写的意见处理，**不自行选择**，不用强制推送；未发布 → 确认后 `git push -u`；gone → 确认应删除还是重新发布。AI 描述对 `sync` 单不启用，保持模板。

**key 与撤销**。key 为 `sync:<范围>:<哈希>`：范围是 `repo`（工作区自己）或 `wt-<目录名>`，哈希取各分支名、种类、本地 sha 与上游 sha；状态一变（又有新提交、已 pull、上游变化）就是新 key，同一张待审单改版本（见上，每个仓库范围只有一张 sync 单）。已同步后自动撤销；驳回过的同 key 不再创建；工作树被删除（清单读取成功且它已不在）时登记在它名下的待审单同样撤销。**检查失败不撤销**：读分支、读工作树清单、工作树内 git 失败或超时，都只在扫描状态里记原因（`notes.sync` / `notes.worktrees` / `worktrees.failed`）。

**行配置 `scan.fetch`（默认 `false`）**。`true` 时每一轮对每个仓库先执行一次 `git fetch --prune --quiet`（同一仓库的多个工作区只 fetch 一次；20 秒超时、`GIT_TERMINAL_PROMPT=0`、子进程环境只有 PATH/HOME 等必要变量，不转发任何令牌）。失败（超时、没网、需要认证）静默记入 `sources.git.fetch`（只记 `timeout` / `fetch-failed`，不记 git 的错误输出），同一仓库**失败后 30 分钟不再试**，不影响扫描继续，也不影响其它仓库。**默认关闭的原因**：fetch 要联网，而且可能触发 git 凭据助手去读系统凭据库（例如 macOS 钥匙串）；仓库规则不允许在未经授权时访问它，所以由用户明确开启。关闭时「落后」只在你或别的工具自己 fetch 之后才看得到。

### 新增来源

**Linear Human Review（`issue_mark`，行配置 `scan.linear`，默认开）**。通过 linear-agent 在 Host 里注册的进程内只读服务 `linearReview`（不经 Remote/网关暴露，不返回任何令牌）取得列表：`ctx.get('linearReview').listHumanReview({ signal })` → `{ ok: true, issues: [{ identifier, title, description, url, state: 'Human Review', updatedAt, projectName, projectPath, assigneeName }], fetchedAt }` 或 `{ ok: false, code: 'not-configured' | 'unauthorized' | 'unavailable', message }`。本插件不读取任何令牌，也没有新存凭据。

- 每个 issue 一张审核单；title「Human Review：A4A-2195 …」，summary 含状态、项目、负责人、链接与更新时间，evidence 为空，动作只写「通过后由 AI 按 issue 的验收项逐项核对并收尾（勾选验收项、改状态），每一项写明依据」，没有会改 Linear 的 argv。
- **key：`issue:<identifier>@<updatedAt 的 UTC 时间戳>`**，例如 `issue:A4A-2195@20261120T071500Z`（秒精度；updatedAt 不可解析时为 `unknown`）。issue 被更新（updatedAt 变化）就是新 key，同一个 issue 的申请在原申请上改版本；updatedAt 没变的驳回过的单不会反复创建。
- **撤销**：调用成功、但该 issue 已不在返回列表里（移出了 Human Review）→ 仍待审的、以及已驳回的申请自动撤销（「对象已变化，自动撤销」）；已通过、还在处理的不动。**调用失败（`ok:false`、抛错、超时）一律不撤销**；服务缺失（旧版或没装）当作「不可用」跳过，不报错，原因记在扫描状态里（`linear-unavailable`；`ok:false` 记 `linear-not-configured` / `linear-unauthorized` / `linear-unavailable`）。
- **登记到哪个工作区**：按 issue 所属 Linear 项目对应的本机目录。服务给每个 issue 一个 `projectPath`（绝对路径或 `null`，由 linear-agent 的「项目 → 本机目录」映射解析：插件配置 `projects` 与页面保存的映射合并，键是项目 id 或项目名），本插件把它与已登记工作区的路径匹配：路径相同的优先；其次包含关系（工作区在项目目录之下，或项目目录在工作区之下），有多个时取工作区路径最长的，同长按工作区顺序；比较前两边都做 `realpath`（解 symlink、去末尾斜杠），目录不存在等失败时退回字符串规范化。匹配不到（issue 没有项目、项目没配置本机目录、目录没登记为工作区、旧版 linear-agent 没给 `projectPath`）退回行配置 `scan.linearWorkspace`，再退回第一个工作区（原来的行为）。审核内容里的「来源」写明是哪个 Linear 项目对应的工作区，或「该项目没有配置本机目录 / 目录没登记为工作区，登记在默认工作区」。`sources.linear` 里记 `mapped`（按项目匹配到的 issue 数）、`fallback`（退回默认工作区的数）与 `unmapped`（没匹配到的项目名，去重、最多 10 个、清洗限长）。`projectPath` 只用来决定归属，不写进审核单、`_scan/state.json` 或 `getScan`，状态里也没有任何路径。
- **去重与撤销**跨所有工作区按 key 判断。已经登记在别的工作区的同 key 待审单不会重复创建，也**不会搬动**：之前因为没有映射登记在默认工作区的旧单保持原状（驳回过的同样不再创建）；issue 再次更新产生新 key 时，也在原来登记的工作区改版本，不搬动。

**未合并 GitHub PR（`pr_merge`，行配置 `scan.githubPrs`，默认关，明确写 `true` 才扫）**。仓库规则不允许在未经授权时访问系统钥匙串，而 gh 的令牌可能存在钥匙串里，所以只在用户开启后才调用 gh，并且只读：对每个 git 工作区在其目录下执行 `gh pr list --state open --author @me --json number,title,url,headRefName,headRefOid,isDraft,reviewDecision,mergeable,statusCheckRollup --limit 20`（参数数组、不经 shell、20 秒超时、输出上限 1 MiB）。不读取、不打印、不保存令牌，也不把任何令牌放进命令行或环境（子进程环境只有 PATH、HOME 等必要变量，不转发 GH_TOKEN / GITHUB_TOKEN；gh 用它自己已登录的凭据）。

- 草稿 PR 不创建。每个 PR 一张审核单：title「合并 PR #12：…」，summary 含仓库、分支、检查结果摘要（通过/失败/进行中）、reviewDecision、可合并状态；动作**不预设合并方式也不写 argv**：`params: { pr, repo, method: '由用户在通过时的意见里指定，默认 squash' }`，通过消息里会带上用户写的意见。
- **key：`pr:all:<哈希>`**，哈希取所有 PR 的 owner/repo、编号与 headRefOid（owner/repo 取自 PR 链接，认不出时用链接摘要）。一个工作区的所有 PR 只有一张申请（标题「合并 N 个 PR：#12、#13」，只有一个 PR 时是「合并 PR #12：标题」，动作参数列出全部）：PR 增减或有新提交时在同一张上改版本；全部合并或关闭后不再出现，申请自动取消。列表被 `--limit 20` 截断（可能不完整）时不撤销；**gh 调用失败不撤销**。
- gh 不可用、未登录、不是 GitHub 仓库、输出不是预期的 JSON：静默跳过，原因 `gh-unavailable` 记在扫描状态里；失败的工作区**至少 30 分钟不再询问 gh**（进程内记忆，不反复重试）。

`_scan/state.json` 与 `getScan` 的返回里带 `sources`：每个来源最近一次的结果（git 的检查/跳过工作区数、扫描的工作树数 `worktrees`、push / commit 的创建、改版本（`revised`）与撤销数、`sync: { created, revised, withdrawn }`、`fetch: { enabled, status, ok, failed, backoff, reason? }`，PR 的开关与跳过原因，Linear 的状态、issue 数与跳过原因），便于排查；面板的「上次扫描」旁不展示细节。`workspaces.<id>` 里每个工作区还记 `worktrees: { listed, checked, failed, skipped: { 原因: 个数 } }`（原因 `bare` / `prunable` / `path-missing` / `other-workspace` / `limit` / `timeout` / `error`）与 `branches: { checked, problems }`，只有计数，不含路径。

### AI 描述与初审（便宜模型）

扫描单（commit、push）先用模板描述创建，用户立刻能看到；随后领导者进程异步让便宜模型读改动，写出具体的审核内容并覆盖该轮的 `content`：模型按 `## 总结` / `## 详细` 两段输出 Markdown（总结 = 1 句总述 ≤ 40 字 + 至多 3 条要点；详细 = 按目录分组、每个文件一行「- `路径`（+增/-删）：做了什么（≤ 40 字）」，至多 12 行，其余合并为「另有 N 个改动未逐项描述：…」），风险（至多 3 条）单独给；描述器（`lib/describer.js` 的 `parseSections` / `renderContent`）再按固定结构整理（去掉其他标题与代码围栏、限制条数与长度、同目录文件相邻），本地检测到的疑似密钥文件提醒排在「## 风险」最前。模板描述（无 AI）用同一结构：`templateContent({ summary, files, more, risks })` 生成「总结一句 + 详细列表」。`evidence` 追加输入范围说明，`round.describer` 记录 `{ status: 'done'|'failed', model, at, error? }`；面板在审核内容下方显示「AI 生成 · 模型名」，失败时保留模板、显示「模板描述」，失败原因放在 title。**同一次调用同时产出初审结论**（verdict + 理由），初审复用它，不再记为「不可用」；初审仍只给意见、不通过不驳回，高风险规则不变。PR 与 issue 单没有 diff 可读，不走 AI 描述（初审照旧）。

- **调用路径：宿主的 `llm` 服务**（`ctx.get('llm').stream({ provider, model, system, messages, … })`，与 dsh-ide-git 的 AI 提交信息相同）。选它而不是 `ctx.subagents.startActivation`，是因为扫描没有调用方 Agent 可作父级（初审一直是「不可用（NO_PARENT）」，工具侧的 subagent 也要求 `exec.agent`），而 `llm.stream` 带显式的 provider/model 时不需要对话或父 Agent；也没有选 claude CLI 兜底，它依赖本机安装与登录。
- 路由：来自「模型设置」（见下）里为「扫描描述」选的 provider / model / 思考等级，**没有默认值，也不会替用户挑一个**。每次调用前先对照宿主当前的模型目录（`checkRoute`），再把 `provider`、`model`、`reasoningEffort`（设置里有等级时）传给 `llm.stream`。没有 `llm` 服务或模型目录、没选模型：静默退回模板，初审照旧记为不可用；所选模型被删除（`model-unavailable`）或等级不再被该模型提供（`effort-unsupported`）：不调用任何模型，描述退回模板，失败码放在描述的 title 里。
- 输入控制（`lib/scan/diff-input.js`）：只读 git，传改动统计加每个文件截断后的 diff（每个文件约 3 KB，总量约 24 KB）；二进制、锁文件、超大文件只给名字；被忽略的文件不在 diff 里；未跟踪文件只给名字；文件名属疑似密钥（`.env`、`*.pem`、`id_rsa`、含 secret/token/credential 的配置文件名等）或 diff 里出现密钥特征（AWS key、私钥块、常见令牌前缀）的文件不传内容，并在描述里提醒「含疑似密钥文件：路径」。diff 在提示词里声明为不可信数据；模型输出只被当作文字写进审核单，不执行任何东西。
- 频率：只在领导者进程里生成；并发 1，每轮扫描最多生成 3 张，其余下一轮；同一张单成功后不再生成；失败 30 分钟后才再试。
- 行配置：`describer: { enabled: true, timeoutSeconds: 60 }`（`enabled: false` 时「扫描描述」不要求设置模型）。

web 实际可用性：只用假端口验证过；真实可用取决于所选模型在宿主里可用。

## 模型设置

审核插件用到模型的三处都**没有隐式默认值**。在 DSH 插件 → Workbench → 审核 的「配置」页，每项可从宿主模型目录中单独选择提供商、模型和思考等级，或开启「跟随全局默认模型」使用 Workbench 当前的默认路由：

| 项 | 用在哪里 |
|---|---|
| 初审意见（`reviewer`） | 审核单提交后读一遍并给意见（结论 `pass`/`concern`/`unknown` 与说明），只给意见，不通过也不驳回；走宿主 `llm` 服务，记录里写 `provider/model` |
| 扫描描述（`describer`） | 扫描发现的 commit / push 单，写具体的审核内容并同时给出初审结论 |
| 处理对话（`session`） | 驳回或通过后**新开**的处理对话用这个模型（只对该会话选择，不改全局默认模型；回到原对话、投递到来源对话时不改它们已有的模型） |

没选齐（`ready` 为假）时审核插件不可用：不扫描（「立即扫描」报未配置）、AI 的 `review_submit` 被拒并提示去设置、系统提示段落不出现；进入审核页面时整个页面换成「请先选择审核使用的模型」，列出缺哪些，按钮经 `workbenchSettingsNavigation.openComponent('review')` 跳到设置页，窗口重新获得焦点时重新检查。

**自定义模型的思考等级**：路由保存为 `{ provider, model, reasoningEffort? }`。选好模型即保存，并预选该模型自己的默认等级（保存为显式的 `reasoningEffort`）；等级选择只列该模型自己提供的等级（来自宿主 `llm.listModels` 的 `reasoning.efforts`），模型没有等级时该选择框禁用且不保存等级。没有 `reasoningEffort` 的旧设置仍然有效，表示「模型默认」，文件格式名 `workbench-review-models@1` 不变。

**跟随全局**：每项只保存 `{ followGlobal: true }`，模型与等级在使用时读取；修改全局模型不必重设审核。全局模型未设置或不再可用时，跟随项不会改用其他模型。请在 Workbench 配置可用的全局默认模型，或在审核设置里关闭跟随并单独选择。

**使用前检查**：初审与扫描描述每次调用 `llm.stream` 前、新开处理对话前，都用 `checkRoute(readModelCatalog(llm), route)` 对照宿主当前的模型目录，不满足就不调用模型、不开对话，也不换别的模型：模型被删除为 `model-unavailable`，等级不再被该模型提供为 `effort-unsupported`，没有模型目录时初审记为不可用、处理对话记为 `model-unavailable`。初审记为「失败」，面板里的失败原因、返工与通知失败记录显示「所选模型已不可用 / 所选思考等级该模型已不提供，请在审核设置里重新选择」，可在改设置后重试。处理对话只对新会话选择该路由（`agent.model.select({ provider, model, reasoningEffort? })`，不用 `sessionController.selectModel`，不改全局默认模型）。

存放：`<审核根目录>/_settings.json`（文件 600、目录 700、原子替换，只含跟随标记或提供商 id、模型 id 与等级，不含凭据；每次读取都读文件，web 与 desktop 立即一致）。Remote：`getModels`（读，含全局路由 `globalRoute`、其可用状态 `globalAvailable` 与模型选项；每个模型带 `reasoning: { efforts, defaultEffort? }` 或 `null`）与 `setModels`（写，仅 owner；接受跟随标记，`null` 清除；自定义模型必须在宿主当前的模型目录里、等级必须是该模型提供的）。

## 右侧栏面板

审核面板也出现在 DSH 右侧栏的「开始」页（与 Git、上下文一样是一张卡片），内容是会话头部「审核」标签用的同一个 `WorkspaceTab`：按右侧栏给的会话 id 取所属工作区，只显示该工作区的审核单。头部标签与全局侧栏入口不变。

- 注册（`client/src/sidebar-seat.js`）：`ctx.inject(['sidebarRightTabs', 'slots'])` 等两个服务都出现后，注册右侧栏类型 `@dsh-local/review/right`（kind `workbench-review`，`keepMounted`）、「开始」页卡片（id `review`、order 33、没有说明文字、图标为侧栏同一个盾牌勾）和 `sidebar.right.pane.tab` 面板（key 同类型 id）。宿主没有 ui-sidebar-right 时什么也不注册，头部标签不受影响；卸载时类型与面板一起释放。
- 每个面板实例有自己的作用域 API 与路由；头部标签与右侧栏同时打开时互不影响。
- 标签状态点的「正在查看」按实例计数（`client/src/viewing-claims.js`）：右侧栏面板一直挂载，只有面板可见（`useTabInfo().tab.visible`）时才算已读，宿主拿不到可见性时不算；一个实例放手不会让另一个失效。
- 版面本来就用容器查询与可收缩宽度，窄侧栏里不出现整页横向滚动；右侧栏里把页头的 macOS 窗口按钮顶部留白归零。

## 广告位

Linear FDE-8：可选使用 Workbench 的 `workbenchAds` 服务（不在必需 inject 里，没有该服务时不显示），侧栏审核主页面在列表页内容末尾放 placement `review-list`（详情页不放），会话「审核」标签在内容末尾放 `review-conversation`；右侧栏面板、确认浮层、会话头部状态点和设置页都不放。

## 右下角审核确认浮层

公开 shell.overlay 座在右下角一次展示一个待审版本，旧Host缺少该座时保留完整审核面板，不修改宿主DOM。按updatedAt升序，工作区与申请ID稳定平局；向上入场，关闭/决定后向下退场，退场完成才入场下一项，减少动态效果使用同样逻辑顺序。

关闭只在浏览器本地略过工作区+申请ID+contentRevision，不改变审核决定。已略过/已处理版本持久化去重，不静默截断历史；存储错误明确降级为本页去重，记录不含正文、意见或凭据。内容更新时旧版不可提交并退场，最新有效版重排；初审进度、状态通知与纯时间戳不生成内容修订。

通过与驳回均先打开可留空的意见区域；驳回可选不启动AI，失败留草稿重试。查看详情在当前卡片内展开／收起完整内容、对象、证据和原始参数，不跳转主页面、不清空表单；正文独立滚动，意见输入固定在底栏上层，查看详情与取消／确认按钮位于底栏同一行；所有风险等级统一使用盾牌勾图形，仅颜色依据权威风险改变：普通为主题成功色、高风险为警告色、带交易／生产／破坏性标签的高风险为危险色、未知风险为中性色；颜色不依据初审结论，也不表示审核已通过。浮层发送expectedRevision，Host在同一存储更新锁内核对当前contentRevision，拒绝过期决定。列表/get/决定返回同一个内容修订；旧调用方可省略expectedRevision保持兼容。只使用原owner鉴权接口，不提供AI决定工具。

## 审核详情的统一对象视图

扫描和手动提交使用同一内容与动作投影。`content` 可使用「总结／详细／验证（或验证证据、测试）／待验／风险」标题；没有标题的旧文本保留，长说明默认折叠。验证栏只展示作者提供的文本，不把初审意见、命令或勾选状态推定为验证通过。

待执行动作同时识别已明确的 Git push argv、扫描证据及参数中的提交、`issues: [{ id, state? }]`、旧 `issue`、`boardCompleted`／`boardRemainOpen`（任务 id 或 `{ id, title }` 数组），`other` 复合单也能并列展示。缺少的分支、状态或数量不补默认值；信息矛盾时提示核对，原字段不改。没有被识别的动作仍可查看命令和完整参数。

命令、工作目录、参数与原始 action JSON 默认放在折叠的「技术详情」；此处命令只是供阅读的参数拼接，不是可逆的 shell 表达式，准确 argv 以 JSON 为准。「完整原始提交」保留已存储的 content、summary、evidence 原值，可展开和精确复制，不经过 Markdown 的显示预算截断。识别出 push 不再隐藏附加证据和关联对象。显示变化不修改已批准内容、不发起审批或执行，也不迁移旧审核记录。

## 配置（`cordis.patch.yml` 中 `review-remote` 行，可选）

```yaml
- id: review-remote
  config:
    root: /abs/path        # 审核单根目录，默认 $DSH_HOME/review；扫描状态与领导者锁在 <root>/_scan/
    reviewer:
      auto: true             # false 关闭自动初审（用哪个模型在插件设置里选）
      timeoutSeconds: 300
    notifyOnApprove: true    # 通过后向对话投递「请执行」消息
    scan:
      enabled: true          # false 关闭定时扫描（本实例不参与选举）
      intervalMinutes: 30    # 1–1440
      gitChanges: false      # commit/push 候选：只有明确 true 才开启；不影响 sync
      linear: true           # Linear Human Review issue（需要 linear-agent 的 linearReview 服务）
      githubPrs: false       # 未合并 PR：明确写 true 才会调用 gh（只读）
      fetch: false           # 每轮先对每个仓库 git fetch --prune（联网，可能触发系统凭据库）：明确写 true 才开
      linearWorkspace: ws-id # Human Review 单匹配不到项目对应工作区时的默认工作区，缺省第一个工作区
    describer:               # 扫描单的模型描述与初审（模型在插件设置里选）
      enabled: true
      timeoutSeconds: 60
    guidance:
      enabled: true          # false 关闭系统提示段落
      types: [push, pr_merge, issue_mark, task_mark]  # 可加 commit、confirmation、other
```

`guidance` 也可以写在 `review` 行（Host 行）上，两处都写时 `review` 行优先。

## 开发

```bash
npm run build   # client/src → client.js（源码与产物一同提交）
npm run check
npm test
```

测试覆盖：origin/content（`test/origin.test.js`，含真实 Remote 类 + 假会话宿主）、新来源（`test/sources.test.js`，假 gh 与假 linearReview）、Linear 单按项目目录归属（`test/linear-routing.test.js`，真临时目录）、便宜模型描述（`test/describer.test.js`，假模型端口）、分支同步与 `scan.fetch`（`test/sync.test.js`，临时仓库加本地 bare 远端）、工作树扫描（`test/worktrees.test.js`）、面板（`test/panel.test.js`，jsdom）、右侧栏面板（`test/sidebar-seat.test.js`，假宿主 ctx 加 jsdom）。

纯逻辑在 `lib/model.js`（校验、风险分级、状态机）、`lib/reviewer.js`（提示词与回复解析），存储在 `lib/store.js`，服务在 `lib/service.js`；扫描在 `lib/scan/`（`git.js` 只读 git 调用、`inspect.js` 单个工作树的 commit / push 对象、`branches.js` 分支与上游的同步关系与 sync 单、`sync.js` 工作区与其他工作树的编排与 fetch、`repo.js` 工作树清单与仓库身份、`keys.js` key 范围、`leader.js` 选举、`scanner.js` 调度与建单/撤销），提示段落在 `lib/host/guidance.js`。测试用临时目录、临时 git 仓库与工作区/会话替身，不碰 `~/.dsh`。

未在真实 DSH 页面验证的部分见交付说明：`ctx.systemPrompt.section` 的实际注入、Remote 服务里 `ctx.effect` 启停扫描、`sessionController` 新开对话与投递、web 与 desktop 同时运行时的选举，都只有替身测试覆盖。

## 审核技能自进化（A4A-2242）

由扫描维护周期（仅领导者进程）驱动，没有独立的闲时发现器：

- 读取学习账本里已完成、已脱敏且尚未学习的样本，用设置里「初审意见」的模型生成 review-policy 的**补充段落**草稿；基线正文和用户同名技能不会被读取、改写或覆盖。
- 草稿生成后创建一张专用审核申请（类型 other，风险判定为 hard-manual，跳过 AI 门阀，只能由用户决定）。申请绑定草稿版本、样本水位、基线 skill 版本和替换范围（仅补充段落）。
- 申请待处理期间，每个周期把新增样本合并进同一份草稿并原地更新同一张申请；处理完成后冻结该轮：通过由 Host 直接应用（不启动对话、AI 不能回报执行），驳回或失败保留旧版本，已冻结的样本不再重复学习。
- 状态在 `~/.dsh/review/_evolution/`（state.json 含有界审计，formal.json 为已通过补充）；跨进程用审核存储的工作区锁串行化，重启后会接管未完成的创建与应用。
- 基线 skill 变化（插件升级）后，旧补充自动停用，直到新一轮通过。关闭：插件配置 `evolution: { enabled: false }`。
