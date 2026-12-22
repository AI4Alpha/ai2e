// ai2e 记忆（@ai4a/team-memory）客户端（Linear A4A-2320）：左侧栏「记忆」页面，同一页面也在「设置 → 记忆」和插件详情的组件配置页（服务地址、自动整理与记忆管理）。
// 页面铺满：每个记忆空间一张卡片（名称、条数；团队、项目卡片上直接管理成员：加入、移除、设为或取消管理员、离开），「管理记忆」在右侧抽屉（ui-kit wb-drawer）里浏览、搜索、添加、编辑、删除记忆；
// 打开时先显示本机缓存（ui-kit local-cache）的空间、条数与成员，再按服务端结果更新；显示服务连接状态和当前账号；
// 对话里：每条回复下的回合记忆栏（这一轮读到、写入了哪些记忆）和「存入记忆」按钮。
// 源文件；client.js 由 build.mjs 生成（内联 plugins/ui-kit 的模块）。数据来自 Host 的 POST api/team-memory；浏览器只传操作名、ID、文本、邮箱与团队名，不接触令牌。
window.__ModuleLoader__.load({
  id: '@ai4a/team-memory',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useCallback, useContext } = React;
    /*@@MODULE ../ui-kit/src/local-cache.js as LocalCache@@*/
    /*@@MODULE ../ui-kit/src/wb-css.js as WbCss@@*/
    /*@@MODULE ../ui-kit/src/wb-drawer.js as WbDrawerKit@@*/

    const PKG = '@ai4a/team-memory';
    const PANEL_ID = PKG + ':memory';
    const ROW_ID = 'team-memory';
    const WORKBENCH = '@ai4a/workbench';
    const NS = 'dshLocal.teamMemory';
    const API_PATH = 'api/team-memory';

    const zh = {
      panel: '记忆', title: '记忆', settingsSummary: '服务地址、自动整理与记忆管理', refresh: '刷新', account: '{email}', connected: '已连接', disconnected: '连不上记忆服务',
      endpoint: '记忆服务地址', endpointHint: 'https 地址；本机试运行可用 http://127.0.0.1:端口', saveEndpoint: '保存', changeEndpoint: '修改地址',
      search: '搜索这里的记忆', searchBtn: '搜索', clearSearch: '清除', noResults: '没有找到相关记忆。',
      manage: '管理记忆', count: '{n} 条', close: '关闭',
      personal: '个人', projects: '项目', teams: '团队', newTeam: '新建团队', teamName: '团队名称', create: '创建', cancel: '取消',
      'scope.personal': '个人全局', 'scope.personal_project': '个人项目', 'scope.project': '项目', 'scope.team': '团队',
      add: '添加记忆', addPlaceholder: '用自己的话写下要记住的内容，AI 会整理成标题、简介和正文；不要写账号或密钥', save: '保存', edit: '编辑', del: '删除', confirmDel: '确认删除',
      compose: 'AI 整理', composing: '正在整理…', draftBy: '由 {model} 整理，可修改后保存', fTitle: '标题', fDescription: '简介', fBody: '正文',
      replaces: '将更新已有记忆「{title}」', asNew: '改为新增', untitled: '（无标题）', created: '添加 {time}', updated: '修改 {time}',
      sessions: '来源对话', paths: '来源文件', origin: '来源', openSession: '打开对话', showBody: '展开', hideBody: '收起',
      upgradeBanner: '{n} 条记忆还没有标题、简介等字段', upgradePreview: '预览整理', upgradeApply: '整理这 {n} 条', upgradeConfirm: '确认整理',
      upgradeHint: '整理后：迁移来的 dsh-mnemon 笔记按原文件头填入标题、简介、添加和修改时间、来源对话与文件，其 id、内容哈希等保留在「来源」里；其他旧记忆以第一句作标题。正文不变。',
      upgradeDone: '已整理 {n} 条，约一分钟后可被检索。', upgradeFailed: '{n} 条没有整理成功（可能没有删除权限）。',
      'kind.dsh-mnemon': 'dsh-mnemon 笔记', 'kind.plain': '旧记忆', openGlobal: '打开全局设置',
      'err.NO_DEFAULT_MODEL': '还没有设置 ai2e 全局默认调用模型。', 'err.MODEL_UNAVAILABLE': '全局默认模型已不可用，请在全局设置里重新选择。',
      'err.EFFORT_UNSUPPORTED': '全局默认模型不再提供所选的思考等级，请在全局设置里重新选择。', 'err.LLM_UNAVAILABLE': '模型服务不可用。',
      'err.TIMEOUT': '模型没有及时回答，请重试。', 'err.LLM_ERROR': '模型没有给出可用的整理结果，请重试或换种说法。',
      indexing: '已保存，约一分钟后可被检索。', members: '成员', addMember: '加入', memberEmail: '对方的 AI4A 账号邮箱',
      admin: '管理员', writer: '成员', reader: '只读', remove: '移除', confirmRemove: '确认移除', you: '（你）',
      makeAdmin: '设为管理员', dropAdmin: '取消管理员', leave: '离开{kind}', confirmLeave: '确认离开',
      deleteScope: '删除整个{kind}', confirmDeleteScope: '确认删除全部记忆', loading: '', by: '{author}',
      'err.IDENTITY_REQUIRED': '请先在左下角登录 AI4A 账号。', 'err.UNAUTHENTICATED': '记忆服务不接受当前登录，请重新登录 AI4A 账号。',
      'err.FORBIDDEN': '你没有这个操作的权限（只有管理员可以管理成员和删除共用记忆）。', 'err.NOT_FOUND': '找不到这项内容，可能已被删除。',
      'err.LAST_ADMIN': '你是这里唯一的管理员，不能离开或取消管理员：请先把其他成员设为管理员；没有其他成员时，可在「管理记忆」里删除整个空间。',
      'err.LEAVE_UNSUPPORTED': '记忆服务还不支持成员自行离开，请让管理员把你移除。',
      'err.PRINCIPAL_NOT_FOUND': '找不到使用这个邮箱的账号：请对方先登录 AI4A 账号，并打开一次「记忆」页面。', 'err.SELF_SHARE': '你已经是成员了。',
      'err.NOT_CONFIGURED': '还没有填写记忆服务地址。', 'err.UNAVAILABLE': '连不上记忆服务，请检查网络后刷新。',
      'err.INVALID_RESPONSE': '记忆服务返回了无法识别的内容。', 'err.BAD_REQUEST': '填写的内容不符合要求。',
      'err.SETTINGS_UNAVAILABLE': '当前配置不能在这里保存，请在插件 → ai2e → 记忆「配置」里修改。',
      'err.TOO_MANY_REQUESTS': '操作太频繁，请稍后再试。', 'err.INTERNAL': '操作失败，请重试。', failed: '操作失败，请重试。',
      'bar.label': '记忆', 'bar.recalled': '读到 {n}', 'bar.resident': '常驻 {n}', 'bar.residentRow': '每轮带上的 {n} 条', 'bar.copy': '服务未及时回答，用的是本机副本', 'bar.searches': '检索 {n}', 'bar.writes': '写入 {n}', 'bar.reviewing': '整理中',
      'bar.save': '存入', 'bar.forget': '删除', 'via.review': '对话后整理', 'via.button': '存入记忆', 'bar.open': '在记忆页面打开',
      saveReply: '存入记忆', savingReply: '正在整理这条回复…', savedReply: '已存入 {n} 条', savedNone: '没有需要记住的内容', saveFailed: '存入失败',
      autoReview: '对话后自动整理到个人记忆', lastReview: '上次整理 {time}：{result}', reviewSaved: '存入 {n} 条', reviewNone: '没有需要记住的', reviewFailed: '失败',
    };
    const en = {
      panel: 'Memory', title: 'Memory', settingsSummary: 'Service address, auto review and memory management', refresh: 'Refresh', account: '{email}', connected: 'Connected', disconnected: 'Memory service unreachable',
      endpoint: 'Memory service address', endpointHint: 'An https address; http://127.0.0.1:port for a local trial', saveEndpoint: 'Save', changeEndpoint: 'Change address',
      search: 'Search these memories', searchBtn: 'Search', clearSearch: 'Clear', noResults: 'No matching memories.',
      manage: 'Manage memories', count: '{n} memories', close: 'Close',
      personal: 'Personal', projects: 'Projects', teams: 'Teams', newTeam: 'New team', teamName: 'Team name', create: 'Create', cancel: 'Cancel',
      'scope.personal': 'Personal', 'scope.personal_project': 'Personal project', 'scope.project': 'Project', 'scope.team': 'Team',
      add: 'Add memory', addPlaceholder: 'Write what to remember in your own words; AI turns it into a title, description and body. No accounts or secrets', save: 'Save', edit: 'Edit', del: 'Delete', confirmDel: 'Confirm delete',
      compose: 'Draft with AI', composing: 'Drafting…', draftBy: 'Drafted by {model}; edit, then save', fTitle: 'Title', fDescription: 'Description', fBody: 'Body',
      replaces: 'Updates the memory “{title}”', asNew: 'Add as new', untitled: '(untitled)', created: 'Added {time}', updated: 'Edited {time}',
      sessions: 'Source conversations', paths: 'Source files', origin: 'Origin', openSession: 'Open conversation', showBody: 'Show', hideBody: 'Hide',
      upgradeBanner: '{n} memories have no title or description yet', upgradePreview: 'Preview', upgradeApply: 'Update these {n}', upgradeConfirm: 'Confirm',
      upgradeHint: 'Imported dsh-mnemon notes take their title, description, times, source conversations and files from their front matter; their id and content hash stay under Origin. Other old memories take their first sentence as the title. Bodies do not change.',
      upgradeDone: '{n} updated; searchable in about a minute.', upgradeFailed: '{n} could not be updated (delete permission may be missing).',
      'kind.dsh-mnemon': 'dsh-mnemon note', 'kind.plain': 'Old memory', openGlobal: 'Open global settings',
      'err.NO_DEFAULT_MODEL': 'No ai2e global default model is set.', 'err.MODEL_UNAVAILABLE': 'The global default model is no longer available; choose another in global settings.',
      'err.EFFORT_UNSUPPORTED': 'The global default model no longer offers the chosen level; choose again in global settings.', 'err.LLM_UNAVAILABLE': 'The model service is not available.',
      'err.TIMEOUT': 'The model did not answer in time. Try again.', 'err.LLM_ERROR': 'The model did not return a usable draft. Try again or rephrase.',
      indexing: 'Saved; searchable in about a minute.', members: 'Members', addMember: 'Add', memberEmail: 'Their AI4A account email',
      admin: 'Admin', writer: 'Member', reader: 'Read only', remove: 'Remove', confirmRemove: 'Confirm remove', you: ' (you)',
      makeAdmin: 'Make admin', dropAdmin: 'Remove admin', leave: 'Leave this {kind}', confirmLeave: 'Confirm leave',
      deleteScope: 'Delete this {kind}', confirmDeleteScope: 'Confirm deleting all memories', loading: '', by: '{author}',
      'err.IDENTITY_REQUIRED': 'Sign in to your AI4A account first (bottom left).', 'err.UNAUTHENTICATED': 'The memory service did not accept your sign-in. Sign in again.',
      'err.FORBIDDEN': 'You do not have permission (only admins manage members and delete shared memories).', 'err.NOT_FOUND': 'Not found; it may have been deleted.',
      'err.LAST_ADMIN': 'You are the only admin here, so you cannot leave or step down: make another member an admin first; with no other members, delete the whole space under Manage memories.',
      'err.LEAVE_UNSUPPORTED': 'The memory service does not let members leave yet. Ask an admin to remove you.',
      'err.PRINCIPAL_NOT_FOUND': 'No account uses this email yet: ask them to sign in to AI4A and open the Memory page once.', 'err.SELF_SHARE': 'You are already a member.',
      'err.NOT_CONFIGURED': 'The memory service address is not set.', 'err.UNAVAILABLE': 'The memory service cannot be reached. Check the network, then refresh.',
      'err.INVALID_RESPONSE': 'The memory service returned an unexpected reply.', 'err.BAD_REQUEST': 'Check the input.',
      'err.SETTINGS_UNAVAILABLE': 'Change the address in Plugins → ai2e → Memory settings.',
      'err.TOO_MANY_REQUESTS': 'Too many attempts. Try again later.', 'err.INTERNAL': 'The action failed. Try again.', failed: 'The action failed. Try again.',
      'bar.label': 'Memory', 'bar.recalled': '{n} recalled', 'bar.resident': '{n} resident', 'bar.residentRow': '{n} included every turn', 'bar.copy': 'the service did not answer in time; the local copy was used', 'bar.searches': '{n} searches', 'bar.writes': '{n} written', 'bar.reviewing': 'reviewing',
      'bar.save': 'Saved', 'bar.forget': 'Deleted', 'via.review': 'conversation review', 'via.button': 'save to memory', 'bar.open': 'Open on the Memory page',
      saveReply: 'Save to memory', savingReply: 'Reviewing this reply…', savedReply: '{n} saved', savedNone: 'Nothing worth keeping', saveFailed: 'Saving failed',
      autoReview: 'Save what matters from conversations to personal memory', lastReview: 'Last review {time}: {result}', reviewSaved: '{n} saved', reviewNone: 'nothing to save', reviewFailed: 'failed',
    };

    const STYLE = WbCss.WB_CSS + WbDrawerKit.WB_DRAWER_CSS + [
      '.tmm-page{position:relative;width:100%;height:100%;min-height:0;overflow:hidden;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);font-size:13px;line-height:20px;container-type:inline-size;container-name:tmmpage}',
      '.tmm-scroll{width:100%;height:100%;overflow:auto;scrollbar-gutter:stable}',
      '.tmm-content{display:flex;flex-direction:column;box-sizing:border-box;min-height:100%;padding:24px 24px 24px}',
      '.tmm-page[data-embedded]{height:auto;overflow:visible;background:transparent}',
      '.tmm-page[data-embedded] .tmm-scroll{height:auto;overflow:visible}',
      '.tmm-page[data-embedded] .tmm-content{min-height:0;padding:0}',
      '.tmm-page[data-embedded] .tmm-head{min-height:40px}',
      // Embedded in a settings page the section is short: the drawer covers the settings view instead of the section.
      '.tmm-page[data-embedded] .wb-drawer-root{position:fixed}',
      '@container tmmpage (max-width:640px){.tmm-content{padding-left:16px;padding-right:16px}}',
      '[data-platform=darwin] .tmm-page:not([data-embedded]) .tmm-content{padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}',
      '.tmm-head{display:flex;align-items:center;gap:8px;min-height:56px}',
      '.tmm-h1{margin:0;font-size:20px;line-height:28px;font-weight:600}',
      '.tmm-account{flex:1;min-width:0;display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary);font-size:12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
      '.tmm-dot{flex:none;width:6px;height:6px;border-radius:3px;background:var(--dsw-alias-label-tertiary)}',
      '.tmm-dot[data-state=ok]{background:var(--dsw-alias-state-success-primary)}',
      '.tmm-dot[data-state=error]{background:var(--dsw-alias-state-error-primary)}',
      '.tmm-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.tmm-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tmm-icon-btn:disabled{opacity:.4;cursor:default}',
      '@media (pointer:coarse){.tmm-icon-btn{width:44px;height:44px}}',
      '.tmm-btn{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;white-space:nowrap}',
      '.tmm-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}',
      '.tmm-btn:disabled{opacity:.4;cursor:default}',
      '.tmm-btn-primary{border-color:var(--dsw-alias-state-business-primary);color:var(--dsw-alias-state-business-primary)}',
      '.tmm-btn-danger{color:var(--dsw-alias-state-error-primary)}',
      '.tmm-btn-sm{height:24px;padding:0 8px;font-size:12px}',
      '.tmm-btn-quiet{border-color:transparent;color:var(--dsw-alias-label-secondary)}',
      '.tmm-btn-quiet:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
      '.tmm-switch{display:flex;align-items:center;gap:8px;min-height:28px;margin-bottom:8px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.tmm-switch label{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.tmm-notice{min-height:20px;margin:4px 0 8px}',
      '.tmm-notice[data-tone=error]{color:var(--dsw-alias-state-error-primary)}',
      '.tmm-notice[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}',
      '.tmm-drawer .tmm-notice{margin:0}',
      '.tmm-input{height:28px;padding:0 8px;border:1px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;min-width:0}',
      'textarea.tmm-input{height:auto;min-height:64px;padding:4px 8px;resize:vertical}',
      '.tmm-row{display:flex;gap:8px;align-items:center}',
      '.tmm-row>.tmm-input{flex:1}',
      '.tmm-col{display:flex;flex-direction:column;gap:6px}',
      '.tmm-hint{color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.tmm-section{margin-top:20px}',
      '.tmm-section-head{display:flex;align-items:center;gap:8px;min-height:28px;margin-bottom:8px}',
      '.tmm-h2{margin:0;flex:1;font-size:14px;line-height:22px;font-weight:600}',
      '.tmm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px;align-items:start}',
      '@container tmmpage (max-width:420px){.tmm-grid{grid-template-columns:minmax(0,1fr)}}',
      '.tmm-card{display:flex;flex-direction:column;gap:10px;min-width:0;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}',
      '.tmm-card-head{display:flex;align-items:center;gap:8px;min-height:28px}',
      '.tmm-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}',
      '.tmm-badge{flex:none;padding:0 6px;border-radius:4px;font-size:12px;line-height:20px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}',
      '.tmm-count{flex:none;min-width:3em;text-align:right;color:var(--dsw-alias-label-secondary);font-size:12px;font-variant-numeric:tabular-nums}',
      '.tmm-skel{height:52px;box-sizing:border-box;padding:16px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px}',
      '.tmm-skel-bar{width:40%;height:12px;border-radius:4px;background:var(--dsw-alias-interactive-bg-hover);opacity:.6}',
      '.tmm-skel-item{height:56px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-item{display:flex;flex-direction:column;gap:4px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-item-text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}',
      '.tmm-item-meta{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px;font-variant-numeric:tabular-nums}',
      '.tmm-item-meta>span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tmm-members{display:flex;flex-direction:column;gap:4px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-member{display:flex;align-items:center;gap:6px;min-height:28px}',
      '.tmm-member-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tmm-member-role{flex:none;color:var(--dsw-alias-label-secondary);font-size:12px}',
      '.tmm-member-role[data-role=admin]{color:var(--dsw-alias-state-business-primary)}',
      '.tmm-members-foot{display:flex;align-items:center;justify-content:flex-end;padding-top:2px}',
      '.tmm-h3{margin:0;font-size:12px;line-height:18px;font-weight:600;color:var(--dsw-alias-label-secondary)}',
      '.tmm-result{display:flex;flex-direction:column;gap:2px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-item-head{display:flex;align-items:baseline;gap:8px;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
      '.tmm-item-title{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}',
      '.tmm-item-title[data-untitled]{font-weight:400;color:var(--dsw-alias-label-secondary)}',
      '.tmm-item-desc{margin:0;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
      '.tmm-item[data-open=true] .tmm-chevron{transform:rotate(90deg)}',
      '.tmm-item-body{margin:4px 0 0;padding:8px 10px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);white-space:pre-wrap;overflow-wrap:anywhere}',
      '.tmm-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 10px;margin:4px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      '.tmm-facts dt{margin:0}',
      '.tmm-facts dd{margin:0;min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary)}',
      '.tmm-link{padding:0;border:0;background:transparent;color:var(--dsw-alias-state-business-primary);font:inherit;cursor:pointer;text-align:left;overflow-wrap:anywhere}',
      '.tmm-link:hover{text-decoration:underline}',
      '.tmm-label{display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--dsw-alias-label-secondary)}',
      'textarea.tmm-input.tmm-body{min-height:120px}',
      '.tmm-draft{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px}',
      '.tmm-banner{display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-1)}',
      '.tmm-banner>span{flex:1;min-width:0}',
      '.tmm-plan{display:flex;flex-direction:column;gap:2px;max-height:360px;overflow:auto}',
      '.tmm-plan-row{display:flex;flex-direction:column;gap:2px;padding:6px 0;border-top:1px solid var(--dsw-alias-border-l1)}',
      '.tmm-ad{display:flex;justify-content:flex-end;margin-top:auto;padding-top:24px}',
    ].join('\n');

    const BAR_STYLE = [
      '.tmm-bar{margin:4px 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.tmm-bar-head{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:24px;padding:0 6px;margin-left:-6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer}',
      '.tmm-bar-head:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tmm-bar-metrics{display:inline-flex;gap:8px;font-variant-numeric:tabular-nums}',
      '.tmm-bar .tmm-chevron{display:inline-flex}',
      '.tmm-bar[data-open=true] .tmm-chevron{transform:rotate(90deg)}',
      '.tmm-bar-list{list-style:none;margin:2px 0 0;padding:0;display:flex;flex-direction:column;gap:2px}',
      '.tmm-bar-item{display:flex;align-items:baseline;gap:6px;width:100%;min-height:22px;padding:2px 6px;margin-left:-6px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;text-align:left;cursor:pointer}',
      '.tmm-bar-item:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.tmm-bar-tag{flex:none;color:var(--dsw-alias-label-secondary)}',
      '.tmm-bar-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tmm-save{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer}',
      '.tmm-save:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.tmm-save:disabled{cursor:default;opacity:.6}',
      '.tmm-save[data-state=done]{color:var(--dsw-alias-state-success-primary)}',
      '.tmm-save[data-state=error]{color:var(--dsw-alias-state-error-primary)}',
    ].join('\n');

    // Opening a scope on the Memory page from a conversation: the request waits here until the page reads it.
    const focus = { datasetId: null, listeners: new Set() };
    function requestFocus(datasetId) {
      focus.datasetId = datasetId || null;
      for (const listener of focus.listeners) listener();
    }
    // A reply was saved: the memory bars of that session refetch.
    const turnUpdates = new Set();
    function notifyTurnUpdate(sessionId) { for (const listener of turnUpdates) listener(sessionId); }
    // Host navigation set in apply(): open a conversation, open ai2e global settings. Both optional.
    const host = { openSession: null, openGlobal: null };

    function apiFetch(input, init) {
      const transport = globalThis.__DSH_TRANSPORT__;
      if (transport && typeof transport.fetch === 'function') return transport.fetch(input, init);
      return globalThis.fetch(input, init);
    }
    async function callApi(body) {
      let response;
      try {
        response = await apiFetch(API_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin' });
      } catch (_error) {
        const error = new Error('network'); error.code = 'UNAVAILABLE'; throw error;
      }
      let payload = null;
      try { payload = await response.json(); } catch (_error) { payload = null; }
      if (!payload || payload.ok !== true) {
        const error = new Error('HTTP ' + response.status);
        error.code = payload && payload.error ? payload.error.code : 'INTERNAL';
        throw error;
      }
      return payload;
    }
    function errorText(t, error) {
      const code = error && error.code;
      return code && zh['err.' + code] ? t('err.' + code) : t('failed');
    }
    function dateText(value) {
      if (!value) return '';
      const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(value) ? value : value + 'Z');
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    }

    function Svg({ size, children }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' }, children);
    }
    const RefreshIcon = () => h(Svg, { size: 16 }, [h('path', { key: 'a', d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' }), h('path', { key: 'b', d: 'M21 3v5h-5' })]);
    const Chevron = () => h('span', { className: 'tmm-chevron' }, h(Svg, { size: 14 }, h('path', { d: 'M9 6l6 6-6 6' })));
    function PanelIcon({ size }) {
      return h(Svg, { size: size || 20 }, [
        h('path', { key: 'a', d: 'M12 4.5c-2.2-1.6-6-1-6.5 2.2-2.1.6-2.6 3.4-1 4.8-1.3 1.8-.2 4.6 2.2 4.6.6 2.4 3.6 3.2 5.3 1.4V4.5Z' }),
        h('path', { key: 'b', d: 'M12 4.5c2.2-1.6 6-1 6.5 2.2 2.1.6 2.6 3.4 1 4.8 1.3 1.8.2 4.6-2.2 4.6-.6 2.4-3.6 3.2-5.3 1.4' }),
        h('path', { key: 'c', d: 'M12 9h2.5M12 14h3' })]);
    }

    const SaveIcon = () => h(Svg, { size: 16 }, [h('path', { key: 'a', d: 'M6 3.5h12v17l-6-4-6 4v-17Z' }), h('path', { key: 'b', d: 'M12 7.5v6M9 10.5h6' })]);
    const DoneIcon = () => h(Svg, { size: 16 }, h('path', { d: 'M5 12.5l4.5 4.5L19 7.5' }));

    function TurnBar({ t, turn, sessionId, openPage }) {
      const number = turn && typeof turn.turn === 'number' ? turn.turn : null;
      const closed = Boolean(turn && turn.status === 'closed');
      const [data, setData] = useState(null);
      const [open, setOpen] = useState(false);
      const [tick, setTick] = useState(0);
      useEffect(() => {
        const listener = (id) => { if (id === sessionId) setTick((n) => n + 1); };
        turnUpdates.add(listener);
        return () => { turnUpdates.delete(listener); };
      }, [sessionId]);
      useEffect(() => {
        if (!closed || number === null || !sessionId) return undefined;
        let alive = true;
        let timer = null;
        let polls = 0;
        const fetchOnce = async () => {
          try {
            const payload = await callApi({ op: 'turn', sessionId, turn: number });
            if (!alive) return;
            setData(payload);
            // While a review of this conversation is pending, its result lands on the latest turn.
            if (payload.reviewing && polls < 40) { polls += 1; timer = setTimeout(fetchOnce, 10000); }
          } catch (_error) { if (alive) setData(null); }
        };
        fetchOnce();
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, [closed, number, sessionId, tick]);
      const a = data && data.activity;
      const recalled = (a && a.recalled) || [];
      const writes = (a && a.writes) || [];
      const searches = (a && a.searches) || 0;
      const resident = (a && a.resident) || 0;
      if (!data || (!recalled.length && !resident && !writes.length && !searches && !data.reviewing)) return null;
      const row = (key, tag, text, datasetId) => h('li', { key },
        h('button', { type: 'button', className: 'tmm-bar-item', title: t('bar.open'), onClick: () => openPage(datasetId) },
          h('span', { className: 'tmm-bar-tag' }, tag), h('span', { className: 'tmm-bar-text' }, text)));
      return h('div', { className: 'tmm-bar', 'data-open': open ? 'true' : 'false' },
        h('button', { type: 'button', className: 'tmm-bar-head', 'aria-expanded': open, onClick: () => setOpen((v) => !v) },
          h(PanelIcon, { size: 14 }), h('span', null, t('bar.label')),
          h('span', { className: 'tmm-bar-metrics' },
            recalled.length ? h('span', null, t('bar.recalled', { n: recalled.length })) : null,
            resident ? h('span', null, t('bar.resident', { n: resident })) : null,
            searches ? h('span', null, t('bar.searches', { n: searches })) : null,
            writes.length ? h('span', null, t('bar.writes', { n: writes.length })) : null,
            data.reviewing ? h('span', null, t('bar.reviewing')) : null),
          h(Chevron)),
        open ? h('ul', { className: 'tmm-bar-list' },
          resident && a.residentScope ? row('resident', a.residentScope.name, t('bar.residentRow', { n: resident }) + (a.residentCopy ? ' · ' + t('bar.copy') : ''), a.residentScope.datasetId) : null,
          recalled.map((r, i) => row('r' + i, r.name, r.text, r.datasetId)),
          writes.map((w, i) => row('w' + i, t(w.kind === 'forget' ? 'bar.forget' : 'bar.save') + ' · ' + (w.name || '') + (w.via && w.via !== 'conversation' ? ' · ' + t('via.' + w.via) : ''),
            w.text || '', w.datasetId))) : null);
    }

    function SaveReply({ t, messageId, sessionId }) {
      const [state, setState] = useState('idle');
      const [label, setLabel] = useState('');
      useEffect(() => {
        if (state !== 'done' && state !== 'error') return undefined;
        const id = setTimeout(() => { setState('idle'); setLabel(''); }, 6000);
        return () => clearTimeout(id);
      }, [state]);
      if (!messageId || !sessionId) return null;
      const title = state === 'idle' ? t('saveReply') : state === 'saving' ? t('savingReply') : label;
      return h('button', {
        type: 'button', className: 'tmm-save', 'data-state': state, title, 'aria-label': title, 'aria-busy': state === 'saving', disabled: state === 'saving',
        onClick: async () => {
          setState('saving');
          try {
            const payload = await callApi({ op: 'saveMessage', sessionId, messageId });
            setLabel(payload.saved ? t('savedReply', { n: payload.saved }) : t('savedNone'));
            setState('done');
            notifyTurnUpdate(sessionId);
          } catch (error) {
            setLabel(t('saveFailed') + '：' + errorText(t, error));
            setState('error');
          }
        },
      }, state === 'done' ? h(DoneIcon) : h(SaveIcon));
    }

    // ---- memory page ----
    // WbDrawer takes its dialog behaviour from a Dialog with the parts of Base UI's. This plugin's build inlines import-free ES
    // modules only, so the parts WbDrawer uses are provided here (as in monitor-panel): Esc and a click on the scrim close,
    // Tab stays inside, and the focus goes back to where it was when the drawer closes.
    const DialogContext = React.createContext(null);
    let dialogSeq = 0;
    const FOCUSABLE = 'button:not([disabled]),input:not([disabled]),textarea:not([disabled]),[href],[tabindex]:not([tabindex="-1"])';
    const el = (type, props, children) => h.apply(null, [type, props].concat(children === undefined ? [] : children));
    const Dialog = {
      Root({ onOpenChange, children }) {
        const [titleId] = useState(() => 'tmm-dialog-' + (++dialogSeq));
        return el(DialogContext.Provider, { value: { change: onOpenChange, titleId } }, children);
      },
      Portal({ children }) { return el(React.Fragment, null, children); },
      Backdrop({ className }) {
        const dialog = useContext(DialogContext);
        return h('div', { className, onClick: () => dialog.change(false) });
      },
      Popup({ className, children, 'data-size': size }) {
        const dialog = useContext(DialogContext);
        const ref = useRef(null);
        useEffect(() => {
          const before = document.activeElement;
          if (ref.current) ref.current.focus();
          return () => { if (before && before.isConnected && typeof before.focus === 'function') before.focus(); };
        }, []);
        const onKeyDown = (e) => {
          if (e.key === 'Escape') { e.stopPropagation(); dialog.change(false); return; }
          if (e.key !== 'Tab' || !ref.current) return;
          const list = ref.current.querySelectorAll(FOCUSABLE);
          const active = document.activeElement;
          if (!list.length) { e.preventDefault(); return; }
          const first = list[0];
          const last = list[list.length - 1];
          if (e.shiftKey && (active === first || active === ref.current)) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
        };
        return el('div', { ref, className, 'data-size': size, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': dialog.titleId, tabIndex: -1, onKeyDown }, children);
      },
      Title({ className, children }) {
        const dialog = useContext(DialogContext);
        return el('h2', { className, id: dialog.titleId }, children);
      },
      Close(props) {
        const dialog = useContext(DialogContext);
        return el('button', Object.assign({ type: 'button' }, props, { children: undefined, onClick: () => dialog.change(false) }), props.children);
      },
    };
    const WbDrawer = WbDrawerKit.createWbDrawer(React, Dialog);

    // The page shows the last overview (spaces, counts, members) kept in this browser at once, then the service's answer.
    // Each space's memory list is kept the same way (per account), so the drawer opens with the last list and then refreshes.
    const PAGE_CACHE_KEY = 'page';
    let pageCache = null;
    const cacheStore = () => (pageCache = pageCache || LocalCache.createLocalCache({ namespace: 'team-memory', version: 1 }));
    const itemsCacheKey = (me, datasetId) => 'items:' + (me && me.id ? me.id : '') + ':' + datasetId;
    function readItemsCache(me, datasetId) {
      if (!me || !me.id) return null;
      const entry = cacheStore().read(itemsCacheKey(me, datasetId));
      return entry && Array.isArray(entry.value) ? entry.value : null;
    }
    function readPageCache() {
      const entry = cacheStore().read(PAGE_CACHE_KEY);
      const value = entry && entry.value;
      return value && value.overview && value.overview.configured && Array.isArray(value.overview.scopes)
        ? { overview: value.overview, summary: value.summary && typeof value.summary === 'object' ? value.summary : {} } : null;
    }

    /** A placeholder that appears only after `delay` ms of waiting and then stays at least `minimum` ms (no one-frame flashes). */
    function useQuietReveal(waiting, delay, minimum) {
      const [shown, setShown] = useState(false);
      const since = useRef(0);
      useEffect(() => {
        if (waiting) {
          if (shown) return undefined;
          const id = setTimeout(() => { since.current = Date.now(); setShown(true); }, delay);
          return () => clearTimeout(id);
        }
        if (!shown) return undefined;
        const left = minimum - (Date.now() - since.current);
        if (left <= 0) { setShown(false); return undefined; }
        const id = setTimeout(() => setShown(false), left);
        return () => clearTimeout(id);
      }, [waiting, shown, delay, minimum]);
      return shown;
    }

    const isShared = (scope) => scope.scope === 'project' || scope.scope === 'team';
    const scopeName = (t, scope) => (scope.scope === 'personal' ? t('scope.personal') : scope.label);
    const isMe = (me, member) => Boolean(me && ((me.id && member.id === me.id) || (me.email && member.email === me.email)));

    function ConfirmButton({ label, confirmLabel, busy, onConfirm, small, quiet }) {
      const [armed, setArmed] = useState(false);
      useEffect(() => { if (!armed) return undefined; const id = setTimeout(() => setArmed(false), 4000); return () => clearTimeout(id); }, [armed]);
      return h('button', { type: 'button', className: 'tmm-btn tmm-btn-danger' + (small ? ' tmm-btn-sm' : '') + (quiet && !armed ? ' tmm-btn-quiet' : ''), disabled: busy, 'data-armed': armed ? 'true' : undefined,
        onClick: () => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); } }, armed ? confirmLabel : label);
    }

    /** Title, description and body fields of a memory (add and edit). */
    function MemoryFields({ t, value, onChange, autoFocus }) {
      const set = (key) => (e) => onChange({ ...value, [key]: e.target.value });
      return h(React.Fragment, null,
        h('label', { className: 'tmm-label' }, t('fTitle'), h('input', { className: 'tmm-input', value: value.title, maxLength: 120, autoFocus, onChange: set('title') })),
        h('label', { className: 'tmm-label' }, t('fDescription'), h('input', { className: 'tmm-input', value: value.description, maxLength: 400, onChange: set('description') })),
        h('label', { className: 'tmm-label' }, t('fBody'), h('textarea', { className: 'tmm-input tmm-body', value: value.text, maxLength: 20000, onChange: set('text') })));
    }
    const filled = (v) => Boolean(v.title.trim() && v.text.trim());
    const fieldsBody = (v) => ({ title: v.title.trim(), description: v.description.trim(), text: v.text.trim() });
    /** The first line of a body, for a memory saved before titles existed. */
    const firstLine = (text) => (typeof text === 'string' ? (text.split('\n').map((l) => l.trim()).find(Boolean) || '') : '');
    const shortId = (id) => String(id || '').slice(0, 8);

    function Item({ t, item, busy, act, scope }) {
      const [open, setOpen] = useState(false);
      const [editing, setEditing] = useState(false);
      const initial = () => ({ title: item.title || firstLine(item.text).slice(0, 120), description: item.description || '', text: item.text || '' });
      const [value, setValue] = useState(initial);
      const title = item.title || firstLine(item.text);
      const created = dateText(item.createdAt), updated = dateText(item.updatedAt);
      const sessions = Array.isArray(item.sessionIds) ? item.sessionIds : [];
      const paths = Array.isArray(item.sourcePaths) ? item.sourcePaths : [];
      if (editing) {
        return h('div', { className: 'tmm-item' }, h('div', { className: 'tmm-col' },
          h(MemoryFields, { t, value, onChange: setValue, autoFocus: true }),
          h('div', { className: 'tmm-row' },
            h('button', { type: 'button', className: 'tmm-btn tmm-btn-primary tmm-btn-sm', disabled: busy || !filled(value),
              onClick: async () => { if (await act({ op: 'edit', datasetId: scope.id, id: item.id, ...fieldsBody(value) }, { ok: t('indexing'), items: scope })) setEditing(false); } }, t('save')),
            h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => { setEditing(false); setValue(initial()); } }, t('cancel')))));
      }
      return h('div', { className: 'tmm-item', 'data-open': open ? 'true' : undefined },
        h('button', { type: 'button', className: 'tmm-item-head', 'aria-expanded': open, onClick: () => setOpen(!open) },
          h('span', { className: 'tmm-item-title', 'data-untitled': item.title ? undefined : 'true' }, title || t('untitled')),
          h('span', { className: 'tmm-chevron' }, h(Svg, { size: 14 }, h('path', { d: 'M9 6l6 6-6 6' })))),
        item.description ? h('p', { className: 'tmm-item-desc' }, item.description) : null,
        h('div', { className: 'tmm-item-meta' },
          h('span', null, [created && t('created', { time: created }), updated && updated !== created ? t('updated', { time: updated }) : '', item.author || ''].filter(Boolean).join(' · ')),
          item.text == null ? null : h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => { setValue(initial()); setEditing(true); } }, t('edit')),
          h(ConfirmButton, { small: true, label: t('del'), confirmLabel: t('confirmDel'), busy, onConfirm: () => act({ op: 'delete', datasetId: scope.id, id: item.id }, { items: scope }) })),
        open ? h(React.Fragment, null,
          h('p', { className: 'tmm-item-body' }, item.text == null ? '…' : item.text),
          sessions.length || paths.length || item.origin ? h('dl', { className: 'tmm-facts' },
            sessions.length ? h(React.Fragment, null, h('dt', null, t('sessions')), h('dd', null, sessions.map((id, i) => h(React.Fragment, { key: id },
              i ? ', ' : null,
              host.openSession ? h('button', { type: 'button', className: 'tmm-link', title: t('openSession'), onClick: () => host.openSession(id) }, id) : id)))) : null,
            paths.length ? h(React.Fragment, null, h('dt', null, t('paths')), h('dd', null, paths.join(', '))) : null,
            item.origin ? h(React.Fragment, null, h('dt', null, t('origin')), h('dd', null,
              [item.origin.kind, item.origin.id, item.origin.contentHash ? 'sha256 ' + item.origin.contentHash.slice(0, 12) + '…' : ''].filter(Boolean).join(' · '))) : null) : null) : null);
    }

    /** 「添加记忆」: the user's words → AI draft (global default model) → edit → save (new, or update of the memory the AI found). */
    function AddMemory({ t, scope, busy, act }) {
      const [words, setWords] = useState('');
      const [draft, setDraft] = useState(null); // { value, replaces, model }
      const [state, setState] = useState(null); // null | 'composing' | { error }
      const alive = useRef(true);
      useEffect(() => () => { alive.current = false; }, []);
      const compose = async () => {
        setState('composing');
        try {
          const payload = await callApi({ op: 'compose', datasetId: scope.id, text: words.trim() });
          if (!alive.current) return;
          const d = payload.draft;
          setDraft({ value: { title: d.title, description: d.description || '', text: d.content }, replaces: d.replaces, model: payload.model });
          setState(null);
        } catch (error) {
          if (alive.current) setState({ error });
        }
      };
      const save = async () => {
        const body = { op: 'add', datasetId: scope.id, ...fieldsBody(draft.value), ...(draft.replaces ? { replaces: draft.replaces.id } : {}) };
        if (await act(body, { ok: t('indexing'), items: scope })) { setDraft(null); setWords(''); }
      };
      const error = state && state.error;
      const needsModel = error && /^(NO_DEFAULT_MODEL|MODEL_UNAVAILABLE|EFFORT_UNSUPPORTED)$/.test(error.code || '');
      if (draft) {
        return h('div', { className: 'tmm-draft' },
          h('span', { className: 'tmm-hint' }, t('draftBy', { model: draft.model })),
          draft.replaces ? h('div', { className: 'tmm-row' }, h('span', { className: 'tmm-hint', style: { flex: 1 } }, t('replaces', { title: draft.replaces.title || shortId(draft.replaces.id) })),
            h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', onClick: () => setDraft({ ...draft, replaces: null }) }, t('asNew'))) : null,
          h(MemoryFields, { t, value: draft.value, onChange: (value) => setDraft({ ...draft, value }) }),
          h('div', { className: 'tmm-row' },
            h('button', { type: 'button', className: 'tmm-btn tmm-btn-primary', disabled: busy || !filled(draft.value), onClick: save }, t('save')),
            h('button', { type: 'button', className: 'tmm-btn', disabled: busy, onClick: () => setDraft(null) }, t('cancel'))));
      }
      return h('div', { className: 'tmm-col' },
        h('textarea', { className: 'tmm-input', value: words, maxLength: 8000, placeholder: t('addPlaceholder'), 'aria-label': t('add'), onChange: (e) => setWords(e.target.value) }),
        h('div', { className: 'tmm-row' },
          h('button', { type: 'button', className: 'tmm-btn tmm-btn-primary', disabled: busy || state === 'composing' || !words.trim(), onClick: compose }, state === 'composing' ? t('composing') : t('compose')),
          error ? h('span', { className: 'tmm-hint', role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)' } }, errorText(t, error)) : null,
          needsModel && host.openGlobal ? h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', onClick: () => host.openGlobal() }, t('openGlobal')) : null));
    }

    /** Memories still without title and description: preview what the upgrade stores, then apply it. */
    function Upgrade({ t, scope, count, busy, act }) {
      const [plan, setPlan] = useState(null);
      const [error, setError] = useState(null);
      const [loading, setLoading] = useState(false);
      const preview = async () => {
        setLoading(true);
        try { const payload = await callApi({ op: 'upgradePlan', datasetId: scope.id }); setPlan(payload.plan || []); setError(null); } catch (e) { setError(errorText(t, e)); } finally { setLoading(false); }
      };
      const apply = async () => {
        let result = null;
        const ok = await act({ op: 'upgrade', datasetId: scope.id, ids: plan.map((p) => p.id) }, { items: scope, ok: (payload) => { result = payload; return t('upgradeDone', { n: payload.upgraded || 0 }); } });
        if (ok) { setPlan(null); setError(result && result.failed && result.failed.length ? t('upgradeFailed', { n: result.failed.length }) : null); }
      };
      return h('div', { className: 'tmm-col' },
        h('div', { className: 'tmm-banner' }, h('span', null, t('upgradeBanner', { n: count })),
          plan ? null : h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: loading || busy, onClick: preview }, t('upgradePreview'))),
        error ? h('span', { className: 'tmm-hint', role: 'alert' }, error) : null,
        plan ? h(React.Fragment, null,
          h('span', { className: 'tmm-hint' }, t('upgradeHint')),
          h('div', { className: 'tmm-plan' }, plan.map((p) => h('div', { key: p.id, className: 'tmm-plan-row' },
            h('span', { className: 'tmm-item-title' }, p.title),
            p.description ? h('span', { className: 'tmm-item-desc' }, p.description) : null,
            h('span', { className: 'tmm-hint' }, [t('kind.' + p.kind), p.createdAt && t('created', { time: dateText(p.createdAt) }), p.updatedAt && p.updatedAt !== p.createdAt ? t('updated', { time: dateText(p.updatedAt) }) : '',
              p.sessions ? t('sessions') + ' ' + p.sessions : '', p.paths ? t('paths') + ' ' + p.paths : ''].filter(Boolean).join(' · ')))) ),
          h('div', { className: 'tmm-row' },
            plan.length ? h(ConfirmButton, { label: t('upgradeApply', { n: plan.length }), confirmLabel: t('upgradeConfirm'), busy, onConfirm: apply }) : null,
            h('button', { type: 'button', className: 'tmm-btn', disabled: busy, onClick: () => setPlan(null) }, t('cancel')))) : null);
    }

    /** Members of a team or project space, always visible on its card: add, remove, admin role, leave. */
    function Members({ t, scope, members, me, canManage, busy, act }) {
      const [email, setEmail] = useState('');
      const add = async (event) => {
        event.preventDefault();
        const value = email.trim();
        if (value && await act({ op: 'addMember', datasetId: scope.id, email: value })) setEmail('');
      };
      const kind = t('scope.' + scope.scope);
      return h('div', { className: 'tmm-members' },
        h('h3', { className: 'tmm-h3' }, t('members')),
        members ? members.map((m) => {
          const mine = isMe(me, m);
          return h('div', { key: m.id, className: 'tmm-member', 'data-member': m.id },
            h('span', { className: 'tmm-member-name', title: m.email || m.id }, (m.email || m.id) + (mine ? t('you') : '')),
            h('span', { className: 'tmm-member-role', 'data-role': m.role }, t(m.role)),
            canManage ? h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm tmm-btn-quiet', disabled: busy, 'data-action': m.role === 'admin' ? 'drop-admin' : 'make-admin',
              onClick: () => act({ op: 'setRole', datasetId: scope.id, userId: m.id, role: m.role === 'admin' ? 'writer' : 'admin' }) }, t(m.role === 'admin' ? 'dropAdmin' : 'makeAdmin')) : null,
            canManage && !mine ? h(ConfirmButton, { small: true, quiet: true, label: t('remove'), confirmLabel: t('confirmRemove'), busy,
              onConfirm: () => act({ op: 'removeMember', datasetId: scope.id, userId: m.id }) }) : null);
        }) : h('div', { className: 'tmm-member', 'aria-hidden': true }, h('span', { className: 'tmm-skel-bar' })),
        canManage ? h('form', { className: 'tmm-row', onSubmit: add },
          h('input', { className: 'tmm-input', type: 'email', value: email, maxLength: 320, placeholder: t('memberEmail'), 'aria-label': t('memberEmail'), onChange: (e) => setEmail(e.target.value) }),
          h('button', { type: 'submit', className: 'tmm-btn', disabled: busy || !email.trim() }, t('addMember'))) : null,
        members && members.some((m) => isMe(me, m)) ? h('div', { className: 'tmm-members-foot' },
          h(ConfirmButton, { small: true, quiet: true, label: t('leave', { kind }), confirmLabel: t('confirmLeave'), busy,
            onConfirm: () => act({ op: 'leave', datasetId: scope.id }, { overview: true }) })) : null);
    }

    /** One memory space: name, kind, number of memories, "Manage memories"; team and project spaces also show their members. */
    function ScopeCard({ t, scope, entry, me, canManage, busy, act, onManage }) {
      const count = entry && typeof entry.count === 'number' ? entry.count : null;
      return h('div', { className: 'tmm-card', 'data-scope': scope.id },
        h('div', { className: 'tmm-card-head' },
          h('span', { className: 'tmm-name', title: scope.label }, scopeName(t, scope)),
          h('span', { className: 'tmm-badge' }, t('scope.' + scope.scope)),
          h('span', { className: 'tmm-count' }, count === null ? '' : t('count', { n: count })),
          h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', 'data-action': 'manage', onClick: onManage }, t('manage'))),
        isShared(scope) ? h(Members, { t, scope, members: entry ? entry.members : undefined, me, canManage, busy, act }) : null);
    }

    /** The memories of one space in a drawer: add, search, edit, delete; admins can delete the whole space. */
    function ScopeDrawer({ t, scope, entry, detail, canManage, busy, act, notice, onClose }) {
      const [query, setQuery] = useState('');
      const [results, setResults] = useState(null);
      const [searching, setSearching] = useState(false);
      const alive = useRef(true);
      useEffect(() => () => { alive.current = false; }, []);
      const [searchError, setSearchError] = useState(null);
      const search = async (event) => {
        event.preventDefault();
        if (!query.trim()) return;
        setSearching(true);
        try {
          const payload = await callApi({ op: 'search', query: query.trim(), datasetIds: [scope.id] });
          if (alive.current) { setResults(payload.results || []); setSearchError(null); }
        } catch (error) {
          if (alive.current) setSearchError(errorText(t, error));
        } finally { if (alive.current) setSearching(false); }
      };
      const items = detail ? detail.items || [] : null;
      const oldFormat = items ? items.filter((i) => i.format !== 2).length : 0;
      const placeholder = useQuietReveal(items === null, 200, 400);
      const count = entry && typeof entry.count === 'number' ? entry.count : null;
      const shown = searchError ? { tone: 'error', text: searchError } : notice;
      return h(WbDrawer, {
        title: scopeName(t, scope), subtitle: t('scope.' + scope.scope) + (count === null ? '' : ' · ' + t('count', { n: count })),
        size: 'lg', className: 'tmm-drawer', closeLabel: t('close'), onClose,
        footerLead: isShared(scope) && canManage ? h(ConfirmButton, { label: t('deleteScope', { kind: t('scope.' + scope.scope) }), confirmLabel: t('confirmDeleteScope'), busy,
          onConfirm: () => act({ op: 'deleteScope', datasetId: scope.id }, { overview: true, close: true }) }) : null,
      },
      h('div', { className: 'tmm-notice', 'data-tone': shown ? shown.tone : undefined, role: shown && shown.tone === 'error' ? 'alert' : 'status' }, shown ? shown.text : ''),
      h(AddMemory, { t, scope, busy, act }),
      oldFormat ? h(Upgrade, { t, scope, count: oldFormat, busy, act }) : null,
      h('form', { className: 'tmm-row', onSubmit: search },
        h('input', { className: 'tmm-input', type: 'search', value: query, maxLength: 2000, placeholder: t('search'), 'aria-label': t('search'), onChange: (e) => setQuery(e.target.value) }),
        h('button', { type: 'submit', className: 'tmm-btn', disabled: searching || !query.trim() }, t('searchBtn')),
        results ? h('button', { type: 'button', className: 'tmm-btn', onClick: () => { setResults(null); setQuery(''); setSearchError(null); } }, t('clearSearch')) : null),
      results
        ? h('div', { className: 'tmm-results' }, results.length ? results.map((r, i) => h('div', { key: (r.id || '') + i, className: 'tmm-result' },
          r.entry && r.entry.title ? h('span', { className: 'tmm-item-title' }, r.entry.title) : null,
          r.entry && r.entry.description ? h('p', { className: 'tmm-item-desc' }, r.entry.description) : null,
          h('p', { className: 'tmm-item-text' }, r.text))) : h('p', { className: 'tmm-hint' }, t('noResults')))
        : h('div', { className: 'tmm-items' }, items
          ? items.map((item) => h(Item, { key: item.id, t, item, busy, act, scope }))
          : placeholder ? [0, 1, 2].map((i) => h('div', { key: i, className: 'tmm-skel-item', 'aria-hidden': true })) : null));
    }

    function EndpointForm({ t, value, busy, onSave, onCancel }) {
      const [text, setText] = useState(value || '');
      return h('form', { className: 'tmm-col', onSubmit: (e) => { e.preventDefault(); onSave(text.trim()); } },
        h('label', { className: 'tmm-col' }, h('span', { className: 'tmm-hint' }, t('endpoint')),
          h('div', { className: 'tmm-row' },
            h('input', { className: 'tmm-input', value: text, maxLength: 2048, placeholder: 'https://', autoFocus: true, onChange: (e) => setText(e.target.value) }),
            h('button', { type: 'submit', className: 'tmm-btn tmm-btn-primary', disabled: busy || !text.trim() }, t('saveEndpoint')),
            onCancel ? h('button', { type: 'button', className: 'tmm-btn', disabled: busy, onClick: onCancel }, t('cancel')) : null)),
        h('span', { className: 'tmm-hint' }, t('endpointHint')));
    }

    function Page({ t, embedded, ads }) {
      const [cached] = useState(readPageCache);
      const [state, setState] = useState(cached ? cached.overview : null);
      const [summary, setSummary] = useState(cached ? cached.summary : {});
      const [busy, setBusy] = useState(false);
      const [notice, setNotice] = useState(null);
      const [openId, setOpenId] = useState(null);
      const [details, setDetails] = useState({});
      const [teamForm, setTeamForm] = useState(false);
      const [teamName, setTeamName] = useState('');
      const [editEndpoint, setEditEndpoint] = useState(false);
      const alive = useRef(true);
      const stateRef = useRef(state);
      stateRef.current = state;
      // Only data that came from the service is written back to the cache (never the cached copy itself or an error fallback).
      const fromService = useRef(false);
      useEffect(() => () => { alive.current = false; }, []);
      useEffect(() => {
        if (!fromService.current || !state || !state.configured) return;
        cacheStore().write(PAGE_CACHE_KEY, { overview: state, summary });
      }, [state, summary]);

      const loadSummary = useCallback(async () => {
        try {
          const payload = await callApi({ op: 'summary' });
          if (alive.current) setSummary(payload.scopes || {});
        } catch (_error) { /* counts and members keep their last values */ }
      }, []);
      const load = useCallback(async (fresh) => {
        try {
          const payload = await callApi({ op: 'overview', fresh: Boolean(fresh) });
          if (!alive.current) return false;
          fromService.current = true;
          if (!payload.configured) cacheStore().remove(PAGE_CACHE_KEY);
          // Another account answered: the cached counts and members are not theirs.
          const previous = stateRef.current;
          if (previous && previous.me && payload.me && previous.me.email !== payload.me.email) setSummary({});
          setState(payload);
          if (fresh) setNotice(null);
          return Boolean(payload.configured);
        } catch (error) {
          if (alive.current) { setState((s) => s || { configured: true, scopes: [] }); setNotice({ tone: 'error', text: errorText(t, error) }); }
          return false;
        }
      }, [t]);
      const refresh = useCallback(async (fresh) => { if (await load(fresh)) await loadSummary(); }, [load, loadSummary]);
      useEffect(() => { refresh(false); }, [refresh]);
      const [focusTick, setFocusTick] = useState(0);
      useEffect(() => {
        const listener = () => setFocusTick((n) => n + 1);
        focus.listeners.add(listener);
        return () => { focus.listeners.delete(listener); };
      }, []);

      const loadDetail = useCallback(async (scope) => {
        try {
          const payload = await callApi({ op: 'items', datasetId: scope.id });
          const owner = stateRef.current && stateRef.current.me;
          if (owner && owner.id) cacheStore().write(itemsCacheKey(owner, scope.id), payload.items);
          if (alive.current) {
            setDetails((d) => ({ ...d, [scope.id]: { items: payload.items } }));
            // The list holds the newest 100: below that it is the whole space, so the card count follows it.
            if (payload.items.length < 100) setSummary((s) => ({ ...s, [scope.id]: { ...(s[scope.id] || {}), count: payload.items.length } }));
          }
          return payload.items;
        } catch (error) {
          if (alive.current) setNotice({ tone: 'error', text: errorText(t, error) });
          return null;
        }
      }, [t]);

      const scopes = (state && state.scopes) || [];
      const me = state && state.me ? state.me : null;
      const memberEntry = (scope) => summary[scope.id];
      const canManage = (scope) => {
        if (!isShared(scope)) return true;
        const entry = memberEntry(scope);
        return Boolean(entry && entry.members && entry.members.some((m) => isMe(me, m) && m.role === 'admin'));
      };
      /** Run one action; options: ok (notice), items (scope whose list to reread), overview (reload spaces and summary), close (drawer). */
      const act = async (body, options = {}) => {
        setBusy(true);
        try {
          const payload = await callApi(body);
          if (!alive.current) return true;
          const okText = typeof options.ok === 'function' ? options.ok(payload) : options.ok;
          setNotice(okText ? { tone: 'ok', text: okText } : null);
          if (Array.isArray(payload.members) && body.datasetId) {
            setSummary((s) => ({ ...s, [body.datasetId]: { ...(s[body.datasetId] || {}), members: payload.members } }));
          }
          if ((body.op === 'deleteScope' || body.op === 'leave') && body.datasetId) cacheStore().remove(itemsCacheKey(stateRef.current && stateRef.current.me, body.datasetId));
          if (options.close) setOpenId(null);
          if (options.overview) await refresh(true);
          const scope = options.items;
          if (scope) {
            // The service stores a new memory a moment after it answers: read the list again until it shows up.
            const before = new Set((((details[scope.id] || {}).items) || []).map((i) => i.id));
            const changed = (list) => !list || list.some((i) => !before.has(i.id));
            let list = await loadDetail(scope);
            for (let tries = 0; (body.op === 'add' || body.op === 'edit' || body.op === 'upgrade') && !changed(list) && tries < 6 && alive.current; tries += 1) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
              list = await loadDetail(scope);
            }
          }
          return true;
        } catch (error) {
          if (alive.current) setNotice({ tone: 'error', text: errorText(t, error) });
          return false;
        } finally {
          if (alive.current) setBusy(false);
        }
      };
      const openScope = useCallback((scope) => {
        setNotice(null);
        setOpenId(scope.id);
        // The last list kept for this account shows at once; the service's answer replaces it.
        const kept = readItemsCache(stateRef.current && stateRef.current.me, scope.id);
        if (kept) setDetails((d) => (d[scope.id] ? d : { ...d, [scope.id]: { items: kept } }));
        loadDetail(scope);
      }, [loadDetail]);
      useEffect(() => {
        if (!focus.datasetId || !state || !state.scopes) return;
        const scope = state.scopes.find((s) => s.id === focus.datasetId);
        focus.datasetId = null;
        if (scope) openScope(scope);
      }, [focusTick, state, openScope]);
      const saveEndpoint = async (value) => {
        if (await act({ op: 'setEndpoint', endpoint: value })) { setEditEndpoint(false); await refresh(true); }
      };

      const myEmail = me ? me.email : null;
      const statusState = state && state.status ? state.status.state : 'unknown';
      const groups = [
        { key: 'personal', title: t('personal'), items: scopes.filter((s) => s.scope === 'personal' || s.scope === 'personal_project') },
        { key: 'projects', title: t('projects'), items: scopes.filter((s) => s.scope === 'project') },
        { key: 'teams', title: t('teams'), items: scopes.filter((s) => s.scope === 'team'), team: true },
      ];
      const placeholder = useQuietReveal(!state, 200, 400);
      const openScopeObject = openId ? scopes.find((s) => s.id === openId) : null;
      // 推荐位（FDE-8）只放在侧栏「记忆」页右下角；设置页里嵌入的同一页面不放。ai2e 未提供服务时不显示。
      let AdSlot = null;
      if (!embedded && typeof ads === 'function') { try { const service = ads(); AdSlot = service && typeof service.AdSlot === 'function' ? service.AdSlot : null; } catch (_error) { AdSlot = null; } }

      return h('div', { className: 'tmm-page', 'data-embedded': embedded ? 'true' : undefined }, h('style', null, STYLE),
        h('div', { className: 'tmm-scroll' }, h('div', { className: 'tmm-content' },
          h('div', { className: 'tmm-head' },
            embedded ? null : h('h1', { className: 'tmm-h1' }, t('title')),
            h('span', { className: 'tmm-account', title: state && state.endpoint ? state.endpoint : '' },
              state && state.configured ? h('span', { className: 'tmm-dot', 'data-state': statusState }) : null,
              state && state.configured ? (myEmail ? t('account', { email: myEmail }) : statusState === 'error' ? t('disconnected') : '') : ''),
            state && state.configured && !editEndpoint ? h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => setEditEndpoint(true) }, t('changeEndpoint')) : null,
            h('button', { type: 'button', className: 'tmm-icon-btn', title: t('refresh'), 'aria-label': t('refresh'), disabled: busy, onClick: () => {
              refresh(true);
              if (openScopeObject) loadDetail(openScopeObject);
            } }, h(RefreshIcon))),
          h('div', { className: 'tmm-notice', 'data-tone': notice ? notice.tone : undefined, role: notice && notice.tone === 'error' ? 'alert' : 'status' }, notice && !openScopeObject ? notice.text : ''),
          state && (!state.configured || editEndpoint)
            ? h(EndpointForm, { t, value: state.endpoint, busy, onSave: saveEndpoint, onCancel: state.configured ? () => setEditEndpoint(false) : null })
            : null,
          placeholder ? h('div', { className: 'tmm-section', 'aria-hidden': true }, h('div', { className: 'tmm-grid' },
            [0, 1, 2].map((i) => h('div', { key: i, className: 'tmm-skel' }, h('div', { className: 'tmm-skel-bar' }))))) : null,
          !placeholder && state && state.configured && !editEndpoint ? h(React.Fragment, null,
            h('div', { className: 'tmm-switch' },
              h('label', null, h('input', { type: 'checkbox', checked: Boolean(state.review && state.review.enabled), disabled: busy,
                onChange: async (e) => { const enabled = e.target.checked; if (await act({ op: 'setAutoReview', enabled })) await load(false); } }), t('autoReview')),
              state.review && state.review.last ? h('span', null, t('lastReview', {
                time: new Date(state.review.last.at).toLocaleString(),
                result: !state.review.last.ok ? t('reviewFailed') : state.review.last.saved ? t('reviewSaved', { n: state.review.last.saved }) : t('reviewNone'),
              })) : null),
            groups.map((group) => (group.items.length || group.team) ? h('div', { key: group.key, className: 'tmm-section', 'data-group': group.key },
              h('div', { className: 'tmm-section-head' }, h('h2', { className: 'tmm-h2' }, group.title),
                group.team && !teamForm ? h('button', { type: 'button', className: 'tmm-btn tmm-btn-sm', disabled: busy, onClick: () => setTeamForm(true) }, t('newTeam')) : null),
              group.team && teamForm ? h('form', { className: 'tmm-row', style: { marginBottom: '8px' }, onSubmit: async (e) => {
                e.preventDefault();
                if (teamName.trim() && await act({ op: 'createTeam', name: teamName.trim() }, { overview: true })) { setTeamForm(false); setTeamName(''); }
              } },
              h('input', { className: 'tmm-input', value: teamName, maxLength: 60, autoFocus: true, placeholder: t('teamName'), 'aria-label': t('teamName'), onChange: (e) => setTeamName(e.target.value) }),
              h('button', { type: 'submit', className: 'tmm-btn tmm-btn-primary', disabled: busy || !teamName.trim() }, t('create')),
              h('button', { type: 'button', className: 'tmm-btn', disabled: busy, onClick: () => { setTeamForm(false); setTeamName(''); } }, t('cancel'))) : null,
              h('div', { className: 'tmm-grid' }, group.items.map((scope) => h(ScopeCard, {
                key: scope.id, t, scope, entry: memberEntry(scope), me, canManage: canManage(scope), busy, act, onManage: () => openScope(scope),
              })))) : null)) : null,
          AdSlot ? h('div', { className: 'tmm-ad' }, h(AdSlot, { placement: 'memory-page' })) : null)),
        openScopeObject ? h(ScopeDrawer, {
          key: openScopeObject.id, t, scope: openScopeObject, entry: memberEntry(openScopeObject), detail: details[openScopeObject.id],
          canManage: canManage(openScopeObject), busy, act, notice, onClose: () => setOpenId(null),
        }) : null);
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'team-memory: dictionaries');
        const tBound = ctx.locale.bind(NS);
        const t = (key, vars) => tBound(key, vars);
        // Left sidebar entry「记忆」opens the full page; the same page is also in「设置 → 记忆」and the component settings.
        const ads = () => (ctx.get ? ctx.get('workbenchAds') : null);
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS, inject: () => ({ t, ads }) }, Page));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 63, locale: NS, label: () => tBound('panel'),
        }, PanelIcon));
        ctx.effect(() => () => {
          try {
            if (ctx.layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) ctx.layout.selectPanel(null);
          } catch (_error) { /* layout already gone */ }
        }, 'team-memory: release panel');
        // Opening the ai2e component page is optional (restricted peers lack the service).
        const settingsNavigation = () => {
          try {
            const navigation = ctx.get && ctx.get('workbenchSettingsNavigation');
            return navigation && typeof navigation.openComponent === 'function' ? navigation : null;
          } catch (_error) { return null; }
        };
        host.openGlobal = () => {
          try { const navigation = ctx.get && ctx.get('workbenchSettingsNavigation'); return Boolean(navigation && typeof navigation.openGlobal === 'function' && navigation.openGlobal()); } catch (_error) { return false; }
        };
        host.openSession = (sessionId) => {
          try { const workspace = ctx.get && ctx.get('uiWorkspace'); if (workspace && typeof workspace.openSession === 'function') workspace.openSession(sessionId); } catch (_error) { /* not available */ }
        };
        ctx.effect(() => () => { host.openGlobal = null; host.openSession = null; }, 'team-memory: host navigation');
        const Settings = ({ view, t: tt }) => (view === 'summary' ? tt('settingsSummary') : h(Page, { t: tt, embedded: true }));
        const injectSettings = () => ({ t });
        try { ctx.slots.inject('settings.section.icon', () => ctx.slots.register({ name: 'settings.section.icon', id: PKG }, PanelIcon)); } catch (_error) { /* legacy host: no section icon slot */ }
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: PKG, order: 175, locale: NS, label: () => tBound('title'), inject: injectSettings,
        }, Settings));
        ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({
          name: 'workbench.component.settings', key: ROW_ID, locale: NS, inject: injectSettings,
        }, Settings));
        for (const bundle of [WORKBENCH, PKG]) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config', key: bundle + '#' + ROW_ID, locale: NS, inject: injectSettings,
          }, Settings));
        }
        ctx.effect(() => {
          if (typeof document === 'undefined') return () => {};
          const style = document.createElement('style');
          style.setAttribute('data-team-memory', 'conversation');
          style.textContent = BAR_STYLE + '\n' + '.tmm-chevron{flex:none;color:var(--dsw-alias-label-secondary);transition:transform .15s ease}@media (prefers-reduced-motion:reduce){.tmm-chevron{transition:none}}';
          document.head.appendChild(style);
          return () => { style.remove(); };
        }, 'team-memory: conversation styles');
        const openPage = (datasetId) => {
          requestFocus(datasetId);
          try { ctx.layout.selectPanel(PANEL_ID); return; } catch (_error) { /* layout unavailable: fall back to settings */ }
          const navigation = settingsNavigation();
          if (navigation) navigation.openComponent(ROW_ID);
        };
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: 'team-memory/turn-bar', order: 95, locale: NS,
          inject: (sessionId) => ({ t, sessionId: typeof sessionId === 'string' ? sessionId : null, openPage }),
        }, TurnBar));
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions', id: 'team-memory/save', order: 95, locale: NS,
          inject: (sessionId) => ({ t, sessionId: typeof sessionId === 'string' ? sessionId : null }),
        }, SaveReply));
      },
    };
  },
});
