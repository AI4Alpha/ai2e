    const React = require('react');
    const ReactDOM = require('react-dom');
    const h = React.createElement;
    const NS = 'ai2e-balance';
    const ROUTE = 'api/ai2e.balance';
    const DEFAULT_REFRESH_MS = 60_000;
    const MIN_REFRESH_MS = 10_000;
    /** Delay after a turn ends, so ai2e has recorded the turn's cost. */
    const TURN_END_DELAY_MS = 3_000;
    const TICK_MS = 30_000;
    const PANEL_GAP = 8;
    const PANEL_MARGIN = 12;

    const zh = {
      'trigger.daily': '今日',
      'trigger.weekly': '本周',
      'trigger.monthly': '本月',
      'trigger.api': 'API',
      'trigger.unlimited': '订阅无限制',
      'trigger.loading': '余额加载中…',
      'trigger.error': '余额获取失败',
      'trigger.noKey': '未找到 API Key',
      'title.fallback': 'AI2E 余额',
      'title.daysLeft': '剩余 {days} 天',
      'title.expired': '已过期',
      'title.daysLeftAt': '剩余 {days} 天（{date}）',
      'title.expiredAt': '已过期（{date}）',
      'action.renew': '续费',
      'action.recharge': '充值',
      'status.expired': '已过期',
      'status.exhausted': '额度用尽',
      'status.disabled': '不可用',
      'status.noBalance': '余额不足，调用会被拒绝',
      'section.subscription': '订阅',
      'section.api': 'API 限额',
      'section.wallet': '钱包',
      'section.info': '信息',
      'period.daily': '每日',
      'period.weekly': '每周',
      'period.monthly': '每月',
      'period.quota': '总额度',
      'row.remaining': '剩余 {value}',
      'row.resetIn': '{time} 后重置',
      'row.resetApprox': '约 {time} 后重置',
      'row.noReset': '不重置',
      'sub.noDetail': '剩余 {value}，未获取到周期明细',
      'sub.unlimited': '未设置日 / 周 / 月限额',
      'api.unlimited': '未设置限额',
      'wallet.balance': '余额',
      'wallet.unavailable': '暂时无法查询',
      'wallet.login': 'AI2E 未授权，请在账号菜单授权后查询',
      'wallet.error': '读取失败，刷新后重试',
      'wallet.noAccount': '账号组件未连接此站点',
      'wallet.accountUnavailable': '账号服务未就绪，请重新加载账户组件',
      'wallet.siteMismatch': '账号连接站点与当前模型线路不同',
      'info.multiplier': '倍率',
      'info.route': '线路',
      'info.expires': '订阅到期',
      'info.keyExpires': 'Key 到期',
      'info.status': '状态',
      'info.updated': '更新于',
      'action.refresh': '刷新',
      'error.detail': '错误：{message}',
      'unlimited': '无限制',
      'unknown': '—',
      'dur.d': '{n}d',
      'dur.h': '{n}h',
      'dur.m': '{n}m',
    };
    const en = {
      'trigger.daily': 'Today',
      'trigger.weekly': 'This week',
      'trigger.monthly': 'This month',
      'trigger.api': 'API',
      'trigger.unlimited': 'Unlimited plan',
      'trigger.loading': 'Loading balance…',
      'trigger.error': 'Balance unavailable',
      'trigger.noKey': 'API key not found',
      'title.fallback': 'AI2E balance',
      'title.daysLeft': '{days} days left',
      'title.expired': 'Expired',
      'title.daysLeftAt': '{days} days left ({date})',
      'title.expiredAt': 'Expired ({date})',
      'action.renew': 'Renew',
      'action.recharge': 'Top up',
      'status.expired': 'Expired',
      'status.exhausted': 'Exhausted',
      'status.disabled': 'Unavailable',
      'status.noBalance': 'No balance left; calls are refused',
      'section.subscription': 'Subscription',
      'section.api': 'API limits',
      'section.wallet': 'Wallet',
      'section.info': 'Details',
      'period.daily': 'Daily',
      'period.weekly': 'Weekly',
      'period.monthly': 'Monthly',
      'period.quota': 'Total quota',
      'row.remaining': '{value} left',
      'row.resetIn': 'resets in {time}',
      'row.resetApprox': 'resets in ~{time}',
      'row.noReset': 'no reset',
      'sub.noDetail': '{value} left; period details unavailable',
      'sub.unlimited': 'No daily, weekly, or monthly limit',
      'api.unlimited': 'No key limit',
      'wallet.balance': 'Balance',
      'wallet.unavailable': 'Not available right now',
      'wallet.login': 'AI2E is not authorized; authorize it from the account menu',
      'wallet.error': 'Could not read it; refresh to retry',
      'wallet.noAccount': 'The account component does not serve this site',
      'wallet.accountUnavailable': 'Account service is not ready. Reload the account component.',
      'wallet.siteMismatch': 'The account and model route use different sites.',
      'info.multiplier': 'Rate',
      'info.route': 'Route',
      'info.expires': 'Plan expires',
      'info.keyExpires': 'Key expires',
      'info.status': 'Status',
      'info.updated': 'Updated',
      'action.refresh': 'Refresh',
      'error.detail': 'Error: {message}',
      'unlimited': 'Unlimited',
      'unknown': '—',
      'dur.d': '{n}d',
      'dur.h': '{n}h',
      'dur.m': '{n}m',
    };

    // Trigger and panel copy the host's composer stat pill / stat dialog styling.
    const CSS = `
.s2ab-anchor{display:flex;flex:0 1 auto;min-width:0;max-width:100%;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);line-height:calc(20px + var(--dsh-content-font-delta-secondary,0px))}
.s2ab-pill{box-sizing:border-box;display:flex;flex:0 1 auto;align-items:center;gap:6px;min-width:0;max-width:100%;padding:1px 8px;border:none;border-radius:var(--dsw-radius-sm);background:0 0;color:var(--dsw-alias-label-tertiary);font:inherit;line-height:inherit;font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer}
.s2ab-pill[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}
@media (hover:hover){.s2ab-pill:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
.s2ab-pill:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2ab-pill svg{flex:none;width:14px;height:14px}
.s2ab-t-fix{flex:none}
.s2ab-t-clip{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
.s2ab-pill .s2ab-bar{flex:0 4 auto;width:48px;min-width:16px}
.s2ab-tip{position:fixed;z-index:1100;box-sizing:border-box;width:max-content;max-width:min(50vw,calc(100vw - 24px));padding:3px 7px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-tooltip-bg);color:var(--dsw-static-neutral-bluish-00);font-size:13px;line-height:20px;white-space:pre-line;overflow-wrap:break-word;pointer-events:none;transform:translate(-50%,-100%);animation:s2ab-tip-in .15s var(--ds-ease-in-out,ease-in-out)}
@keyframes s2ab-tip-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.s2ab-tip{animation:none}}
.s2ab-pill-err{color:var(--dsw-alias-state-error-primary)}
.s2ab-bar{position:relative;display:block;flex:none;height:3px;border-radius:999px;background:var(--dsw-alias-border-l2);overflow:hidden}
.s2ab-bar>i{position:absolute;inset:0 auto 0 0;border-radius:inherit;background:var(--dsw-alias-label-tertiary)}
.s2ab-bar.is-warn>i{background:var(--dsw-alias-state-warn-primary)}
.s2ab-bar.is-full>i{background:var(--dsw-alias-state-error-primary)}
.s2ab-panel{z-index:1100;box-sizing:border-box;position:fixed;width:340px;max-width:min(440px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:hidden auto;padding:16px;border:0;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-menu);backdrop-filter:var(--dsw-menu-backdrop-filter);--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);box-shadow:var(--dsw-elevation-prominent);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;cursor:default;--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}
.s2ab-title{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:8px;color:var(--dsw-alias-label-primary);font-weight:500}
.s2ab-title-l{display:inline-flex;align-items:center;gap:6px;min-width:0}
.s2ab-title-l>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2ab-title-text{display:flex;flex-direction:column;min-width:0}
.s2ab-title-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s2ab-title-sub{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:14px;font-weight:400;font-variant-numeric:tabular-nums}
.s2ab-title-l svg{flex:none;width:14px;height:14px}
.s2ab-title-r{display:inline-flex;align-items:center;gap:6px;flex:none;font-variant-numeric:tabular-nums}
.s2ab-rule{border-top:.5px solid var(--dsw-alias-border-l2);margin:10px 0}
.s2ab-title+.s2ab-rule{margin-top:0}
.s2ab-sec-t{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:6px;color:var(--dsw-alias-label-primary);font-weight:500}
.s2ab-sec-x{min-width:0;color:var(--dsw-alias-label-secondary);font-weight:400;font-variant-numeric:tabular-nums;text-align:right}
.s2ab-cta{display:inline-flex;align-items:center;height:22px;padding:0 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-label-primary));color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base));font-size:12px;font-weight:500;line-height:22px;text-decoration:none;white-space:nowrap}
@media (hover:hover){.s2ab-cta:hover{opacity:.88}}
.s2ab-cta:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2ab-dl{display:grid;grid-template-columns:minmax(64px,auto) minmax(0,1fr);gap:6px 16px;margin:0;color:var(--dsw-alias-label-tertiary)}
.s2ab-dl dt,.s2ab-dl dd{min-width:0;margin:0}
.s2ab-dl dd{color:var(--dsw-alias-label-secondary);text-align:right;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.s2ab-dl .s2ab-full{grid-column:1/-1}
.s2ab-dl .s2ab-bar{margin-top:-2px}
.s2ab-sub{display:flex;justify-content:space-between;gap:8px;margin-top:-3px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
.s2ab-sub+dt{margin-top:4px}.s2ab-sub+dt+dd{margin-top:4px}
.s2ab-note{color:var(--dsw-alias-label-tertiary)}
.s2ab-hint{margin-top:6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}
.s2ab-warn-t{color:var(--dsw-alias-state-warn-primary)}
.s2ab-err-t{color:var(--dsw-alias-state-error-primary)}
.s2ab-iconbtn{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:var(--dsw-radius-sm);background:0 0;color:var(--dsw-alias-label-tertiary);cursor:pointer}
@media (hover:hover){.s2ab-iconbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}}
.s2ab-iconbtn:focus-visible{outline:none;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
.s2ab-iconbtn svg{width:13px;height:13px}
.s2ab-link{padding:0;border:none;background:none;font:inherit;color:var(--dsw-alias-label-secondary);text-decoration:underline;text-decoration-color:var(--dsw-alias-border-l2);text-underline-offset:2px;cursor:pointer}
.s2ab-link:hover{color:var(--dsw-alias-label-primary);text-decoration-color:currentColor}
.s2ab-spin{animation:s2ab-spin 1s linear infinite}
@keyframes s2ab-spin{to{transform:rotate(360deg)}}
`;

    // ---------- formatting ----------
    function money(value, unit) {
      if (value === undefined || value === null) return undefined;
      const usd = unit === 'USD' || unit === undefined;
      return (usd ? '$' : '') + value.toFixed(2) + (usd ? '' : ' ' + unit);
    }
    function moneyShort(value, unit) {
      if (value === undefined || value === null) return undefined;
      if (Number.isInteger(value)) {
        const usd = unit === 'USD' || unit === undefined;
        return (usd ? '$' : '') + value + (usd ? '' : ' ' + unit);
      }
      return money(value, unit);
    }
    function formatDate(value) {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return String(value);
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
    function formatClock(value) {
      const d = new Date(value);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    function duration(ms, t) {
      const total = Math.max(0, Math.round(ms / 60_000));
      const d = Math.floor(total / 1440);
      const hr = Math.floor((total % 1440) / 60);
      const m = total % 60;
      if (d) return `${t('dur.d', { n: d })} ${t('dur.h', { n: hr })}`;
      if (hr) return `${t('dur.h', { n: hr })} ${t('dur.m', { n: m })}`;
      return t('dur.m', { n: m });
    }
    function ratioOf(used, limit) {
      return limit > 0 ? used / limit : 0;
    }

    // ---------- icons ----------
    function WalletIcon({ size = 16 } = {}) {
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('rect', { x: 1.75, y: 3.25, width: 12.5, height: 9.5, rx: 2, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M10.5 8h3.75v2.5H10.5a1.25 1.25 0 0 1 0-2.5Z', stroke: 'currentColor', strokeWidth: 1.3 }));
    }
    function RefreshIcon(props) {
      return h('svg', { className: props.spin ? 's2ab-spin' : undefined, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v2.75h-2.75', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }));
    }
    function Bar(props) {
      const r = ratioOf(props.used, props.limit);
      const tone = r >= 1 ? ' is-full' : r >= 0.8 ? ' is-warn' : '';
      return h('span', { className: 's2ab-bar' + tone + (props.className ? ' ' + props.className : ''), style: props.width ? { width: props.width } : undefined, 'aria-hidden': true },
        h('i', { style: { width: `${Math.min(100, Math.max(0, r * 100))}%` } }));
    }

    /** What the single bar under the composer shows. */
    function primaryOf(data) {
      if (data.api?.limited) {
        if (data.api.quota) return { kind: 'bar', label: 'trigger.api', ...data.api.quota };
        const tight = [...(data.api.windows ?? [])].sort((a, b) => ratioOf(b.used, b.limit) - ratioOf(a.used, a.limit))[0];
        if (tight) return { kind: 'bar', rawLabel: `API ${tight.key}`, ...tight };
      }
      if (data.subscription) {
        const periods = data.subscription.periods ?? [];
        const p = periods.find((x) => x.key === 'daily') ?? periods[0];
        if (p) return { kind: 'bar', label: `trigger.${p.key}`, ...p };
        if (data.subscription.hasDetail) return { kind: 'unlimited' };
      }
      if (data.wallet && data.wallet.balance !== undefined) return { kind: 'wallet', balance: data.wallet.balance };
      return { kind: 'none' };
    }

    /** Three dl items: label/value, bar, remaining + reset. */
    function usageItems(key, p, label, unit, now, t) {
      const left = p.remaining ?? Math.max(0, p.limit - p.used);
      const resetMs = p.resetAt ? Date.parse(p.resetAt) - now : NaN;
      let reset;
      if (p.noReset) reset = t('row.noReset');
      else if (Number.isFinite(resetMs) && resetMs > 0) reset = t(p.estimated ? 'row.resetApprox' : 'row.resetIn', { time: duration(resetMs, t) });
      const r = ratioOf(p.used, p.limit);
      return [
        h('dt', { key: `${key}-l` }, label),
        h('dd', { key: `${key}-v` }, `${money(p.used, unit)} / ${money(p.limit, unit)}`),
        h(Bar, { key: `${key}-b`, used: p.used, limit: p.limit, className: 's2ab-full' }),
        h('div', { key: `${key}-s`, className: 's2ab-full s2ab-sub' },
          h('span', { className: r >= 1 ? 's2ab-err-t' : r >= 0.8 ? 's2ab-warn-t' : undefined }, t('row.remaining', { value: money(left, unit) })),
          reset ? h('span', { title: p.resetAt ? formatDate(p.resetAt) : undefined }, reset) : null),
      ];
    }

    function WalletSection(props) {
      const { t, data } = props;
      const wallet = data.wallet ?? {};
      const items = [
        h('dt', { key: 'l' }, t('wallet.balance')),
        h('dd', { key: 'v' }, wallet.balance !== undefined ? money(wallet.balance, data.unit) : t({ login: 'wallet.login', error: 'wallet.error', 'no-account': 'wallet.noAccount', 'account-unavailable': 'wallet.accountUnavailable', 'site-mismatch': 'wallet.siteMismatch' }[wallet.reason] ?? 'wallet.unavailable')),
      ];
      const topUp = data.subscription && data.links?.recharge
        ? h('a', { className: 's2ab-link', href: data.links.recharge, target: '_blank', rel: 'noopener noreferrer', onClick: (e) => props.openLink(e, data.links.recharge) }, t('action.recharge'))
        : null;
      return [
        h('div', { key: 'r', className: 's2ab-rule', 'aria-hidden': true }),
        h('div', { key: 't', className: 's2ab-sec-t' }, h('span', null, t('section.wallet')),
          topUp ? h('span', { style: { fontWeight: 400, display: 'inline-flex', gap: 12 } }, topUp) : null),
        h('dl', { key: 'd', className: 's2ab-dl' }, items),
      ];
    }

    function Details(props) {
      const { t, state, now, refresh, busy } = props;
      const refreshBtn = h('button', {
        type: 'button', className: 's2ab-iconbtn', title: t('action.refresh'), 'aria-label': t('action.refresh'), onClick: refresh,
      }, h(RefreshIcon, { spin: busy }));

      if (state.status !== 'ready') {
        const text = state.status === 'loading' ? t('trigger.loading') : state.status === 'no-key' ? t('trigger.noKey') : t('trigger.error');
        return [
          h('div', { key: 'h', className: 's2ab-title' },
            h('span', { className: 's2ab-title-l' }, h('span', null, t('title.fallback'))),
            h('span', { className: 's2ab-title-r' }, refreshBtn)),
          h('div', { key: 'r', className: 's2ab-rule', 'aria-hidden': true }),
          h('div', { key: 'm', className: state.status === 'loading' ? 's2ab-note' : 's2ab-err-t' }, text),
          // Without a usable key the account page is where an Agent (key + route) is opened or a plan bought.
          props.openAccount ? h('div', { key: 'acct', className: 's2ab-rule', 'aria-hidden': true }) : null,
          props.openAccount ? h('button', { key: 'acct-b', type: 'button', className: state.status === 'no-key' ? 's2ab-cta' : 's2ab-link', style: { border: 0, cursor: 'pointer' }, onClick: props.openAccount }, t('account.open')) : null,
        ];
      }

      const data = state.data;
      const unit = data.unit;
      const sub = data.subscription;
      const api = data.api ?? { limited: false };

      let expiry = null;
      if (sub?.expiresAt) {
        const ms = Date.parse(sub.expiresAt) - now;
        const date = formatDate(sub.expiresAt);
        expiry = ms > 0 ? t('title.daysLeftAt', { days: Math.ceil(ms / 86_400_000), date }) : t('title.expiredAt', { date });
      }

      // Subscription plans renew; wallet and API-key users top up.
      const links = data.links ?? {};
      const cta = sub ? { href: links.renew, label: t('action.renew') } : { href: links.recharge, label: t('action.recharge') };
      const ctaLink = cta.href
        ? h('a', { className: 's2ab-cta', href: cta.href, target: '_blank', rel: 'noopener noreferrer', title: cta.href, onClick: (e) => props.openLink(e, cta.href) }, cta.label)
        : null;

      const out = [
        h('div', { key: 'h', className: 's2ab-title' },
          h('span', { className: 's2ab-title-l' }, h('span', { className: 's2ab-title-text' },
            h('span', { className: 's2ab-title-name', title: data.planName }, data.planName || t('title.fallback')),
            h('span', { className: 's2ab-title-sub' }, t('info.updated') + ' ' + formatClock(data.fetchedAt)))),
          h('span', { className: 's2ab-title-r' }, ctaLink, refreshBtn)),
        h('div', { key: 'r0', className: 's2ab-rule', 'aria-hidden': true }),
      ];

      if (sub) {
        let items;
        if (!sub.hasDetail) {
          const v = sub.remaining === -1 ? t('unlimited') : (money(sub.remaining, unit) ?? t('unknown'));
          items = [h('div', { key: 'n', className: 's2ab-full s2ab-note' }, t('sub.noDetail', { value: v }))];
        } else if (sub.periods.length === 0) {
          items = [h('div', { key: 'u', className: 's2ab-full s2ab-note' }, t('sub.unlimited'))];
        } else {
          items = sub.periods.flatMap((p) => usageItems(p.key, p, t(`period.${p.key}`), unit, now, t));
        }
        out.push(
          h('div', { key: 'st', className: 's2ab-sec-t' },
            h('span', null, t('section.subscription')),
            expiry ? h('span', { className: 's2ab-sec-x' }, expiry) : null),
          h('dl', { key: 'sd', className: 's2ab-dl' }, items),
          h('div', { key: 'r1', className: 's2ab-rule', 'aria-hidden': true }),
        );
      }

      // The key's own limits only when it has some; an unlimited key shows nothing here.
      if (api.limited) {
        const apiItems = [];
        if (api.quota) apiItems.push(...usageItems('q', { ...api.quota, noReset: true }, t('period.quota'), unit, now, t));
        for (const w of api.windows ?? []) apiItems.push(...usageItems(`w-${w.key}`, w, w.key, unit, now, t));
        out.push(
          h('div', { key: 'at', className: 's2ab-sec-t' }, t('section.api')),
          h('dl', { key: 'ad', className: 's2ab-dl' }, apiItems),
        );
      }

      out.push(h(React.Fragment, { key: 'w' }, h(WalletSection, { t, data, openLink: props.openLink })));

      const status = data.status ?? (data.isValid === false ? 'disabled' : 'active');
      let statusKey = { expired: 'expired', quota_exhausted: 'exhausted' }[status] ?? (status === 'active' ? null : 'disabled');
      // Wallet-billed key with nothing left: ai2e refuses calls until a top-up (the CTA above is 充值).
      if (!statusKey && !sub && !api.limited && data.wallet?.balance !== undefined && data.wallet.balance <= 0) statusKey = 'noBalance';
      const info = [];
      if (statusKey) info.push(h('dt', { key: 'sl' }, t('info.status')), h('dd', { key: 'sv', className: 's2ab-err-t' }, t(`status.${statusKey}`)));
      if (api.expiresAt) info.push(h('dt', { key: 'kl' }, t('info.keyExpires')), h('dd', { key: 'kv' }, formatDate(api.expiresAt)));
      if (info.length) {
        out.push(
          h('div', { key: 'r2', className: 's2ab-rule', 'aria-hidden': true }),
          h('dl', { key: 'id', className: 's2ab-dl' }, info),
        );
      }
      if (props.openAccount) {
        out.push(
          h('div', { key: 'r3', className: 's2ab-rule', 'aria-hidden': true }),
          h('div', { key: 'acct-footer', className: 's2ab-account-footer', style: { display: 'flex', justifyContent: 'flex-end', width: '100%' } }, h('button', { key: 'acct', type: 'button', className: 's2ab-link', onClick: props.openAccount }, t('account.open'))),
        );
      }
      return out;
    }

    /** The trigger's reading, shared by its markup and its clipped-text tooltip. */
    function triggerReading(state, t) {
      if (state.status === 'loading') return { kind: 'text', text: t('trigger.loading') };
      if (state.status !== 'ready') return { kind: 'text', error: true, text: state.status === 'no-key' ? t('trigger.noKey') : t('trigger.error') };
      const data = state.data;
      const p = primaryOf(data);
      if (p.kind === 'wallet') return { kind: 'icon', error: p.balance <= 0, text: money(p.balance, data.unit) };
      if (p.kind === 'unlimited') return { kind: 'icon', text: t('trigger.unlimited') };
      if (p.kind === 'none') return { kind: 'icon', text: t('unknown') };
      const label = p.rawLabel ?? t(p.label);
      const value = `${money(p.used, data.unit)} / ${moneyShort(p.limit, data.unit)}`;
      return { kind: 'bar', label, value, used: p.used, limit: p.limit, text: `${label} ${value}` };
    }

    function TriggerContent(props) {
      const { t, state } = props;
      const r = triggerReading(state, t);
      if (r.kind === 'text') return [h('span', { key: 't', className: 's2ab-t-clip' + (r.error ? ' s2ab-pill-err' : '') }, r.text)];
      if (r.kind === 'icon') return [h(WalletIcon, { key: 'i' }), h('span', { key: 'v', className: 's2ab-t-clip' + (r.error ? ' s2ab-pill-err' : '') }, r.text)];
      return [
        h('span', { key: 'l', className: 's2ab-t-fix' }, r.label),
        h(Bar, { key: 'b', used: r.used, limit: r.limit }),
        h('span', { key: 'v', className: 's2ab-t-clip' }, r.value),
      ];
    }

    // Plugin-local page cache (ui-kit/local-cache.js, A4A-2252): the pill opens with the last plans/balance read, also after a page
    // refresh; the fetch in Balance is the only writer, a failed fetch keeps showing the last value, and no-key/hidden clear it. The
    // route result carries no token or key (see lib/account-route.js), and it is stored per provider.
    /*@@MODULE ../ui-kit/src/local-cache.js as LocalCache@@*/
    const balanceCache = LocalCache.createLocalCache({ namespace: 'ai2e-balance', ttlMs: 60000 });
    const balanceKey = (provider) => 'data:' + (provider || '');
    const cachedBalance = (provider) => { const hit = balanceCache.read(balanceKey(provider)); return hit ? { status: 'ready', data: hit.value } : null; };

    const EMPTY_STORE = { subscribe: () => () => {}, getSnapshot: () => null };
    const MEASURE_STYLE = { visibility: 'hidden', left: 0, top: 0 };
    let idSeq = 0;
    const RETRY_MIN_MS = 3000;
    const RETRY_MAX_MS = 60000;

    function Balance(props) {
      const t = props.t;
      const store = props.directory ?? EMPTY_STORE;
      const directoryState = React.useSyncExternalStore((fn) => store.subscribe(fn), () => store.getSnapshot());
      const provider = directoryState?.current?.provider;
      const [state, setState] = React.useState(() => cachedBalance(provider) || { status: 'loading' });
      const [nonce, setNonce] = React.useState({ n: 0, force: false });
      const [now, setNow] = React.useState(() => Date.now());
      const [open, setOpen] = React.useState(false);
      const [pos, setPos] = React.useState(null);
      const rootRef = React.useRef(null);
      const pillRef = React.useRef(null);
      const tipTimer = React.useRef(undefined);
      const [tip, setTip] = React.useState(null);
      const panelRef = React.useRef(null);
      const panelId = React.useMemo(() => `s2ab-panel-${++idSeq}`, []);
      const retry = React.useRef(0);
      const retryTimer = React.useRef(undefined);

      React.useEffect(() => { props.load?.(); }, [props.load]);

      React.useEffect(() => {
        const controller = new AbortController();
        setState((prev) => (prev.status === 'ready' && (!provider || prev.data.provider === provider) ? { ...prev, refreshing: true } : { status: 'loading' }));
        const query = new URLSearchParams();
        if (provider) query.set('provider', provider);
        if (nonce.force) query.set('force', '1');
        fetch(`${ROUTE}?${query.toString()}`, { signal: controller.signal })
          .then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
          })
          .then((data) => {
            setNow(Date.now());
            if (data.ok) { balanceCache.write(balanceKey(provider), data); setState({ status: 'ready', data }); }
            else if (data.reason === 'no-key') { balanceCache.remove(balanceKey(provider)); setState({ status: 'no-key' }); }
            else if (data.reason === 'error') failed(data.message);
            else { balanceCache.remove(balanceKey(provider)); setState({ status: 'hidden' }); }
          })
          .catch((error) => {
            if (controller.signal.aborted) return;
            failed(String(error?.message ?? error));
          });
        // A failed read (Host still starting, network hiccup, ai2e busy) keeps the last balance and is retried soon;
        // "unavailable" shows only when there is nothing to show.
        function failed(message) {
          setState((prev) => {
            if (prev.status === 'ready' && prev.data.provider === provider) return { ...prev, refreshing: false };
            return cachedBalance(provider) || { status: 'error', message };
          });
          retry.current = Math.min(RETRY_MAX_MS, retry.current ? retry.current * 2 : RETRY_MIN_MS);
          clearTimeout(retryTimer.current);
          retryTimer.current = setTimeout(() => setNonce({ n: Date.now(), force: true }), retry.current);
        }
        return () => controller.abort();
      }, [provider, nonce]);
      if (state.status === 'ready' && !state.refreshing && retry.current) retry.current = 0;
      React.useEffect(() => () => clearTimeout(retryTimer.current), []);

      // Periodic refresh at the Host-configured interval, paused while the page is hidden.
      // Remember the last interval so a reload in progress does not restart the timer.
      const lastRefresh = React.useRef(undefined);
      if (state.status === 'ready' && Number(state.data.refreshSeconds) > 0) lastRefresh.current = state.data.refreshSeconds;
      const refreshSeconds = lastRefresh.current;
      const intervalMs = Math.max(MIN_REFRESH_MS, Number(refreshSeconds) > 0 ? Number(refreshSeconds) * 1000 : DEFAULT_REFRESH_MS);
      React.useEffect(() => {
        const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const refresh = setInterval(() => { if (!hidden()) setNonce({ n: Date.now(), force: true }); }, intervalMs);
        const tick = setInterval(() => setNow(Date.now()), TICK_MS);
        const onVisible = () => { if (!hidden()) setNonce({ n: Date.now(), force: false }); };
        window.addEventListener('focus', onVisible);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          clearInterval(refresh);
          clearInterval(tick);
          window.removeEventListener('focus', onVisible);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, [intervalMs]);
      React.useEffect(() => () => clearTimeout(tipTimer.current), []);

      // A finished turn spent money: refresh shortly after the Session stops running.
      const sessionStore = props.session ?? EMPTY_STORE;
      const running = React.useSyncExternalStore((fn) => sessionStore.subscribe(fn), () => Boolean(sessionStore.getSnapshot()?.running));
      const wasRunning = React.useRef(running);
      React.useEffect(() => {
        const was = wasRunning.current;
        wasRunning.current = running;
        if (!was || running) return undefined;
        const timer = setTimeout(() => setNonce({ n: Date.now(), force: true }), TURN_END_DELAY_MS);
        return () => clearTimeout(timer);
      }, [running]);

      // Place the panel above the trigger (below when there is no room), clamped to the viewport.
      React.useLayoutEffect(() => {
        if (!open) { setPos(null); return undefined; }
        function place() {
          const a = rootRef.current?.getBoundingClientRect();
          const p = panelRef.current;
          if (!a || !p) return;
          const w = p.offsetWidth;
          const ht = p.offsetHeight;
          const left = Math.min(Math.max(PANEL_MARGIN, a.left), window.innerWidth - w - PANEL_MARGIN);
          const aboveTop = a.top - PANEL_GAP - ht;
          const top = aboveTop >= PANEL_MARGIN ? aboveTop : Math.max(PANEL_MARGIN, Math.min(a.bottom + PANEL_GAP, window.innerHeight - ht - PANEL_MARGIN));
          setPos((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
        }
        place();
        const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : undefined;
        if (ro && panelRef.current) ro.observe(panelRef.current);
        window.addEventListener('resize', place);
        window.addEventListener('scroll', place, true);
        return () => {
          ro?.disconnect();
          window.removeEventListener('resize', place);
          window.removeEventListener('scroll', place, true);
        };
      }, [open]);

      // Close on Escape or a pointer press outside the trigger and panel.
      React.useEffect(() => {
        if (!open) return undefined;
        const inside = (target) => target instanceof Node && (rootRef.current?.contains(target) || panelRef.current?.contains(target));
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        const onDown = (e) => { if (!inside(e.target)) setOpen(false); };
        document.addEventListener('keydown', onKey);
        document.addEventListener('pointerdown', onDown, true);
        return () => {
          document.removeEventListener('keydown', onKey);
          document.removeEventListener('pointerdown', onDown, true);
        };
      }, [open]);

      if (state.status === 'hidden') return null;

      const busy = state.status === 'loading' || Boolean(state.refreshing);
      const refresh = () => setNonce({ n: Date.now(), force: true });
      // Open site links in the in-app sidebar browser; modifier clicks and a
      // missing browser keep the normal new-window behavior.
      const openLink = (e, url) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || !props.openInApp) return;
        // Desktop's Browser tab (a webview) shows any site. On Web (an iframe) a site that forbids embedding
        // opens in a new browser window; unknown (an older Host without the check) counts as not embeddable.
        const noFrame = state.data?.links?.noFrame;
        if (!desktopBrowser() && (!Array.isArray(noFrame) || noFrame.includes(url))) return;
        // Signed in as the DSH account when ai2e offers a one-time sign-in link (see openSignedIn).
        e.preventDefault();
        setOpen(false);
        openSignedIn(props.openInApp, url).catch(() => { window.open(url, '_blank', 'noopener,noreferrer'); });
      };

      const panel = open
        ? ReactDOM.createPortal(
            h('div', {
              ref: panelRef,
              id: panelId,
              role: 'dialog',
              'aria-label': state.data?.planName || t('title.fallback'),
              className: 's2ab-panel',
              style: pos ?? MEASURE_STYLE,
            }, h(Details, { t, state, now, refresh, busy, openLink,
              openAccount: props.openAccount ? () => { setOpen(false); props.openAccount(); } : undefined })),
            document.body)
        : null;

      return h('span', { ref: rootRef, className: 's2ab-anchor' },
        h('style', null, WB_CSS + CSS),
        h('button', {
          type: 'button',
          className: 's2ab-pill',
          'aria-haspopup': 'dialog',
          'aria-expanded': open,
          'aria-controls': open ? panelId : undefined,
          ref: pillRef,
          'aria-label': triggerReading(state, t).text,
          onPointerEnter: (e) => {
            if (e.pointerType === 'touch') return;
            clearTimeout(tipTimer.current);
            tipTimer.current = setTimeout(() => {
              const el = pillRef.current;
              // Only when the reading is cut off, like the host's stat pills.
              if (!el || ![...el.querySelectorAll('.s2ab-t-clip')].some((n) => n.scrollWidth > n.clientWidth)) return;
              const r = el.getBoundingClientRect();
              const half = Math.min(window.innerWidth / 4, 200);
              setTip({ left: Math.min(Math.max(r.left + r.width / 2, half + 12), window.innerWidth - half - 12), top: r.top - 8 });
            }, 200);
          },
          onPointerLeave: () => { clearTimeout(tipTimer.current); setTip(null); },
          onClick: () => {
            clearTimeout(tipTimer.current);
            setTip(null);
            if (!open) setNow(Date.now());
            setOpen(!open);
          },
        }, h(TriggerContent, { t, state })),
        tip && !open
          ? ReactDOM.createPortal(h('span', { className: 's2ab-tip', role: 'tooltip', style: { left: tip.left, top: tip.top } }, triggerReading(state, t).text), document.body)
          : null,
        panel);
    }

    /*@@MODULE ../ui-kit/src/wb-page.js as WbPage@@*/
    /*@@MODULE ../ui-kit/src/wb-tabs.js as WbTabsKit@@*/
    /*@@MODULE ../ui-kit/src/wb-select.js as WbSelectKit@@*/
    const WbTabs = WbTabsKit.createWbTabs(React);
    const WbSelect = WbSelectKit.createWbSelect(React);
    /*@@AI2E_ACCOUNT_PAGE@@*/

    return {
      invalidateAccountViews,
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ai2e-balance: dictionaries');
        const t = ctx.locale.bind(NS);
        registerAccountPage(ctx, t);
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'ai2e-balance',
          order: 50,
          inject: (sessionId) => {
            let directory;
            try {
              directory = ctx.get('modelDirectories')?.directoryFor(sessionId);
            } catch {
              directory = undefined;
            }
            let session;
            try {
              session = ctx.get('sessions')?.binding(sessionId)?.session;
            } catch {
              session = undefined;
            }
            return {
              t,
              session: session && typeof session.subscribe === 'function' ? session : undefined,
              directory: directory?.store,
              openInApp: (url) => {
                const sidebar = ctx.get('sidebarRight');
                if (!sidebar) throw new Error('in-app browser unavailable');
                sidebar.openTab('browser', { params: { url } });
              },
              openAccount: accountOpener(ctx),
              load: directory ? () => { directory.load().catch(() => {}); } : undefined,
            };
          },
        }, Balance));
      },
    };
