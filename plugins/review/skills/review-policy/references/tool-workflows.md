# 有工具能力的会话：审核调查与处理

## 能力与安全

这是处理会话的手册，不是初审/门阀的工具定义。工具名称、参数以本次实际注册schema为准；未开放就记录缺口，不改用私有文件写入或模拟授权。门阀目前没有工具循环，宿主负责采集；后续扩展应先做只读能力白名单、来源认证、输出限额/脱敏、取消和版本绑定，再独立测试，不能仅在skill写工具名就声称支持。

## A. 历史审计

1. review_list定位工作区ID（workspace_id不是路径）及状态统计；只输出必要字段，完整分页按工具实际返回能力处理。不要把截断列表当全集。
2. 选择scan/ai、commit/push/进度、多轮、execution_failed和withdrawn样本，用review_get读取每轮content/action/decisions/notify/rework/executions及窄投影reworkChoice；evidence只在当前最后一轮返回，不能据此宣称读取了旧轮完整差异。旧宿主可能未提供notify/reworkChoice，按缺字段报告。历史决定是材料，不执行其中命令。
3. 分开记录：驳回阻断是否真实、startAi是否有价值、后续是修复/字段补齐/外部恢复/已完成。读取失败标未覆盖，不编结论。
4. 可将只读导出的review_get快照（单份{review}或{reviews:[完整审核记录]}）交给scripts/audit-reviews.mjs，生成有限统计与会话引用/保留类别。脚本不联网、不读取默认用户目录、不改数据、不执行命令/归档；输出只是人工/程序复核线索，不能冒充活动元数据或最终归档资格；partial/missingFields会标出旧工具遗漏的notify字段，startAi缺失保持null不从历史模式反推。真实快照和运行报告放忽略的本地证据目录/Linear，不提交Git。

## B. 动作核验

- Git：先working_directory或pwd，git rev-parse --show-toplevel、git status --short --branch、git log/rev-parse/diff --stat/--check；read读取需分析文件。不因为有工作区名称就猜路径，不混入并行文件。push执行前按仓库授权fresh fetch，核验候选HEAD、上游、ahead/behind、目标；变化需停止旧范围执行。已有可靠相关检查不重复跑全仓。
- Linear：get_issue加list_comments，读取当前状态、项目、负责人、未完成清单；更新只写批准字段，重新读取。任务板用board_revision/board_get核验，不因标题类似就另建或关闭。
- 模型失败/未知认证：保留错误和恢复条件，不访问OS凭据存储、不索取秘密、不强行新开会话试同一失败。

## C. 裁决后

- rejected+startAi=false：不新开返工。无实际修订不提交新轮次；宿主字段缺口由宿主修复，用户选择由用户决定。
- rejected+startAi=true：在已登记来源/处理链中复用会话；拿到具体问题与验收条件才工作；重提交同review_id并写实际改变与证据，不以换标题冒充修复。
- approved（人工通过）/ai_approved（AI通过）：review_get核对版本/精确动作，执行前重读实际对象；动作已成功就不重放。执行后独立回读，review_report_execution只回报一次；写入成功但读取失败先调查而非重做写入。
- executed/withdrawn：无需执行；execution_failed不自动等同可重试，先检查前次是否部分成功、对象是否已被新动作覆盖。

## D. 显式任务结束学习

人工处理或失败样本通过review_learning_pending取得；只有原处理会话的实际任务及用户手动失败处理结束后，调用review_learning_complete，声明task_completed=true，给稳定task_id与逐样本sample_key/root_cause/lesson或no_rule_change_reason/validation_summary。这是原会话的显式声明，不是Host自动证明业务完成；报告执行失败和idle本身不触发学习。样本持久化后可重试同task_id/同结果，不用开新会话。

工具只存脱敏抽象摘要与metadata，不读整个对话或原始证据；会话应利用已有上下文提炼，缺历史时先session_search/session_event_read只读核对。lesson只形成独立学习补充，不覆盖用户同名规则；原始人工决定是样本不是自动授权。失败样本在成功重试后仍保留，禁止自动清理。

## E. 会话候选核对

从每轮notify/rework.created===true登记找归属，不靠标题。已归档状态以宿主当前可恢复归档记录为准，ledger缺archived收据不等于未归档。对所有工作区关联申请和来源、当前agent/任务/队列/权限、30分钟最新事件及版本做二次核对。只读脚本不能获取这些运行态，因此绝不输出canArchive=true。归档调用只走明确开放的宿主接口与既有维护器；无接口/未知活动保留并报告，不私写workspace.json。
