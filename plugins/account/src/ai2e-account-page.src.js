    // ---------- account page (A4A-2137): plan, usage and Agents as an ai2e main page ----------
    // Inlined into client.js by scripts/build.mjs; shares React, h, WB_CSS and the formatters above.
    /*@@MODULE ../ui-kit/src/wb-icons.js as WbIcons@@*/
    const ACCOUNT_ROUTE = 'api/ai2e.account';
    /** Panel id of the main page and its sidebar entry; ai2e navigation lists this id. */
    const ACCOUNT_PANEL_ID = '@ai4a/account:ai2e';
    const LOADING_REVEAL_MS = 300;
    const AWAIT_MS = 10 * 60_000;
    const AWAIT_POLL_MS = 15_000;
    /**
     * Desktop's Browser tab is an Electron webview, which a site's X-Frame-Options / frame-ancestors do not block;
     * Web's is an iframe, so there only pages the Host found embeddable open in it.
     */
    const desktopBrowser = () => {
      const carrier = globalThis.dshDesktop;
      return Boolean(carrier && carrier.protocolVersion === 1 && carrier.browser);
    };
    /** `{ open(url), noFrame }` for ai2e links: `open` shows a URL in the in-app Browser tab, or is undefined. */
    let linkContext;
    const LinkContext = () => (linkContext ??= React.createContext({}));
    function canOpenInApp(links, href) {
      if (!links.open || !href) return false;
      if (desktopBrowser()) return true;
      // Framing is decided per page, so a query (`?tab=subscription&group=…`) does not change it.
      const page = (u) => { try { const x = new URL(u); return x.origin + x.pathname; } catch (_error) { return u; } };
      return Array.isArray(links.noFrame) && !links.noFrame.some((u) => page(u) === page(href));
    }
    /** Click handler that opens a ai2e link in the in-app Browser; modifier clicks keep the new-window default. */
    function inAppClick(links, href, after) {
      return (e) => {
        if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) && canOpenInApp(links, href)) {
          e.preventDefault();
          openSignedIn(links.open, href).catch(() => { window.open(href, '_blank', 'noopener,noreferrer'); });
        }
        after?.();
      };
    }
    /**
     * Open an ai2e page in the in-app Browser already signed in as the DSH account: the Host asks ai2e for a one-time
     * sign-in link that lands on `href`. Without one (older site, read-only authorization, signed out) `href` opens
     * as is. Rejects when the in-app Browser is unavailable.
     */
    function openSignedIn(open, href) {
      return accountPost({ action: 'web.login', href }).then((res) => {
        const url = res && res.ok && typeof res.url === 'string' ? res.url : href;
        return open(url);
      });
    }
    Object.assign(zh, {
      'account.title': 'AI2E 账户',
      'account.open': '更多信息',
      'account.tab.plan': '套餐',
      'account.tab.usage': '用量',
      'account.tab.agents': '密钥',
      'account.loading': '加载中…',
      'account.retry': '重试',
      'account.reason.unavailable': '需要启用「ai2e-auth」组件。',
      'account.reason.login': '请在侧栏账号菜单登录 AI4A 账号并授权 AI2E。',
      'account.reason.mcp-disabled': 'AI2E 未开启 MCP 接入，请联系管理员。',
      'account.reason.error': '读取失败，请重试。',
      'account.reason.readonly': '需要读写授权：在账号菜单重新授权 AI2E 并选择「读写」。',
      'account.reason.invalid': '请求无效。',
      'account.reason.busy': '正在处理上一次操作。',
      'account.updated': '更新于 {time}',
      'plan.current': '当前套餐',
      'plan.none': '未订阅',
      'plan.expires': '到期 {date}（剩余 {days} 天）',
      'plan.balance': '余额',
      'plan.paymentOff': '支付暂不可用，暂不显示已购套餐与余额。',
      'plan.updated': '已更新为 AI2E 最新入账。',
      'plan.month': '/ 月',
      'plan.months': '/ {n} 个月',
      'plan.week': '/ 周',
      'plan.weeks': '/ {n} 周',
      'plan.year': '/ 年',
      'plan.years': '/ {n} 年',
      'plan.days': '/ {n} 天',
      'plan.unpriced': '未定价',
      'plan.action.open': '开通',
      'plan.offers': '开通套餐',
      'plan.duration': '时长',
      'plan.rate': '倍率 ×{rate}',
      'plan.limits': '日 {daily} · 周 {weekly} · 月 {monthly}',
      'plan.official': '以官网价格为准',
      'plan.platform.anthropic': 'Claude',
      'plan.platform.openai': 'Codex',
      'plan.platform.other': '其他',
      'plan.action.renew': '续费',
      'plan.action.recharge': '充值',
      'plan.more': '更多套餐',
      'plan.awaiting': '支付结果以 AI2E 入账为准，回到此页后自动刷新。',
      'plan.subscriptions': '订阅',
      'plan.daily': '每日',
      'plan.weekly': '每周',
      'plan.monthly': '每月',
      'plan.unlimited': '不限',
      'usage.range.today': '今天',
      'usage.range.7d': '7 天',
      'usage.range.30d': '30 天',
      'usage.cost': '扣减',
      'usage.requests': '请求',
      'usage.tokens': 'Tokens',
      'usage.unknown': '价格未知',
      'usage.unknownCount': '{n} 次',
      'usage.unknownSuffix': '+{n} 次未知',
      'usage.unknownOnly': '未知',
      'usage.rest': '未细分',
      'usage.wallet': '余额扣减',
      'usage.plan': '套餐用量',
      'usage.planCost': '套餐 {value}',
      'usage.restHint': '其他应用使用的 Key 只能读到合计，无法按模型、按天细分',
      'usage.date': '日期',
      'usage.check.mismatch': '明细超出 AI2E 合计，可能有新调用写入，请刷新。',
      'usage.byModel': '按模型',
      'usage.byGroup': '按分组',
      'usage.group': '分组',
      'usage.planGroups': '订阅分组',
      'usage.byAgent': '按密钥',
      'usage.byDay': '按天',
      'usage.model': '模型',
      'usage.agent': 'Key',
      'usage.otherKey': '其他',
      'agent.status.active': '运行中',
      'agent.status.inactive': '已停用',
      'agent.status.quota_exhausted': '预算用尽',
      'agent.status.expired': '已过期',
      'agent.status.unknown': '未知',
      'agent.route.disabled': '本机线路已停用', 'agent.route.missing': '未同步到 DSH 的“设置－模型”',
      'agent.route.enabled': '本机线路已启用',
      'agent.dsh': 'DSH',
      'agent.fiveHour': '5 小时上限', 'agent.name': '名称', 'agent.status': '状态', 'agent.limits': '限额', 'agent.switch': '操作',
      'agent.budget': '总预算',
      'agent.daily': '每日上限',
      'agent.weekly': '每周上限',
      'agent.groupsFailed': '可添加密钥的分组读取失败。',
      'agent.expiredHint': '已过期，无法启用。',
      'agent.noBudget': '未设预算',
      'agent.used': '已用 {value}',
      'agent.lastUsed': '最近调用 {date}',
      'agent.stopped': '已达预算或限额，调用已停止。',
      'agent.status.limited': '限额用尽',
      'agent.none': '没有可创建密钥的分组，请联系管理员开放分组。',
      'agent.create': '创建密钥',
      'agent.createDo': '创建',
      'agent.createPending': '名称和可选设置仅作本次草稿，创建时不会提交，关闭即丢弃。',
      'agent.draft.fiveHour': '5 小时上限（草稿，USD）', 'agent.draft.daily': '每日上限（草稿，USD）', 'agent.draft.weekly': '每周上限（草稿，USD）',
      'agent.creating': '创建中…',
      'agent.protocol': 'Agent 协议',
      'agent.group': '分组',
      'agent.createBudget': '预算 (USD)',
      'agent.unlimited': '不限',
      'agent.goRecharge': '去充值',
      'agent.budgetFailed': '预算未设置：{reason}',
      'agent.budgetNoKey': '没有找到新建的密钥',
      'agent.editBudget': '编辑设置',
      'agent.siteSettings': '在 AI2E 网站编辑名称、分组、IP、有效期与用量重置',
      'agent.siteSettingsHint': '这些设置尚未接入本地编辑，请前往 AI2E 密钥页面选择此密钥。',
      'agent.enable': '启用',
      'agent.disable': '停用',
      'agent.toggle': '启用 {name}',
      'agent.save': '保存',
      'agent.cancel': '取消',
      'agent.saving': '保存中…',
      'agent.invalid': '请输入不小于 0 的数字。',
      'agent.saved': '已保存。', 'agent.syncPending': '已保存到 AI2E；未同步到 DSH 的“设置－模型”，请在此密钥行重试同步。',
      'agent.draftTitle': '待接入设置 · 本次编辑草稿',
      'agent.pending': '以下设置仅保留本次草稿，不会保存到 AI2E；关闭后丢弃。',
      'agent.saveSupported': '仅保存状态与额度',
      'agent.partialSaved': '仅状态与四项额度已保存到 AI2E；名称、分组、IP、有效期草稿未保存，用量未重置。',
      'agent.resetUsed': '重置总量 / 窗口用量',
      'agent.resetUnavailable': '尚未接入，不能重置AI2E用量',
      'agent.resetMeaning': '重置指清零上游密钥的总额度或限流窗口计数，不是退款，也不会删除账单或历史记录。当前不支持，不会执行任何操作。',
      'agent.advanced': '高级设置', 'agent.pendingBadge': '待接入', 'agent.usageSummary': '已用量',
      'agent.draft.name': '名称',
      'agent.draft.groupId': '分组',
      'agent.draft.ipAllow': 'IP 白名单（草稿）',
      'agent.draft.ipDeny': 'IP 黑名单（草稿）',
      'agent.draft.expiry': '有效期（日期草稿，待接入时区）',
      'agent.opened': '已添加 {name} 密钥，可在输入框模型选择器中选用。',
      'agent.openExists': '{name} 已有密钥。',
      'agent.openFailed': '{name} 添加密钥失败。',
      'agent.openFailed.INSUFFICIENT_BALANCE': '{name} 添加密钥失败：余额不足，按量计费分组需要先充值。',
      'agent.openFailed.SUBSCRIPTION_REQUIRED': '{name} 添加密钥失败：没有该分组的有效订阅。',
      'agent.openFailed.USAGE_LIMIT_EXCEEDED': '{name} 添加密钥失败：该订阅当前周期额度已用完。',
      'agent.openFailed.GROUP_UNAVAILABLE': '{name} 添加密钥失败：该分组当前不可用。',
      'agent.openFailed.NO_MODELS': '{name} 添加密钥失败：该分组没有可用模型。',
      'agent.partial': '只显示了前 {n} 个密钥。',
      'agent.delete': '删除',
      'agent.deleteConfirm': '同时删除 AI2E 网站上的所选密钥及其 DSH 模型线路，使用这些密钥的应用将无法再调用。',
      'agent.selectAll': '全选密钥', 'agent.select': '选择 {name}', 'agent.selectedCount': '已选 {n} 个', 'agent.clearSelection': '清除选择', 'agent.deleteSelected': '删除 {n} 个密钥', 'agent.deleteTitle': '删除 {n} 个密钥？', 'agent.deleteResult': '已删除 {ok} 个，失败 {failed} 个。',
      'agent.deleteYes': '确认删除',
      'agent.deleting': '删除中…',
      'agent.deleted': '已删除 {name}。',
      'agent.routesRemoved': '{n} 条模型线路的密钥已在 AI2E 网站删除，已从模型设置中移除。',
      'agent.routesAdded': '已为 AI2E 网站上新建的 {n} 个密钥添加模型线路。',
    });
    Object.assign(en, {
      'account.title': 'AI2E account',
      'account.open': 'More info',
      'account.tab.plan': 'Plan',
      'account.tab.usage': 'Usage',
      'account.tab.agents': 'Keys',
      'account.loading': 'Loading…',
      'account.retry': 'Retry',
      'account.reason.unavailable': 'Enable the "ai2e-auth" component.',
      'account.reason.login': 'Sign in to your AI4A account and authorize AI2E from the sidebar account menu.',
      'account.reason.mcp-disabled': 'AI2E has MCP access turned off. Contact the administrator.',
      'account.reason.error': 'Could not load. Try again.',
      'account.reason.readonly': 'Read-write access is required: re-authorize AI2E in the account menu and choose read-write.',
      'account.reason.invalid': 'Invalid request.',
      'account.reason.busy': 'The previous operation is still running.',
      'account.updated': 'Updated {time}',
      'plan.current': 'Current plan',
      'plan.none': 'No subscription',
      'plan.expires': 'Expires {date} ({days} days left)',
      'plan.balance': 'Balance',
      'plan.paymentOff': 'Payment is unavailable, so purchased plans and balance are not shown.',
      'plan.updated': 'Updated from ai2e.',
      'plan.month': '/ month',
      'plan.months': '/ {n} months',
      'plan.week': '/ week',
      'plan.weeks': '/ {n} weeks',
      'plan.year': '/ year',
      'plan.years': '/ {n} years',
      'plan.days': '/ {n} days',
      'plan.unpriced': 'Not priced',
      'plan.action.open': 'Get',
      'plan.offers': 'Plans',
      'plan.duration': 'Duration',
      'plan.rate': 'Rate ×{rate}',
      'plan.limits': 'Day {daily} · Week {weekly} · Month {monthly}',
      'plan.official': 'Prices on the official site prevail',
      'plan.platform.anthropic': 'Claude',
      'plan.platform.openai': 'Codex',
      'plan.platform.other': 'Other',
      'plan.action.renew': 'Renew',
      'plan.action.recharge': 'Top up',
      'plan.more': 'More plans',
      'plan.awaiting': 'Payment counts once AI2E records it; this page refreshes when you come back.',
      'plan.subscriptions': 'Subscriptions',
      'plan.daily': 'Daily',
      'plan.weekly': 'Weekly',
      'plan.monthly': 'Monthly',
      'plan.unlimited': 'Unlimited',
      'usage.range.today': 'Today',
      'usage.range.7d': '7 days',
      'usage.range.30d': '30 days',
      'usage.cost': 'Charged',
      'usage.requests': 'Requests',
      'usage.tokens': 'Tokens',
      'usage.unknown': 'Unknown price',
      'usage.unknownCount': '{n}',
      'usage.unknownSuffix': '+{n} unknown',
      'usage.unknownOnly': 'Unknown',
      'usage.rest': 'Not split',
      'usage.wallet': 'Charged to balance',
      'usage.plan': 'Plan usage',
      'usage.planCost': 'Plan {value}',
      'usage.restHint': 'Keys used by other apps report totals only and cannot be split by model or day',
      'usage.date': 'Date',
      'usage.check.mismatch': 'Details exceed the AI2E total; new calls may have arrived. Refresh.',
      'usage.byModel': 'By model',
      'usage.byGroup': 'By group',
      'usage.group': 'Group',
      'usage.planGroups': 'Subscription groups',
      'usage.byAgent': 'By key',
      'usage.byDay': 'By day',
      'usage.model': 'Model',
      'usage.agent': 'Key',
      'usage.otherKey': 'Other',
      'agent.status.active': 'Running',
      'agent.status.inactive': 'Stopped',
      'agent.status.quota_exhausted': 'Budget used up',
      'agent.status.expired': 'Expired',
      'agent.status.unknown': 'Unknown',
      'agent.route.disabled': 'Local route disabled', 'agent.route.missing': 'Not synced to DSH Settings → Models',
      'agent.route.enabled': 'Local route enabled',
      'agent.dsh': 'DSH',
      'agent.fiveHour': '5-hour limit', 'agent.name': 'Name', 'agent.status': 'Status', 'agent.limits': 'Limits', 'agent.switch': 'Actions',
      'agent.budget': 'Budget',
      'agent.daily': 'Daily limit',
      'agent.weekly': 'Weekly limit',
      'agent.groupsFailed': 'Could not load the groups you can add keys for.',
      'agent.expiredHint': 'Expired; cannot be enabled.',
      'agent.noBudget': 'No budget',
      'agent.used': '{value} used',
      'agent.lastUsed': 'Last call {date}',
      'agent.stopped': 'Budget or limit reached; calls are stopped.',
      'agent.status.limited': 'Limit reached',
      'agent.none': 'No group is available for a new key. Ask the administrator to grant one.',
      'agent.create': 'Create key',
      'agent.createDo': 'Create',
      'agent.createPending': 'Name and optional settings are session drafts only; not submitted and discarded on close.',
      'agent.draft.fiveHour': '5-hour limit (draft, USD)', 'agent.draft.daily': 'Daily limit (draft, USD)', 'agent.draft.weekly': 'Weekly limit (draft, USD)',
      'agent.creating': 'Creating…',
      'agent.protocol': 'Agent protocol',
      'agent.group': 'Group',
      'agent.createBudget': 'Budget (USD)',
      'agent.unlimited': 'No limit',
      'agent.goRecharge': 'Top up',
      'agent.budgetFailed': 'Budget not set: {reason}',
      'agent.budgetNoKey': 'the new key was not found',
      'agent.editBudget': 'Edit settings',
      'agent.siteSettings': 'Edit name, group, IP, expiry and usage resets on AI2E',
      'agent.siteSettingsHint': 'These settings are not available in this editor. Select this key on the AI2E keys page.',
      'agent.enable': 'Enable',
      'agent.disable': 'Disable',
      'agent.toggle': 'Enable {name}',
      'agent.save': 'Save',
      'agent.cancel': 'Cancel',
      'agent.saving': 'Saving…',
      'agent.invalid': 'Enter a number of 0 or more.',
      'agent.saved': 'Saved.', 'agent.syncPending': 'Saved to AI2E; not synced to DSH Settings → Models. Retry sync on this key row.',
      'agent.draftTitle': 'Pending settings · session draft',
      'agent.pending': 'These settings remain session drafts only; not saved to AI2E and discarded on close.',
      'agent.saveSupported': 'Save status and limits only',
      'agent.partialSaved': 'Only status and four limits saved to AI2E. Name, group, IP and expiry drafts were not saved; usage was not reset.',
      'agent.resetUsed': 'Reset total / window usage',
      'agent.resetUnavailable': 'Not connected; AI2E usage cannot be reset',
      'agent.resetMeaning': 'Reset means clearing upstream key quota or rate-window counters, not refunds or deleting bills or history. Unsupported: no action will run.',
      'agent.advanced': 'Advanced settings', 'agent.pendingBadge': 'Pending', 'agent.usageSummary': 'Usage',
      'agent.draft.name': 'Name',
      'agent.draft.groupId': 'Group',
      'agent.draft.ipAllow': 'IP allowlist (draft)',
      'agent.draft.ipDeny': 'IP denylist (draft)',
      'agent.draft.expiry': 'Expiry (date draft; timezone pending)',
      'agent.opened': 'Added a {name} key; pick it in the composer model picker.',
      'agent.openExists': '{name} already has a key.',
      'agent.openFailed': 'Could not add a {name} key.',
      'agent.openFailed.INSUFFICIENT_BALANCE': 'Could not add a {name} key: your balance is empty; pay-as-you-go groups need a top-up first.',
      'agent.openFailed.SUBSCRIPTION_REQUIRED': 'Could not add a {name} key: you have no active subscription for this group.',
      'agent.openFailed.USAGE_LIMIT_EXCEEDED': 'Could not add a {name} key: this subscription has used up its current allowance.',
      'agent.openFailed.GROUP_UNAVAILABLE': 'Could not add a {name} key: the group is not available.',
      'agent.openFailed.NO_MODELS': 'Could not add a {name} key: the group offers no models.',
      'agent.partial': 'Only the first {n} keys are shown.',
      'agent.delete': 'Delete',
      'agent.deleteConfirm': 'Selected keys are deleted on the AI2E website together with their DSH model routes. Apps using these keys can no longer call.',
      'agent.selectAll': 'Select all keys', 'agent.select': 'Select {name}', 'agent.selectedCount': 'Selected {n}', 'agent.clearSelection': 'Clear', 'agent.deleteSelected': 'Delete {n} keys', 'agent.deleteTitle': 'Delete {n} keys?', 'agent.deleteResult': 'Deleted {ok}; failed {failed}.',
      'agent.deleteYes': 'Delete key',
      'agent.deleting': 'Deleting…',
      'agent.deleted': 'Deleted {name}.',
      'agent.routesRemoved': '{n} model routes used keys deleted on the AI2E website and were removed from model settings.',
      'agent.routesAdded': 'Added model routes for {n} keys created on the AI2E website.',
    });

    const ACCOUNT_CSS = `
.s2aa-dialog{box-sizing:border-box;width:min(520px,calc(100vw - 32px));max-height:80vh;overflow:auto;padding:24px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.s2aa-editor-dialog{padding:0;overflow:hidden;max-height:min(80vh,760px)}
.s2aa-editor-dialog[open]{display:flex;flex-direction:column}.s2aa-editor-dialog .s2aa-dialog-header{padding:20px 24px;flex:none;border-bottom:1px solid var(--dsw-alias-border-l2)}.s2aa-editor-dialog .s2aa-dialog-header h3{margin:0}
.s2aa-editor{display:flex;flex-direction:column;min-height:0;overflow:hidden}.s2aa-editor-body{padding:20px 24px;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:18px}.s2aa-editor-section{display:flex;flex-direction:column;gap:16px;min-width:0}.s2aa-editor .s2aa-field{width:100%;gap:7px}.s2aa-editor .s2aa-field .wb-input{box-sizing:border-box;width:100%;height:36px}.s2aa-editor-footer{flex:none;padding:12px 24px 20px;border-top:1px solid var(--dsw-alias-border-l2)}.s2aa-editor-message{min-height:20px;margin-bottom:8px}.s2aa-editor-footer .s2aa-actions{justify-content:flex-end}.s2aa-editor-section .s2aa-link{overflow-wrap:anywhere}
.s2aa-create-submit{min-width:104px}.s2aa-create-pending{display:inline-flex;align-items:center;min-width:120px;visibility:hidden;animation:s2aa-pending-reveal 0s 300ms forwards}.s2aa-create-dots{display:inline-flex;width:24px;justify-content:space-evenly}.s2aa-create-dots>span{animation:s2aa-pending-dot 900ms ease-in-out infinite;opacity:.35}@keyframes s2aa-pending-dot{50%{opacity:1}}@keyframes s2aa-pending-reveal{to{visibility:visible}}@media(prefers-reduced-motion:reduce){.s2aa-create-dots>span{animation:none;opacity:1}}
.s2aa-editor-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.s2aa-field-heading{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap}.s2aa-inline-used{font-size:12px;font-weight:400;white-space:nowrap}.s2aa-editor-advanced{border-top:1px solid var(--dsw-alias-border-l2);padding-top:14px}.s2aa-editor-advanced summary{cursor:pointer;min-height:28px}.s2aa-pending-badge{font-size:11px;border:1px solid var(--dsw-alias-border-l2);border-radius:4px;padding:1px 5px;margin-left:8px}.s2aa-editor-advanced>.s2aa-editor-section{padding-top:12px}.s2aa-editor-advanced p{margin:0;overflow-wrap:anywhere}.s2aa-usage-summary{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}.s2aa-usage-summary .wb-btn{width:auto;flex:none}.s2aa-editor-dialog{container-type:inline-size}@container (max-width:420px){.s2aa-editor-grid{grid-template-columns:minmax(0,1fr)}}
.s2aa-dialog:modal{overscroll-behavior:contain}.s2aa-dialog::backdrop{background:rgba(0,0,0,.35);overflow:hidden;overscroll-behavior:contain}
.s2aa-table-scroll{overflow:auto;max-inline-size:100%;border:0;box-shadow:none}.s2aa-key-table,.s2aa-key-table tr{border-inline:0;box-shadow:none}.s2aa-key-table th,.s2aa-key-table td{border-inline:0}.s2aa-key-table{border-collapse:separate;border-spacing:0;min-width:760px;width:100%}.s2aa-key-table th,.s2aa-key-table td{padding:8px 10px;text-align:start;vertical-align:middle;border-bottom:.5px solid var(--dsw-alias-border-l2)}.s2aa-key-table th{font-weight:500;white-space:nowrap;position:sticky;top:0;background:var(--dsw-alias-container-bg)}.s2aa-key-table{table-layout:fixed}.s2aa-key-table .s2aa-pick{flex-basis:28px}.s2aa-key-table .s2aa-pick input:disabled{opacity:.5}.s2aa-key-table th:first-child{width:36px}.s2aa-key-table th:nth-child(2){width:20%}.s2aa-key-table th:nth-child(3){width:78px}.s2aa-key-table th:nth-child(4){width:88px}.s2aa-key-table th:nth-child(5){width:18%}.s2aa-key-table th:nth-child(6){width:23%}.s2aa-key-table th:last-child{width:112px}.s2aa-key-table .s2aa-key-name{display:block}.s2aa-key-table .s2aa-pick{min-height:28px}.s2aa-key-table .s2aa-key-actions{gap:6px;opacity:1;visibility:visible}.s2aa-key-table th,.s2aa-key-table td{box-shadow:none}.s2aa-key-table tr:hover td{background:var(--dsw-alias-interactive-bg-hover)}.s2aa-limit-meter{display:flex;flex-direction:column;gap:3px}.s2aa-limits{display:grid;gap:4px;white-space:nowrap;font-variant-numeric:tabular-nums}
.s2aa-key-open{font:inherit;text-align:left;border:0;background:none;color:inherit;padding:8px 0;cursor:pointer}.s2aa-key-row{cursor:pointer}.s2aa-dialog h3{margin:0 0 16px}.s2aa-dialog li{overflow-wrap:anywhere}

.s2aa-page{width:100%;height:100%;min-height:0;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);scrollbar-gutter:stable;container-type:inline-size;container-name:s2aapage}
.s2aa{display:flex;flex-direction:column;gap:14px;box-sizing:border-box;min-width:0;min-height:100%;padding:12px 24px 48px;color:var(--dsw-alias-label-primary);font-size:13px;line-height:20px;font-variant-numeric:tabular-nums}
@container s2aapage (max-width:640px){.s2aa{padding-left:16px;padding-right:16px}}
.s2aa>.wb-page-head{margin:0}
.s2aa-heading{display:flex;flex-direction:column;gap:4px;min-width:0}
.s2aa-heading .s2aa-stamp{margin:0;align-self:flex-start}
.s2aa .wb-page-actions .wb-icon-btn svg{width:16px;height:16px}
.s2aa .wb-tabs{margin:0}
.s2aa-placeholder{height:64px;border-radius:10px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover));opacity:.6}
.s2aa-seg{align-self:flex-start;display:inline-flex;gap:2px;padding:2px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover));min-width:0}
.s2aa-seg button{flex:1;min-width:0;height:24px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;white-space:nowrap;cursor:pointer}
.s2aa-seg button[aria-pressed=true]{background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 0 0 .5px var(--dsw-alias-border-l2)}
.s2aa-seg button:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2aa-muted{color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.s2aa-msg{min-height:18px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.s2aa-warn{color:var(--dsw-alias-state-warn-primary)}
.s2aa-err{color:var(--dsw-alias-state-error-primary)}
.s2aa-ok{color:var(--dsw-alias-state-success-primary)}
.s2aa-box{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;min-width:0}
.s2aa-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}
.s2aa-row>*{min-width:0}
.s2aa-name{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-big{font-size:16px;line-height:24px;font-weight:600}
.s2aa-actions{display:flex;flex-wrap:wrap;gap:6px}
.s2aa-sec{display:flex;flex-direction:column;gap:8px;min-width:0}
.s2aa-ad{margin-top:auto;padding-top:10px}
.s2aa-sec>h4{margin:0;font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.s2aa-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:8px}
.s2aa-stat{display:flex;flex-direction:column;gap:0;padding:6px 10px;border-radius:8px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover))}
.s2aa-stat b{font-size:14px;line-height:22px;font-weight:600}
.s2aa-table{width:100%;border-collapse:collapse;table-layout:fixed}
.s2aa-table th,.s2aa-table td{padding:6px 8px;border-bottom:.5px solid var(--dsw-alias-border-l2);text-align:right;font-weight:400;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-table th{color:var(--dsw-alias-label-tertiary);font-size:12px}
.s2aa-table th:first-child,.s2aa-table td:first-child{width:34%;padding-left:0;text-align:left}
.s2aa-table td.s2aa-cost{white-space:normal;overflow-wrap:anywhere}
.s2aa-plan{color:var(--dsw-alias-state-business-primary)}
.s2aa-meta{display:flex;flex-wrap:wrap;gap:2px 12px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.s2aa-wallet{display:flex;align-items:center;gap:16px;padding-block:6px 16px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.s2aa-wallet-value{display:flex;align-items:baseline;flex-wrap:wrap;gap:6px 12px;min-inline-size:0}
.s2aa-wallet .s2aa-actions{margin-inline-start:auto}
.s2aa-wallet .s2aa-muted{font-size:14px;line-height:22px}
.s2aa-wallet .s2aa-big{font-size:16px;line-height:24px;font-weight:600}
.s2aa-footer-right{align-self:stretch;text-align:end}
.s2aa-subscriptions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}
.s2aa-subscription{display:flex;flex-direction:column;gap:16px;min-inline-size:0;padding:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px}
.s2aa-subscription-head{display:flex;flex-direction:column;gap:3px;min-inline-size:0}
.s2aa-subscription-head .s2aa-name{white-space:normal;overflow-wrap:anywhere;font-size:14px;line-height:20px;font-weight:600}
.s2aa-periods{display:grid;gap:10px}
.s2aa-period{display:grid;grid-template-columns:42px minmax(0,1fr);align-items:center;gap:4px 10px;min-inline-size:0}
.s2aa-period-value{text-align:end;overflow-wrap:anywhere;font-size:12px;line-height:18px}
.s2aa-period> :last-child:not(.s2aa-period-value){grid-column:2}
@container s2aapage (max-width:700px){.s2aa-subscriptions{grid-template-columns:minmax(0,1fr)}}
.s2aa-link{color:var(--dsw-alias-state-business-primary);font-size:12px;text-decoration:none;cursor:pointer}
.s2aa-link:hover{text-decoration:underline}
.s2aa:has(.s2aa-keys){min-height:100%}.s2aa-sec:has(>.s2aa-keys){flex:1}.s2aa-keys{display:flex;flex:1;flex-direction:column;gap:6px;min-width:0}
.s2aa-toolbar{display:flex;align-items:center;gap:8px;min-height:28px;min-width:0}
.s2aa-stamp{margin-left:auto;flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px;white-space:nowrap}
.s2aa-create,.s2aa-more{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 10px;min-width:0}
.s2aa-vendors{border:0;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px}.s2aa-vendors legend{margin-bottom:8px}.s2aa-vendor{display:flex;align-items:center;gap:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;padding:10px;cursor:pointer}.s2aa-vendor:has(input:checked){outline:2px solid var(--dsw-alias-border-l2)}.s2aa-vendor-mark{font-weight:600}.s2aa-create{display:flex;flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:0;min-height:0;overflow:hidden}.s2aa-create .s2aa-field{width:100%;gap:7px}.s2aa-create .s2aa-field .wb-input{box-sizing:border-box;width:100%;height:36px}.s2aa-create .wb-select-root{width:100%}.s2aa-create .s2aa-editor-section h4{margin:0}.s2aa-create .s2aa-editor-section p{margin:0}.s2aa-keys>.s2aa-msg:empty{display:none}
.s2aa-more{padding:0 0 8px}
.s2aa-grow{flex:1 1 220px;min-width:0}
.s2aa-field{display:flex;flex-direction:column;gap:2px;min-width:0;font-size:12px}
.s2aa-field .wb-input{width:112px;height:28px}
.s2aa-field .wb-select-root{min-width:112px}
.s2aa-create .s2aa-actions,.s2aa-more .s2aa-actions{flex-wrap:nowrap}
.s2aa-list{display:flex;flex-direction:column;padding-bottom:72px}
.s2aa-list-head{display:flex;align-items:center;gap:10px;min-height:44px;border-bottom:1px solid var(--dsw-alias-border-l2)}
.s2aa-pick{display:inline-flex;align-items:center;justify-content:center;flex:0 0 44px;min-height:44px;cursor:pointer}
.s2aa-pick input{width:16px;height:16px;margin:0;accent-color:var(--dsw-alias-state-business-primary)}
.s2aa-pick input:disabled{cursor:not-allowed;opacity:.5}
.s2aa-key[data-selected=true]{background:var(--dsw-alias-interactive-bg-hover)}
.s2aa-key .s2aa-pick input{opacity:1}
.s2aa-selection-anchor{position:sticky;bottom:16px;height:0;margin-top:auto;z-index:2;display:flex;justify-content:center;pointer-events:none}
.s2aa-selection-bar{position:absolute;bottom:0;display:flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:8px 16px;max-width:100%;box-sizing:border-box;padding:10px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);box-shadow:0 4px 20px rgb(0 0 0 / .12);pointer-events:auto}
.s2aa-key{border-bottom:.5px solid var(--dsw-alias-border-l2)}
.s2aa-key-row{display:flex;flex-wrap:nowrap;align-items:center;gap:4px 10px;min-height:40px;min-width:0}
@container s2aapage (max-width:720px){.s2aa-key-row{flex-wrap:wrap}}
.s2aa-key-name{flex:1 1 140px;min-width:0;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-meter{display:flex;flex:0 0 190px;flex-direction:column;justify-content:center;gap:3px;min-width:0;font-size:12px;line-height:16px}
.s2aa-meter-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2aa-key-actions{display:flex;align-items:center;gap:8px;flex-wrap:nowrap}
.s2aa .s2aa-key-edit{color:var(--dsw-alias-label-primary)}
.s2aa .s2aa-key-delete{color:var(--dsw-alias-state-error-primary)}
.s2aa-key-actions svg{pointer-events:none;flex:none}
.s2aa .s2aa-key-actions .wb-switch[aria-checked=true]{background:var(--dsw-alias-state-success-primary)}
.s2aa-key[data-state=quota_exhausted] .s2aa-meter-t,.s2aa-key[data-state=limited] .s2aa-meter-t{color:var(--dsw-alias-state-error-primary)}
.s2aa-link{color:var(--dsw-alias-label-secondary);text-decoration:underline;text-decoration-color:var(--dsw-alias-border-l2);text-underline-offset:2px;cursor:pointer}
.s2aa-link:hover{color:var(--dsw-alias-label-primary);text-decoration-color:currentColor}
.s2aa .wb-switch{position:relative;display:inline-block!important;flex:0 0 36px!important;width:36px!important;min-width:36px;height:20px!important;min-height:20px;padding:0;border:0;border-radius:10px;background:var(--dsw-alias-label-tertiary,#888)}
.s2aa .wb-switch::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-bg-base,#fff)}
.s2aa .wb-switch[aria-checked=true]{background:var(--dsw-alias-state-success-primary,#16a765)}
.s2aa .wb-switch[aria-checked=true]::after{transform:translateX(16px)}
.s2aa .wb-tag{flex:none}
.s2aa-dialog{box-sizing:border-box;width:min(520px,calc(100vw - 32px));max-height:calc(100dvh - 48px);overflow:auto;padding:20px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}
.s2aa-editor-dialog{padding:0;width:min(560px,calc(100vw - 32px))}.s2aa-create .s2aa-editor-body{gap:14px}.s2aa-create .s2aa-editor-body>p{margin:0}.s2aa-create .s2aa-editor-section{padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2);gap:12px}.s2aa-create .s2aa-editor-section .s2aa-field-heading{align-items:center;min-height:24px}
.s2aa-dialog::backdrop{background:rgb(0 0 0 / .28)}
.s2aa-dialog h3{margin:0 0 16px;font-size:16px}
.s2aa-key-open{background:none;border:0;color:inherit;font:inherit;text-align:start;cursor:pointer;padding:8px 0}
.s2aa-key-open:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
`;

    function accountFetch(query, init) {
      return fetch(ACCOUNT_ROUTE + (query ? '?' + query : ''), init).then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }
    function accountPost(body) {
      return accountFetch('', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .catch(() => ({ ok: false, reason: 'error' }));
    }
    const LOADING_MIN_MS = 400;
    /** A view read this recently is shown without asking ai2e again. */
    const FRESH_MS = 30_000;
    /** Reasons after which earlier data must not stay on screen (signed out, account component gone). */
    const PRIVATE_REASONS = new Set(['login', 'unavailable', 'mcp-disabled']);

    // Memory only: navigation may unmount the page, but must not discard its last readable view.
    const accountViews = new Map();
    const accountReads = new Map();
    const accountViewListeners = new Set();
    let accountViewEpoch = 0;
    function invalidateAccountViews() {
      accountViewEpoch++;
      accountViews.clear();
      accountReads.clear();
      accountViewListeners.forEach((fn) => fn());
    }
    /**
     * Load views of the account page. Every read lands in one memory cache shared by the visible view and the
     * background prefetch, and a read in flight is reused instead of repeated. A view read within FRESH_MS shows at
     * once without a new request; an older one shows while it refreshes; a failed refresh keeps the last data (the
     * failure goes to `error`) unless the failure means the account is no longer readable. A first load reveals a
     * quiet placeholder only after a delay and keeps it for a minimum time, so fast replies never flash.
     */
    function useAccountView(query, nonce, prefetch) {
      const scope = React.useSyncExternalStore(
        (fn) => { accountViewListeners.add(fn); return () => accountViewListeners.delete(fn); },
        () => accountViewEpoch);
      const cache = { current: accountViews };
      const inflight = { current: accountReads };
      const alive = React.useRef(true);
      React.useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
      const [shown, setShown] = React.useState(null);
      const [reveal, setReveal] = React.useState(false);
      const [busy, setBusy] = React.useState(false);

      function load(q, n) {
        const running = inflight.current.get(q);
        if (running && running.nonce === n) return running.promise;
        const promise = accountFetch(q)
          .then((data) => (data.ok ? { data } : { reason: data.reason || 'error' }), () => ({ reason: 'error' }))
          .then((res) => {
            // A newer read or auth boundary owns the result, even if the old transport ignores cancellation.
            if (scope !== accountViewEpoch || inflight.current.get(q)?.promise !== promise) return undefined;
            if (PRIVATE_REASONS.has(res.reason) && [...accountViews.values()].some((entry) => entry.data)) {
              invalidateAccountViews();
              return undefined;
            }
            const prev = cache.current.get(q);
            let entry;
            if (res.data) entry = { data: res.data, at: Date.now() };
            else if (prev?.data && !PRIVATE_REASONS.has(res.reason)) entry = { data: prev.data, error: res.reason, at: 0 };
            else entry = { reason: res.reason, at: 0 };
            entry.nonce = n;
            cache.current.set(q, entry);
            return entry;
          });
        inflight.current.set(q, { nonce: n, promise });
        promise.then(() => { if (inflight.current.get(q)?.promise === promise) inflight.current.delete(q); });
        return promise;
      }
      React.useEffect(() => {
        if (!query) return undefined;
        let live = true;
        const cached = cache.current.get(query);
        if (cached) setShown({ query, scope, entry: cached });
        if (cached?.data && !cached.error && (nonce === 0 || cached.nonce === nonce) && Date.now() - cached.at < FRESH_MS) {
          setBusy(false);
          setReveal(false);
          return undefined;
        }
        setBusy(true);
        // Busy is UI feedback, not request completion. Cached content stays interactive during revalidation.
        const feedback = cached?.data ? setTimeout(() => { if (live) setBusy(false); }, 200) : undefined;
        setReveal(false);
        let shownAt = 0;
        const timer = cached?.data ? undefined : setTimeout(() => { shownAt = Date.now(); if (live) setReveal(true); }, LOADING_REVEAL_MS);
        load(query, nonce).then((entry) => {
          if (!entry || !live || !alive.current || scope !== accountViewEpoch) return;
          clearTimeout(timer);
          clearTimeout(feedback);
          const wait = shownAt ? Math.max(0, LOADING_MIN_MS - (Date.now() - shownAt)) : 0;
          setTimeout(() => {
            if (!live || !alive.current || scope !== accountViewEpoch) return;
            setShown({ query, scope, entry });
            setBusy(false);
            setReveal(false);
          }, wait);
        });
        return () => { live = false; clearTimeout(timer); clearTimeout(feedback); };
      }, [query, nonce, scope]);

      // Once the visible view has data, read the other views in the background so switching tabs is immediate.
      const entry = cache.current.get(query) ?? (shown && shown.query === query && shown.scope === scope ? shown.entry : undefined);
      const ready = Boolean(entry?.data);
      const prefetchKey = (prefetch ?? []).join('|');
      React.useEffect(() => {
        if (!ready || !query) return;
        for (const q of prefetch ?? []) {
          if (q !== query && !cache.current.has(q) && !inflight.current.has(q)) load(q, nonce);
        }
      }, [ready, query, prefetchKey, scope]);

      return { data: entry?.data, reason: entry?.reason, error: entry?.error, busy, reveal };
    }
    /** Segmented choice (a small group of toggle buttons). */
    function Segmented({ value, options, onChange, label }) {
      return h('div', { className: 's2aa-seg', role: 'group', 'aria-label': label },
        options.map((o) => h('button', { key: o.value, type: 'button', 'aria-pressed': o.value === value, onClick: () => onChange(o.value) }, o.label)));
    }
    function Reason({ t, reason, retry }) {
      const known = ['unavailable', 'login', 'mcp-disabled', 'readonly', 'invalid', 'busy'].includes(reason) ? reason : 'error';
      return h('div', { className: 's2aa-sec' },
        h('div', { className: known === 'error' ? 's2aa-err' : undefined }, t('account.reason.' + known)),
        h('div', null, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: retry }, t('account.retry'))));
    }
    function Loading({ t, reveal }) {
      return h('div', { className: 's2aa-sec', 'aria-busy': true },
        h('div', { className: 's2aa-placeholder', style: { visibility: reveal ? 'visible' : 'hidden' } }),
        h('span', { className: 's2aa-muted', style: { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' } }, reveal ? t('account.loading') : ''));
    }
    function daysLeft(iso, now) {
      return Math.max(0, Math.ceil((Date.parse(iso) - now) / 86_400_000));
    }
    function PurchaseLink({ href, label, primary, link, onOpen }) {
      // In-app Browser tab when it can show the site (always on Desktop); otherwise, and on modifier clicks, a new window.
      const links = React.useContext(LinkContext());
      return h('a', { className: link ? 's2aa-link' : 'wb-btn wb-btn-sm' + (primary ? ' wb-btn-primary' : ''), href, target: '_blank', rel: 'noopener noreferrer', onClick: inAppClick(links, href, onOpen), style: link ? undefined : { textDecoration: 'none' } }, label);
    }
    /** One compact allowance row; missing periods stay absent and unknown usage stays unknown. */
    function PeriodCell({ t, label, p }) {
      if (!p || (p.used === undefined && p.limit === undefined)) return null;
      return h('div', { className: 's2aa-period' },
        h('span', { className: 's2aa-muted' }, label),
        h('span', { className: 's2aa-period-value' }, (money(p.used) ?? t('unknown')) + ' / ' + (p.limit !== undefined ? money(p.limit) : t('plan.unlimited'))),
        p.limit !== undefined && p.used !== undefined ? h(Bar, { used: p.used, limit: p.limit }) : null);
    }
    /** What a completed payment changes; compared before leaving and after coming back. */
    function planSnapshot(data) {
      if (!data) return '';
      const subs = (data.subscriptions ?? []).filter((s) => s.active).map((s) => s.id + ':' + s.expiresAt);
      return JSON.stringify([data.current ?? null, data.wallet?.balance ?? null, subs]);
    }
    function PlanView({ t, data, now, onAwait, notice }) {
      const payment = Boolean(data.payment?.available);
      const links = data.links ?? {};
      const active = (data.subscriptions ?? []).filter((s) => s.active);
      const out = [];
      if (!payment) {
        out.push(h('div', { key: 'off', className: 's2aa-warn' }, t('plan.paymentOff')));
      } else {
        // Wallet and subscriptions are independent: no aggregate name or misleading shared expiry.
        out.push(h('div', { key: 'wallet', className: 's2aa-wallet' },
          h('div', { className: 's2aa-wallet-value' },
            h('span', { className: 's2aa-muted' }, t('plan.balance')),
            h('span', { className: 's2aa-big' }, data.wallet ? money(data.wallet.balance) : t('unknown'))),
          links.recharge ? h('div', { className: 's2aa-actions' }, h(PurchaseLink, { href: links.recharge, label: t('plan.action.recharge'), onOpen: onAwait })) : null));
        if (active.length) {
          out.push(h('section', { key: 'subs', className: 's2aa-sec' }, h('h4', null, t('plan.subscriptions')),
            h('div', { className: 's2aa-subscriptions' }, active.map((s) => h('article', { key: s.id, className: 's2aa-subscription' },
              h('div', { className: 's2aa-subscription-head' }, h('span', { className: 's2aa-name' }, s.groupName),
                s.expiresAt ? h('span', { className: 's2aa-muted' }, t('plan.expires', { date: formatDate(s.expiresAt), days: daysLeft(s.expiresAt, now) })) : null),
              h('div', { className: 's2aa-periods' },
                h(PeriodCell, { t, label: t('plan.daily'), p: s.daily }),
                h(PeriodCell, { t, label: t('plan.weekly'), p: s.weekly }),
                h(PeriodCell, { t, label: t('plan.monthly'), p: s.monthly })))))));
        }
        // Buying and comparing plans happens on the site itself; one link replaces the plan cards.
        if (links.renew) out.push(h('div', { key: 'more', className: 's2aa-footer-right' }, h(PurchaseLink, { href: links.renew, label: t('plan.more'), link: true, onOpen: onAwait })));
      }
      out.push(h('div', { key: 'await', className: 's2aa-msg' + (notice === 'updated' ? ' s2aa-ok' : ''), role: 'status' },
        notice === 'awaiting' ? t('plan.awaiting') : notice === 'updated' ? t('plan.updated') : ''));
      return out;
    }
    /** Cost cell: unknown prices are never shown as 0. */
    /** Deduction split by billing source: the plan's part reads "套餐 $x", the rest is the amount charged elsewhere. */
    function costParts(t, row) {
      const plan = row.plan ?? 0;
      const other = Math.round(((row.cost ?? 0) - plan) * 1e6) / 1e6;
      const parts = [];
      if (other > 0.00005 || plan <= 0.00005) parts.push(h('span', { key: 'w' }, money(plan > 0.00005 ? other : row.cost)));
      if (plan > 0.00005) parts.push(h('span', { key: 'p', className: 's2aa-plan' }, t('usage.planCost', { value: money(plan) })));
      return parts.flatMap((part, i) => (i ? [' + ', part] : [part]));
    }
    function CostCell({ t, row }) {
      const unknown = row.unknownRequests ?? 0;
      if (unknown > 0 && unknown === row.requests) return h('td', { className: 's2aa-cost' }, t('usage.unknownOnly'));
      return h('td', { className: 's2aa-cost' }, costParts(t, row),
        unknown > 0 ? h('span', { className: 's2aa-warn' }, ' ' + t('usage.unknownSuffix', { n: unknown })) : null);
    }
    const tokensText = (n) => new Intl.NumberFormat().format(n);
    const hasRest = (rest) => Boolean(rest) && (rest.requests > 0 || rest.cost > 0.0001);

    /** Rows plus, when the reports do not cover the whole total, one remainder row so the table adds up. */
    function UsageTable({ t, first, rows, name, rest, restLabel }) {
      const tail = hasRest(rest) ? [{ ...rest, rest: true }] : [];
      return h('table', { className: 's2aa-table' },
        h('thead', null, h('tr', null, h('th', null, first), h('th', null, t('usage.requests')), h('th', null, t('usage.tokens')), h('th', null, t('usage.cost')))),
        h('tbody', null, [...rows, ...tail].map((r, i) => h('tr', { key: i, className: r.rest ? 's2aa-muted' : undefined },
          h('td', { title: r.rest ? t('usage.restHint') : name(r) }, r.rest ? restLabel : name(r)),
          h('td', null, r.requests), h('td', null, tokensText(r.tokens)), h(CostCell, { t, row: r })))));
    }
    function UsageView({ t, data }) {
      const total = data.total;
      const rest = data.rest ?? {};
      return [
        h('div', { key: 'stats', className: 's2aa-stats' },
          // Split known: what the wallet paid and what the plan covered; else one total.
          ...(total.plan !== undefined && total.wallet !== undefined
            ? [h('div', { key: 'w', className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.wallet')), h('b', null, money(total.wallet))),
              h('div', { key: 'p', className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.plan')), h('b', { className: 's2aa-plan' }, money(total.plan)))]
            : [h('div', { key: 'c', className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.cost')), h('b', null, money(total.cost)))]),
          h('div', { className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.requests')), h('b', null, total.requests)),
          h('div', { className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.tokens')), h('b', null, tokensText(total.tokens))),
          data.unknownRequests > 0
            ? h('div', { className: 's2aa-stat' }, h('span', { className: 's2aa-muted' }, t('usage.unknown')), h('b', { className: 's2aa-warn' }, t('usage.unknownCount', { n: data.unknownRequests })))
            : null),
        data.check?.state === 'mismatch' ? h('div', { key: 'check', className: 's2aa-msg s2aa-warn' }, t('usage.check.mismatch')) : null,
        data.models.length || hasRest(rest.models) ? h('div', { key: 'models', className: 's2aa-sec' }, h('h4', null, t('usage.byModel')),
          h(UsageTable, { t, first: t('usage.model'), rows: data.models, name: (r) => r.model, rest: rest.models, restLabel: t('usage.rest') })) : null,
        data.keys.length || hasRest(rest.keys) ? h('div', { key: 'keys', className: 's2aa-sec' }, h('h4', null, t('usage.byAgent')),
          h(UsageTable, { t, first: t('usage.agent'), rows: data.keys, name: (r) => r.name ?? '#' + r.id, rest: rest.keys, restLabel: t('usage.otherKey') })) : null,
        // Where the wallet was charged: each pay-as-you-go group, then everything billed to subscription groups.
        data.groups && (data.groups.length || hasRest(rest.groups)) ? h('div', { key: 'groups', className: 's2aa-sec' }, h('h4', null, t('usage.byGroup')),
          h(UsageTable, { t, first: t('usage.group'), rows: data.groups, name: (r) => r.name ?? '#' + r.id, rest: rest.groups, restLabel: t('usage.planGroups') })) : null,
        data.days.length || hasRest(rest.days) ? h('div', { key: 'days', className: 's2aa-sec' }, h('h4', null, t('usage.byDay')),
          h(UsageTable, { t, first: t('usage.date'), rows: data.days, name: (r) => r.date, rest: rest.days, restLabel: t('usage.rest') })) : null,
      ];
    }
    function parseLimit(value) {
      const s = String(value ?? '').trim();
      if (s === '') return 0;
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    }
    /** Category label of an Agent group: Claude / Codex for the two platforms ai2e sells, else the platform as is. */
    function protocolLabel(t, platform) {
      const labels = { anthropic: 'Anthropic', openai: 'OpenAI', deepseek: 'DeepSeek', gemini: 'Gemini', google: 'Google', xai: 'xAI / Grok', mixed: '混合 / Mixed', antigravity: 'Antigravity', opencode: 'OpenCode' };
      if (Object.hasOwn(labels, platform)) return labels[platform];
      return platform || t('plan.platform.other');
    }
    const PROTOCOLS = ['anthropic-messages', 'openai-responses', 'openai-completions', 'google-generative-ai'];
    /** The Agent protocols a group accepts, in its order (the first is its default). */
    const groupProtocols = (group) => (Array.isArray(group?.protocols) ? group.protocols : []).filter((p) => PROTOCOLS.includes(p));
    /** Label of a key's Agent protocol: the protocol its model route speaks, else its group's platform. */
    function keyProtocolLabel(t, agent) {
      if (PROTOCOLS.includes(agent.protocol)) return t('agent.protocol.' + agent.protocol);
      return agent.platform ? protocolLabel(t, agent.platform) : undefined;
    }
    /** Groups a key can be created for, one entry per server platform category (not wire protocol), in the order ai2e lists them. */
    function protocolsOf(groups) {
      const byPlatform = new Map();
      for (const g of groups) {
        const key = g.platform || '';
        if (!byPlatform.has(key)) byPlatform.set(key, []);
        byPlatform.get(key).push(g);
      }
      return [...byPlatform].map(([platform, items]) => ({ platform, groups: items }));
    }
    const reached = (l) => l.limit !== undefined && (l.used ?? 0) >= l.limit;
    /** A running key whose daily or weekly limit is used up is stopped too; the status ai2e reports does not say so. */
    const statusOf = (agent) => (agent.status === 'active' && (reached(agent.fiveHour ?? {}) || reached(agent.daily) || reached(agent.weekly)) ? 'limited' : agent.status);

    // Native modal supplies focus containment, Escape and focus restoration without a second overlay engine.
    function KeyDialog({ title, onClose, busy = false, editor = false, children }) {
      const ref = React.useRef(null);
      React.useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return undefined;
        const invoker = document.activeElement;
        dialog.showModal();
        return () => { dialog.close(); if (invoker?.isConnected) invoker.focus(); };
      }, []);
      return h('dialog', { ref, className: 's2aa-dialog' + (editor ? ' s2aa-editor-dialog' : ''), closedby: busy ? 'none' : 'closerequest', 'aria-busy': busy, 'aria-label': title, onCancel: (e) => { e.preventDefault(); if (!busy) onClose(); }, onClick: (e) => { if (!busy && e.target === e.currentTarget) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose(); } } },
        h('header', { className: 's2aa-dialog-header' }, h('h3', null, title)), children);
    }
    /** Modal budget editor: supported key settings in a single scrollable column. */
    function BudgetForm({ t, agent, groups = [], onSave, onClose, onBusy = () => {}, settingsHref }) {
      const initial = (l) => (l.limit !== undefined ? String(l.limit) : '');
      const [status, setStatus] = React.useState(['active', 'inactive'].includes(agent.status) ? agent.status : '');

      const submitLock = React.useRef(false);
      const [budget, setBudget] = React.useState(initial(agent.budget));
      const [fiveHour, setFiveHour] = React.useState(initial(agent.fiveHour ?? {}));
      const [daily, setDaily] = React.useState(initial(agent.daily));
      const [weekly, setWeekly] = React.useState(initial(agent.weekly));
      const [busy, setBusy] = React.useState(false);
      const [message, setMessage] = React.useState('');
      async function submit(e) {
        e.preventDefault();
        if (submitLock.current) return;
        const fields = { quota: parseLimit(budget), rate_limit_5h: parseLimit(fiveHour), rate_limit_1d: parseLimit(daily), rate_limit_7d: parseLimit(weekly) };
        if (Object.values(fields).some((v) => v === undefined)) { setMessage(t('agent.invalid')); return; }
        if (status) fields.status = status;
        submitLock.current = true; setBusy(true); onBusy(true);
        setMessage('');
        try {
          const reason = await onSave(fields);
          if (reason) setMessage(t('account.reason.' + reason));
          else setMessage(t('agent.saved'));
        } catch { setMessage(t('account.reason.error')); }
        finally { submitLock.current = false; setBusy(false); onBusy(false); }
      }
      const input = (value, set, label, usage, first) => h('label', { className: 's2aa-field s2aa-limit-field' },
        h('span', { className: 's2aa-field-heading' }, h('span', null, label), h('span', { className: 's2aa-muted s2aa-inline-used' }, t('agent.used', { value: usage === undefined ? '—' : money(usage) }))),
        h('input', { className: 'wb-input', inputMode: 'decimal', value, disabled: busy, autoFocus: first, onChange: (e) => set(e.target.value), placeholder: t('agent.unlimited') }));
      return h('form', { className: 's2aa-editor', onSubmit: submit, 'aria-busy': busy },
        h('div', { className: 's2aa-editor-body' },
          h('section', { className: 's2aa-editor-section', 'aria-label': t('agent.status') },
            h('label', { className: 's2aa-field' }, h('span', null, t('agent.status')),
              h('select', { className: 'wb-input', value: status, disabled: busy, onChange: (e) => setStatus(e.target.value) },
                !status ? h('option', { value: '' }, t('agent.status.' + agent.status)) : null,
                h('option', { value: 'active' }, t('agent.status.active')), h('option', { value: 'inactive' }, t('agent.status.inactive'))))),
          h('section', { className: 's2aa-editor-grid', 'aria-label': t('agent.limits') },
            input(budget, setBudget, t('agent.budget') + ' (USD)', agent.budget.used, true),
            input(fiveHour, setFiveHour, t('agent.fiveHour') + ' (USD)', agent.fiveHour?.used),
            input(daily, setDaily, t('agent.daily') + ' (USD)', agent.daily.used),
            input(weekly, setWeekly, t('agent.weekly') + ' (USD)', agent.weekly.used)),
          h('p', { className: 's2aa-muted' }, t('agent.capabilityUnknown'))),
        h('footer', { className: 's2aa-editor-footer' },
          h('div', { className: 's2aa-editor-message s2aa-err', role: 'status' }, message),
          h('div', { className: 's2aa-actions' },
            h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: () => { if (!submitLock.current) onClose(false); }, disabled: busy }, t('agent.cancel')),
            h('button', { type: 'submit', className: 'wb-btn wb-btn-sm wb-btn-primary', disabled: busy }, busy ? t('agent.saving') : t('agent.saveSupported')))));
    }
    /** Spent / budget with a thin bar; without a budget one line of text. */
    function Meter({ t, agent }) {
      const b = agent.budget;
      if (b.limit !== undefined) {
        return h('div', { className: 's2aa-meter' }, h('span', { className: 's2aa-meter-t' }, (b.used === undefined ? '—' : money(b.used)) + ' / ' + money(b.limit)), h(Bar, { used: b.used ?? 0, limit: b.limit }));
      }
      return h('div', { className: 's2aa-meter' }, h('span', { className: 's2aa-meter-t s2aa-muted' }, t('agent.noBudget') + (b.used !== undefined ? ' · ' + t('agent.used', { value: money(b.used) }) : '')));
    }
    /** One key on one compact row; the budget editor and the delete confirmation open as a second line under it. */
    function AgentRow({ t, agent, groups, writable, settingsHref, update, selectable, selected, onSelect, deleting, notify, duplicate, onDelete, retrySync }) {
      const [panel, setPanel] = React.useState(null);
      const [editorBusy, setEditorBusy] = React.useState(false);
      // Busy from the request until the refreshed Agent arrives, so the old state cannot be toggled again.
      const [busy, setBusy] = React.useState(false);
      const budgetButton = React.useRef(null);
      const refocus = React.useRef(false);
      React.useEffect(() => { setBusy(false); }, [agent]);
      React.useEffect(() => {
        if (!busy) return undefined;
        const timer = setTimeout(() => setBusy(false), 10_000);
        return () => clearTimeout(timer);
      }, [busy]);
      React.useEffect(() => {
        if (panel === null && refocus.current) { refocus.current = false; budgetButton.current?.focus?.(); }
      }, [panel]);
      async function change(fields) {
        setBusy(true);
        const reason = await update(agent.id, fields);
        if (reason) setBusy(false);
        return reason;
      }
      const status = statusOf(agent);
      const on = agent.status === 'active';
      const switchable = writable && (agent.status === 'active' || agent.status === 'inactive');
      const stopped = status === 'quota_exhausted' || status === 'limited';
      const why = !writable ? t('account.reason.readonly') : stopped ? t('agent.stopped') : agent.status === 'expired' ? t('agent.expiredHint') : agent.status === 'unknown' ? t('agent.status.unknown') : on ? t('agent.disable') : t('agent.enable');
      const tone = { active: 'wb-tag-success', inactive: '', quota_exhausted: 'wb-tag-error', limited: 'wb-tag-error', expired: 'wb-tag-error' }[status] ?? 'wb-tag-warn';
      // A DSH key is named after the group it was created in, and the group can be changed on the site later:
      // its title is the group it bills to now.
      const base = agent.dsh && agent.groupName ? agent.groupName : agent.name;
      // Keys of one group share its name; the id tells them apart.
      const title = duplicate ? base + ' #' + agent.id : base;
      const limitLine = (label, l) => (l.limit !== undefined ? label + ' ' + money(l.used ?? 0) + ' / ' + money(l.limit) : null);
      const tip = [agent.name + (agent.dsh ? ' · ' + t('agent.dsh') : ''), agent.groupName && agent.groupName !== title ? agent.groupName : null,
        limitLine(t('agent.daily'), agent.daily), limitLine(t('agent.weekly'), agent.weekly),
        agent.lastUsedAt ? t('agent.lastUsed', { date: formatDate(agent.lastUsedAt) }) : null].filter(Boolean).join('\n');
      const openBudget = () => { if (writable && !busy && !deleting) setPanel('budget'); };
      return h(React.Fragment, null, h('tr', { className: 's2aa-key', 'data-state': status, 'data-selected': selected || undefined },
        h('td', { title: tip }, h('label', { className: 's2aa-pick', onClick: (e) => e.stopPropagation() }, h('input', { type: 'checkbox', checked: selected, disabled: !selectable || deleting, 'aria-label': t('agent.select', { name: title }), onClick: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation(), onChange: () => { if (selectable) onSelect(agent.id); } }))),
        h('td', null, h('span', { className: 's2aa-key-name', title: tip }, title)),
        h('td', null, keyProtocolLabel(t, agent) ? h('span', { className: 'wb-tag' }, keyProtocolLabel(t, agent)) : '—'),
        h('td', null, h('span', { className: 'wb-tag ' + tone }, t('agent.status.' + status)), ['disabled', 'enabled', 'missing'].includes(agent.routeState) ? h('div', { className: 's2aa-muted' }, t('agent.route.' + agent.routeState)) : null),
        h('td', null, h(Meter, { t, agent })),
        h('td', null, h('div', { className: 's2aa-limits' }, [['fiveHour', agent.fiveHour], ['daily', agent.daily], ['weekly', agent.weekly]].filter(([, l]) => l?.limit !== undefined).map(([label, l]) => h('div', { key: label, className: 's2aa-limit-meter' }, h('span', null, t('agent.' + label) + ' · ' + (l.used === undefined ? '—' : money(l.used)) + ' / ' + money(l.limit)), l.used !== undefined ? h(Bar, { used: l.used, limit: l.limit }) : null)))),
        h('td', null, h('div', { className: 's2aa-key-actions' },
          h('button', { type: 'button', role: 'switch', className: 'wb-switch', 'aria-checked': on, 'aria-label': t('agent.toggle', { name: title }), disabled: !switchable || busy || deleting, title: why, onKeyDown: (e) => e.stopPropagation(), onClick: async (e) => { e.stopPropagation(); const reason = await change({ status: on ? 'inactive' : 'active' }); if (reason) notify({ error: true, text: t('account.reason.' + reason) }); } }),
          agent.routeState === 'missing' ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: !writable || busy || deleting || agent.routeReason === 'unsupported-protocol', title: t('agent.syncReason.' + (agent.routeReason === 'unsupported-protocol' ? 'unsupported' : 'pending')), 'aria-busy': busy, onClick: async () => { if (busy) return; setBusy(true); try { await retrySync(agent.id); } finally { setBusy(false); } } }, t(busy ? 'agent.syncing' : 'agent.retrySync')) : null,
          h('button', { ref: budgetButton, type: 'button', className: 'wb-icon-btn s2aa-key-edit', title: t('agent.editBudget') + ' · ' + title, 'aria-label': t('agent.editBudget') + ' · ' + title, 'aria-haspopup': 'dialog', disabled: !writable || busy || deleting, onClick: (e) => { e.stopPropagation(); openBudget(); } }, WbIcons.wbIcon(h, 'edit')),
          h('button', { type: 'button', className: 'wb-icon-btn s2aa-key-delete', title: t('agent.delete') + ' · ' + title, 'aria-label': t('agent.delete') + ' · ' + title, 'aria-haspopup': 'dialog', disabled: !selectable || busy || deleting, onClick: (e) => { e.stopPropagation(); onDelete(agent); } }, WbIcons.wbIcon(h, 'trash'))))),
        panel === 'budget' ? h('tr', null, h('td', { colSpan: 7 }, h(KeyDialog, { editor: true, busy: editorBusy, title: t('agent.editBudget') + ' · ' + title, onClose: () => { refocus.current = true; setPanel(null); } }, h(BudgetForm, { t, agent, groups, settingsHref, onBusy: setEditorBusy, onClose: (saved) => { refocus.current = true; setPanel(null); if (saved) notify({ text: t('agent.saved') }); }, onSave: (fields) => change(fields) })))) : null);
    }
    function CreateForm({ t, groups, onCreate, onClose, onBusy }) {
      const protocols = React.useMemo(() => protocolsOf(groups), [groups]);
      const [platform, setPlatform] = React.useState(protocols[0]?.platform ?? '');
      const [groupId, setGroupId] = React.useState(undefined);
      const [protocol, setProtocol] = React.useState(undefined);
      const [draft, setDraft] = React.useState({ name: '', fiveHour: '', daily: '', weekly: '' });
      const submitLock = React.useRef(false);
      const [budget, setBudget] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [invalid, setInvalid] = React.useState(false);
      const current = protocols.find((p) => p.platform === platform) ?? protocols[0];
      const group = current?.groups.find((g) => g.id === groupId) ?? current?.groups[0];
      // The Agent protocols the chosen group accepts; the group's default until another is picked.
      const accepted = groupProtocols(group);
      const chosen = accepted.includes(protocol) ? protocol : accepted[0];
      async function submit(e) {
        e.preventDefault(); if (submitLock.current) return; const quota = parseLimit(budget);
        if (quota === undefined) { setInvalid(true); return; }
        if (!group || !draft.name.trim()) { setInvalid(true); return; }
        setInvalid(false); submitLock.current = true; setBusy(true); onBusy(true);
        const started = Date.now();
        const finishPending = async () => {
          const elapsed = Date.now() - started;
          if (elapsed >= LOADING_REVEAL_MS && elapsed < LOADING_REVEAL_MS + 300) await new Promise((resolve) => setTimeout(resolve, LOADING_REVEAL_MS + 300 - elapsed));
        };
        try {
          const fields = { name: draft.name, quota, ...(chosen ? { protocol: chosen } : {}) };
          for (const [key, field] of [['fiveHour', 'rate_limit_5h'], ['daily', 'rate_limit_1d'], ['weekly', 'rate_limit_7d']]) {
            if (draft[key] !== '') { const value = parseLimit(draft[key]); if (value === undefined) { setInvalid(true); return; } fields[field] = value; }
          }
          const done = await onCreate(group, fields); await finishPending(); if (done) onClose();
        }
        finally { await finishPending(); submitLock.current = false; setBusy(false); onBusy(false); }
      }
      return h('form', { className: 's2aa-create', onSubmit: submit, 'aria-busy': busy },
        h('div', { className: 's2aa-editor-body' },
        h('fieldset', { className: 's2aa-vendors' }, h('legend', null, t('agent.category')),
          protocols.map((p) => h('label', { key: p.platform, className: 's2aa-vendor' },
            h('input', { type: 'radio', name: 'category', value: p.platform, checked: current?.platform === p.platform, disabled: busy, onChange: () => { setPlatform(p.platform); setGroupId(undefined); setProtocol(undefined); } }),
            h('span', { className: 's2aa-vendor-mark', 'aria-hidden': true }, p.platform.slice(0, 1).toUpperCase()), protocolLabel(t, p.platform)))),
        h('label', { className: 's2aa-field' }, h('span', null, t('agent.group')), h(WbSelect, { 'aria-label': t('agent.group'), value: group?.id, disabled: busy, onChange: (v) => { setGroupId(v); setProtocol(undefined); }, options: (current?.groups ?? []).map((g) => ({ value: g.id, label: g.name })) })),
        accepted.length
          ? h('label', { className: 's2aa-field' }, h('span', null, t('agent.protocol')), h(WbSelect, { 'aria-label': t('agent.protocol'), value: chosen, disabled: busy || accepted.length < 2, onChange: setProtocol, options: accepted.map((p) => ({ value: p, label: t('agent.protocol.' + p) })) }))
          : h('p', { className: 's2aa-muted', role: 'status' }, t('agent.unsupportedProtocol')),
        h('label', { className: 's2aa-field' }, h('span', null, t('agent.draft.name')), h('input', { className: 'wb-input', name: 'name', required: true, maxLength: 100, value: draft.name, disabled: busy, autoComplete: 'off', onChange: (e) => setDraft((prev) => ({ ...prev, name: e.target.value })) })),
        h('label', { className: 's2aa-field' }, h('span', { className: 's2aa-muted' }, t('agent.createBudget')), h('input', { className: 'wb-input', name: 'quota', inputMode: 'decimal', value: budget, disabled: busy, 'aria-invalid': invalid ? 'true' : undefined, placeholder: t('agent.unlimited'), onChange: (e) => { setBudget(e.target.value); setInvalid(false); } })),
        h('details', { className: 's2aa-editor-advanced' }, h('summary', null, t('agent.advanced')),
          h('div', { className: 's2aa-editor-grid' }, ['fiveHour', 'daily', 'weekly'].map((key) => h('label', { key, className: 's2aa-field' }, h('span', null, t('agent.' + key) + ' (USD)'), h('input', { className: 'wb-input', name: key, inputMode: 'decimal', value: draft[key], disabled: busy, onChange: (e) => setDraft((prev) => ({ ...prev, [key]: e.target.value })) })))),
          h('p', { className: 's2aa-muted' }, t('agent.capabilityUnknown')))),

        h('footer', { className: 's2aa-editor-footer' }, h('div', { className: 's2aa-editor-message' + (invalid ? ' s2aa-err' : ' s2aa-muted'), role: 'status', 'aria-live': 'polite', 'aria-atomic': true }, invalid ? t('agent.invalid') : busy ? h('span', { className: 's2aa-create-pending' }, t('agent.creating'), h('span', { className: 's2aa-create-dots', 'aria-hidden': true }, [0, 1, 2].map((i) => h('span', { key: i, style: { animationDelay: (i * 150) + 'ms' } }, '·')))) : ''),
          h('div', { className: 's2aa-actions' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: busy, onClick: onClose }, t('agent.cancel')), h('button', { type: 'submit', className: 'wb-btn wb-btn-sm wb-btn-primary s2aa-create-submit', disabled: busy || !group }, busy ? t('agent.creating') : t('agent.createDo')))));
    }
    function RechargeLink({ t, href, onAwait }) {
      const links = React.useContext(LinkContext());
      return h('a', { className: 's2aa-link', href, target: '_blank', rel: 'noopener noreferrer', onClick: inAppClick(links, href, onAwait) }, t('agent.goRecharge'));
    }
    Object.assign(zh, { 'agent.category': '供应商 / 类别', 'agent.draftBadge': '草稿', 'agent.unsupportedProtocol': '此分组尚无已验证的模型线路适配器，暂不能在此创建。', 'agent.option.ip': 'IP 限制', 'agent.option.limits': '速率额度', 'agent.option.expiry': '有效期' });
    Object.assign(en, { 'agent.category': 'Vendor / category', 'agent.draftBadge': 'Draft', 'agent.unsupportedProtocol': 'No verified model route adapter for this group; creation is unavailable here.', 'agent.option.ip': 'IP restrictions', 'agent.option.limits': 'Rate limits', 'agent.option.expiry': 'Expiry' });
    Object.assign(zh, { 'agent.unsupportedProtocol': '可创建密钥；此类别暂不支持模型线路。', 'agent.capabilityUnknown': 'IP 限制与有效期尚无已验证的写入能力，请在 AI2E 网站管理。', 'agent.saved': '已保存。', 'agent.keyCreated': '已创建密钥：{name}', 'agent.limitsPending': '密钥已保留，但限额未保存；请编辑此密钥重试，不要重复创建。' });
    Object.assign(en, { 'agent.unsupportedProtocol': 'Key creation available; model routes are not supported for this category.', 'agent.capabilityUnknown': 'IP restrictions and expiry have no verified write capability; manage them on AI2E.', 'agent.saved': 'Saved.', 'agent.keyCreated': 'Key created: {name}', 'agent.limitsPending': 'Key retained, but limits were not saved. Edit this key to retry; do not create again.' });
    Object.assign(zh, { 'agent.retrySync': '重试同步', 'agent.syncing': '同步中', 'agent.syncReason.pending': '模型线路尚未同步；只重试此密钥，不会创建或删除密钥。', 'agent.syncReason.unsupported': '此类别暂不支持模型线路。' });
    Object.assign(en, { 'agent.retrySync': 'Retry sync', 'agent.syncing': 'Syncing', 'agent.syncReason.pending': 'Model route pending; retries this key without creating or deleting keys.', 'agent.syncReason.unsupported': 'Model routes are not supported for this category.' });
    Object.assign(zh, { 'agent.protocol.anthropic-messages': 'Claude', 'agent.protocol.openai-responses': 'Codex', 'agent.protocol.openai-completions': 'Chat Completions', 'agent.protocol.google-generative-ai': 'Gemini', 'agent.openFailed.PROTOCOL_UNAVAILABLE': '{name} 添加密钥失败：该分组不支持所选 Agent 协议。' });
    Object.assign(en, { 'agent.protocol.anthropic-messages': 'Claude', 'agent.protocol.openai-responses': 'Codex', 'agent.protocol.openai-completions': 'Chat Completions', 'agent.protocol.google-generative-ai': 'Gemini', 'agent.openFailed.PROTOCOL_UNAVAILABLE': 'Could not add a {name} key: the group does not accept the chosen Agent protocol.' });
    const OPEN_FAILURES  = ['INSUFFICIENT_BALANCE', 'SUBSCRIPTION_REQUIRED', 'USAGE_LIMIT_EXCEEDED', 'GROUP_UNAVAILABLE', 'NO_MODELS', 'PROTOCOL_UNAVAILABLE'];
    function AgentsView({ t, data, refresh, onAwait }) {
      const [creating, setCreating] = React.useState(false);
      const [createBusy, setCreateBusy] = React.useState(false);
      const [selected, setSelected] = React.useState([]);
      const [confirming, setConfirming] = React.useState(null);
      const [deleting, setDeleting] = React.useState(false);
      const deleteLock = React.useRef(false);
      const [message, setMessage] = React.useState(null);
      const selectedAgents = data.agents.filter((a) => selected.includes(a.id));
      const selectable = Boolean(data.writable && data.deletable);
      const toggleSelection = (id) => { if (!deleteLock.current) setSelected((ids) => ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id]); };
      async function update(id, fields) { const res = await accountPost({ action: 'agent.update', id, ...fields }); if (res.ok) { for (const key of accountViews.keys()) if (key !== 'view=agents') accountViews.delete(key); refresh(); if (res.sync && res.sync.status !== 'synced') setMessage({ error: true, text: t('agent.syncPending') }); } return res.ok ? null : (res.reason || 'error'); }
      async function retrySync(id) {
        const res = await accountPost({ action: 'key.sync', id });
        const synced = res.ok && res.sync?.status === 'synced';
        setMessage({ error: !synced, text: t(synced ? 'agent.saved' : 'agent.syncPending') });
        refresh();
      }
      async function removeSelected() {
        if (deleteLock.current || !confirming?.length || !data.writable || !data.deletable) return;
        deleteLock.current = true; setDeleting(true);
        const targets = confirming.slice(); const failed = []; const reasons = [];
        try {
          for (const agent of targets) { const res = await accountPost({ action: 'agent.delete', id: agent.id }); if (!res.ok) { failed.push(agent.id); reasons.push(agent.name + ': ' + t('account.reason.' + (res.reason || 'error'))); } }
          setSelected(failed); setMessage({ error: failed.length > 0, text: t('agent.deleteResult', { ok: targets.length - failed.length, failed: failed.length }) + (reasons.length ? ' ' + reasons.join('; ') : '') });
        } finally { setConfirming(null); setDeleting(false); deleteLock.current = false; refresh(); }
      }
      async function create(group, fields) {
        setMessage(null);
        const res = await accountPost({ action: 'key.create', groupId: group.id, ...fields });
        if (!res.ok) { setMessage({ error: true, text: t('account.reason.' + (res.reason || 'error')) }); return false; }
        const partial = res.limits === 'failed' || res.sync?.status === 'failed';
        setMessage({ error: partial, text: t('agent.keyCreated', { name: res.name }) + (res.limits === 'failed' ? ' ' + t('agent.limitsPending') : '') + (res.sync?.status === 'failed' ? ' ' + t('agent.syncPending') : '') });
        refresh(); return true;
      }
      const groups = data.groups; const canCreate = Boolean((data.creatable ?? data.writable) && groups?.length);
      const whyNot = !data.writable ? t('account.reason.readonly') : groups === undefined ? t('agent.groupsFailed') : !groups.length ? t('agent.none') : undefined;
      return h('div', { className: 's2aa-keys' },
        h('div', { className: 's2aa-toolbar' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm' + (creating ? '' : ' wb-btn-primary'), 'aria-haspopup': 'dialog', disabled: !canCreate || deleting, title: whyNot, onClick: () => setCreating(true) }, t('agent.create')), groups === undefined ? h('span', { className: 's2aa-err' }, t('agent.groupsFailed')) : null, groups === undefined ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: refresh }, t('account.retry')) : null),
        creating ? h(KeyDialog, { editor: true, busy: createBusy, title: t('agent.create'), onClose: () => setCreating(false) }, h(CreateForm, { t, groups, onCreate: create, onBusy: setCreateBusy, onClose: () => setCreating(false) })) : null,
        confirming ? h(KeyDialog, { title: t('agent.deleteTitle', { n: confirming.length }), busy: deleting, onClose: () => { if (!deleteLock.current) setConfirming(null); } }, h('p', { className: 's2aa-warn' }, t('agent.deleteConfirm')), h('div', { className: 's2aa-actions' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: deleting, autoFocus: true, onClick: () => { if (!deleteLock.current) setConfirming(null); } }, t('agent.cancel')), h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-danger', disabled: deleting, onClick: removeSelected }, deleting ? t('agent.deleting') : t('agent.deleteYes')))) : null,
        !data.writable ? h('div', { className: 's2aa-warn' }, t('account.reason.readonly')) : null,
        data.removedRoutes ? h('div', { className: 's2aa-muted', role: 'status' }, t('agent.routesRemoved', { n: data.removedRoutes })) : null,
        data.addedRoutes ? h('div', { className: 's2aa-muted', role: 'status' }, t('agent.routesAdded', { n: data.addedRoutes })) : null,
        h('div', { className: 's2aa-msg' + (message?.error ? ' s2aa-err' : message ? ' s2aa-ok' : ''), role: 'status' }, message?.text ?? '', message?.recharge && data.links?.recharge ? [' ', h(RechargeLink, { key: 'recharge', t, href: data.links.recharge, onAwait })] : null),
        h('div', { className: 's2aa-list s2aa-table-scroll', role: 'region', tabIndex: 0, 'aria-label': t('account.tab.agents'), 'data-selecting': selectedAgents.length > 0 || undefined }, h('table', { className: 's2aa-key-table' }, h('thead', null, h('tr', null,
          h('th', { scope: 'col' }, data.agents.length ? h('label', { className: 's2aa-pick' }, h('input', { type: 'checkbox', 'aria-label': t('agent.selectAll'), checked: selectedAgents.length === data.agents.length, ref: (el) => { if (el) el.indeterminate = selectedAgents.length > 0 && selectedAgents.length < data.agents.length; }, disabled: !selectable || deleting, onChange: () => { if (selectable && !deleteLock.current) setSelected(selectedAgents.length === data.agents.length ? [] : data.agents.map((a) => a.id)); } })) : null), ['name', 'protocol', 'status', 'budget', 'limits', 'switch'].map((field) => h('th', { key: field, scope: 'col' }, t('agent.' + field))))), h('tbody', null, data.agents.map((a, _i, all) => h(AgentRow, { key: a.id, t, agent: a, groups: data.groups, duplicate: all.filter((o) => (o.dsh && o.groupName ? o.groupName : o.name) === (a.dsh && a.groupName ? a.groupName : a.name)).length > 1, writable: data.writable, settingsHref: data.links?.settings, selectable, selected: selected.includes(a.id), onSelect: toggleSelection, deleting, update, retrySync, onDelete: (agent) => { if (!deleteLock.current && selectable) setConfirming([agent]); }, notify: setMessage }))))),
        !data.complete ? h('div', { className: 's2aa-muted' }, t('agent.partial', { n: data.agents.length })) : null,
        selectable && selectedAgents.length ? h('div', { className: 's2aa-selection-anchor' }, h('div', { className: 's2aa-selection-bar', role: 'group', 'aria-label': t('agent.selectedCount', { n: selectedAgents.length }) }, h('span', { role: 'status' }, t('agent.selectedCount', { n: selectedAgents.length })), h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-danger', disabled: deleting, onClick: () => { if (!deleteLock.current) setConfirming(selectedAgents.slice()); } }, t('agent.deleteSelected', { n: selectedAgents.length })), h('button', { type: 'button', className: 'wb-btn wb-btn-sm', disabled: deleting, onClick: () => { if (!deleteLock.current) setSelected([]); } }, t('agent.clearSelection')))) : null);
    }


    let accountSeq = 0;
    const PREFETCH = ['view=overview', 'view=usage&range=7d', 'view=agents', 'view=usage&range=today', 'view=usage&range=30d'];
    function AccountPage({ t, openInApp, ads }) {
      const idPrefix = React.useMemo(() => 's2aa-' + ++accountSeq, []);
      const [tab, setTab] = React.useState('plan');
      const [range, setRange] = React.useState('7d');
      const [nonce, setNonce] = React.useState(0);
      const [notice, setNotice] = React.useState(null);
      const snapshot = React.useRef(null);
      const query = tab === 'plan' ? 'view=overview' : tab === 'usage' ? 'view=usage&range=' + range : 'view=agents';
      const view = useAccountView(query, nonce, PREFETCH);
      const refresh = React.useCallback(() => setNonce((n) => n + 1), []);
      React.useEffect(() => {
        if (tab === 'usage') return undefined;
        const onFocus = () => { if (document.visibilityState !== 'hidden') refresh(); };
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
      }, [tab, refresh]);
      // After a purchase link, the notice stays until ai2e reports a change in plan, expiry or balance.
      const planData = tab === 'plan' ? view.data : undefined;
      React.useEffect(() => {
        if (notice !== 'awaiting' || !planData || snapshot.current === null) return;
        if (planSnapshot(planData) !== snapshot.current) { snapshot.current = null; setNotice('updated'); }
      }, [planData, notice]);
      // A purchase in the in-app Browser does not move window focus, so re-read for a while after a purchase link.
      const [awaitUntil, setAwaitUntil] = React.useState(0);
      React.useEffect(() => {
        // Usage reads are heavy queries on ai2e; they stay manual.
        if (!awaitUntil || tab === 'usage') return undefined;
        const timer = setInterval(() => { if (Date.now() > awaitUntil) setAwaitUntil(0); else refresh(); }, AWAIT_POLL_MS);
        return () => clearInterval(timer);
      }, [awaitUntil, refresh, tab]);
      React.useEffect(() => { if (notice === 'updated') setAwaitUntil(0); }, [notice]);
      const onAwait = () => {
        if (tab === 'plan') { snapshot.current = planSnapshot(planData); setNotice('awaiting'); }
        setAwaitUntil(Date.now() + AWAIT_MS);
      };
      const now = Date.now();
      let body;
      if (view.data) {
        if (tab === 'plan') body = h(PlanView, { t, data: view.data, now, notice, onAwait });
        else if (tab === 'usage') body = h(UsageView, { t, data: view.data });
        else body = h(AgentsView, { t, data: view.data, refresh, onAwait });
      } else if (view.reason) body = h(Reason, { t, reason: view.reason, retry: refresh });
      else body = h(Loading, { t, reveal: view.reveal });
      const linkValue = React.useMemo(() => ({ open: openInApp, noFrame: view.data?.links?.noFrame }), [openInApp, view.data?.links?.noFrame]);
      // 广告位（FDE-8）放在页面内容末尾；ai2e 没提供服务时不显示。
      let AdSlot = null;
      try { const service = typeof ads === 'function' ? ads() : null; AdSlot = service && typeof service.AdSlot === 'function' ? service.AdSlot : null; } catch { AdSlot = null; }
      return h(LinkContext().Provider, { value: linkValue }, h('div', { className: 's2aa-page' }, h('div', { className: 's2aa' },
        h('style', null, WB_CSS + WbPage.WB_PAGE_CSS + WbTabsKit.WB_TABS_CSS + CSS + ACCOUNT_CSS),
        h('div', { className: 'wb-page-head' }, h('div', { className: 's2aa-heading' }, h('h1', { className: 'wb-page-title' }, t('account.title')), view.data?.fetchedAt ? h('span', { className: 's2aa-stamp' }, t('account.updated', { time: formatClock(view.data.fetchedAt) })) : null), h('div', { className: 'wb-page-actions' }, h('button', { type: 'button', className: 'wb-icon-btn', title: t('action.refresh'), 'aria-label': t('action.refresh'), onClick: refresh }, h(RefreshIcon, { spin: view.busy && Boolean(view.data) })))),
        h(WbTabs, { idPrefix, label: t('account.title'), value: tab, onChange: setTab, items: ['plan', 'usage', 'agents'].map((v) => ({ id: v, label: t('account.tab.' + v) })) }),
        h('div', { id: idPrefix + '-panel', role: 'tabpanel', 'aria-labelledby': idPrefix + '-tab-' + tab, className: 's2aa-sec' }, tab === 'usage' ? h(Segmented, { label: t('account.tab.usage'), value: range, onChange: setRange, options: ['today', '7d', '30d'].map((v) => ({ value: v, label: t('usage.range.' + v) })) }) : null, body,
          view.data && view.error ? h('div', { className: 's2aa-row' }, h('span', { className: 's2aa-err' }, t('account.reason.' + (['unavailable', 'login', 'mcp-disabled', 'readonly'].includes(view.error) ? view.error : 'error'))), h('button', { type: 'button', className: 'wb-btn wb-btn-sm', onClick: refresh }, t('account.retry'))) : null),
        AdSlot ? h('div', { className: 's2aa-ad' }, h(AdSlot, { placement: 'ai2e-account' })) : null)));
    }
    function accountOpener(ctx) {
      const layout = ctx.get('layout');
      return layout && typeof layout.selectPanel === 'function' ? () => layout.selectPanel(ACCOUNT_PANEL_ID) : undefined;
    }
    function registerAccountPage(ctx, t) {
      const openInApp = (url) => { const sidebar = ctx.get('sidebarRight'); if (!sidebar || typeof sidebar.openTab !== 'function') throw new Error('in-app browser unavailable'); sidebar.openTab('browser', { params: { url } }); };
      const ads = () => (typeof ctx.get === 'function' ? ctx.get('workbenchAds') : null);
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: ACCOUNT_PANEL_ID, locale: NS }, () => h(AccountPage, { t, openInApp, ads })));
    }
