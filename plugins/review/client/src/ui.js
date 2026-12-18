// 通用控件与小工具。只用 React 与 rvw-/wb- 类名，不依赖任何 DSH Client 包。
const React = require('react');
const { WbSelect, tagClass } = require('./wb');
const { signature } = require('./snapshot');

const LoadStatus = require('../../../ui-kit/src/wb-load-status.js').createWbLoadStatus(React);
const h = React.createElement;
const { useCallback, useEffect, useRef, useState } = React;
const { cx, errorText, formatTime, addRefreshListeners, createWbHooks } = require('../../../ui-kit/src/wb-hooks.js');
const { useAction, useRefreshOnFocus } = createWbHooks(React);

function fill(text, params) {
  if (!params) return text;
  return String(text).replace(/\{(\w+)\}/g, (_m, key) => (params[key] === undefined ? '' : String(params[key])));
}

function Button(props) {
  const { kind, className, children, type, ...rest } = props;
  return h('button', Object.assign({ type: type || 'button', className: cx('wb-btn', kind === 'primary' && 'wb-btn-primary', kind === 'danger' && 'wb-btn-danger', kind === 'quiet' && 'wb-btn-ghost', className) }, rest), children);
}

function Badge(props) {
  return h('span', { className: cx(tagClass(props.tone), 'rvw-badge', props.className), title: props.title }, props.children);
}

function Select(props) {
  const { options, onValue, className, value, disabled } = props;
  return h(WbSelect, {
    className, value: value === undefined || value === null ? '' : String(value), disabled, 'aria-label': props['aria-label'],
    options: options.map((o) => ({ value: String(o.value), label: o.label, disabled: o.disabled })),
    onChange: (v) => onValue && onValue(v),
  });
}

// 页签：role=tablist/tab、aria-selected；选中项 tabIndex=0（其余 -1），←/→/Home/End 切换并移动焦点（自动激活）。
function Tabs(props) {
  const ids = props.items.map((item) => item.id);
  const onKeyDown = (event) => {
    const index = ids.indexOf(props.value);
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % ids.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + ids.length) % ids.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    event.preventDefault();
    props.onChange(ids[next]);
    const button = event.currentTarget && event.currentTarget.querySelectorAll ? event.currentTarget.querySelectorAll('[role=tab]')[next] : null;
    if (button && typeof button.focus === 'function') button.focus();
  };
  return h('div', { className: 'rvw-pills', role: 'tablist', 'aria-label': props.label, onKeyDown },
    props.items.map((item) => h('button', {
      key: item.id, type: 'button', role: 'tab', className: 'rvw-pill', 'aria-selected': props.value === item.id,
      tabIndex: props.value === item.id ? 0 : -1, 'data-tab': item.id,
      onClick: () => props.onChange(item.id),
    }, item.label, item.count === undefined ? null : h('span', { className: 'rvw-tab-count' }, item.count))));
}

function ErrorBox(props) {
  if (!props.error) return null;
  return h('div', { className: 'wb-notice', 'data-tone': 'error', role: 'alert' },
    h('div', { className: 'wb-notice-body' }, errorText(props.t, props.error)),
    props.children ? h('div', { className: 'wb-notice-actions' }, props.children) : null);
}

// 相对时间（刚刚 / N 分钟前 / N 小时前 / N 天前，超过一周显示日期）；完整时间放在 title 里。
function relativeTime(t, iso, now) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const seconds = Math.max(0, ((now === undefined ? Date.now() : now) - ms) / 1000);
  if (seconds < 60) return t('time.now');
  if (seconds < 3600) return t('time.min', { n: Math.floor(seconds / 60) });
  if (seconds < 86400) return t('time.hour', { n: Math.floor(seconds / 3600) });
  if (seconds < 7 * 86400) return t('time.day', { n: Math.floor(seconds / 86400) });
  return formatTime(iso);
}

// 复制到剪贴板：优先 Clipboard API，失败时退回 execCommand；返回是否成功。
async function copyText(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_error) {
    // 退回下面的做法
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return Boolean(ok);
  } catch (_error) {
    return false;
  }
}

// 读取类请求：返回 {status, value, error, reload}；依赖变化或 reload() 时重新请求，过期结果丢弃。
// reload({ silent: true })：后台刷新——不进入 loading，失败时保留已显示的内容（下一次再试）。
// 后台刷新绝不顶替仍在途的请求：否则服务端响应慢于轮询间隔时，每个响应都会被下一次轮询作废，页面永远停在加载占位。
// reload({ silent: true, force: true })：明确要最新数据（手动刷新、扫描完成后），不复用在途请求。
// 单次请求超过 LOAD_TIMEOUT_MS 仍无响应视为失败（TIMEOUT），页面给出错误和重试入口，而不是一直转圈。
const { createWbLoad, LOAD_TIMEOUT_MS } = require('../../../ui-kit/src/wb-load.js');
// options.cache：缓存键。页面只读共享本地缓存的快照并订阅变化，后台读取是唯一写入者（ui-kit/local-cache.js，A4A-2252）：
// 有快照时首屏立即显示（页面刷新后也一样），后台读取成功写回缓存并通知页面，失败时继续显示上次的快照而不是空白。
const { createLocalCache } = require('../../../ui-kit/src/local-cache.js');
const pageCache = createLocalCache({ namespace: 'review', ttlMs: 30000 });
const useLoad = createWbLoad(React, { cache: pageCache, signature, timeoutMs: LOAD_TIMEOUT_MS });

// 写操作：busy 状态 + 最近一次错误。
/**
 * 延迟显示的标志：on 持续 delay 毫秒才变 true（更快结束就从不显示，避免一闪而过）；一旦显示，至少保持 minVisible 毫秒再回到 false。
 */
function useDelayedFlag(on, delay = 200, minVisible = 400) {
  const [shown, setShown] = useState(false);
  const since = useRef(0);
  useEffect(() => {
    let timer = null;
    if (on && !shown) {
      timer = setTimeout(() => { since.current = Date.now(); setShown(true); }, delay);
    } else if (!on && shown) {
      timer = setTimeout(() => setShown(false), Math.max(0, minVisible - (Date.now() - since.current)));
    }
    return () => { if (timer !== null) clearTimeout(timer); };
  }, [on, shown, delay, minVisible]);
  return shown;
}

/** 窗口重新获得焦点、页面重新可见时调用 onRefresh（1.5 秒内只触发一次）。 */
// 页面可见时每 ms 毫秒调用一次 onTick（不可见的标签页不刷新）；回到可见时由 useRefreshOnFocus 立即刷新一次。
function usePolling(onTick, ms) {
  const latest = useRef(onTick);
  latest.current = onTick;
  useEffect(() => {
    const releaseInterval = clearInterval;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      latest.current();
    }, ms);
    return () => releaseInterval(timer);
  }, [ms]);
}

// clearPageCache: for tests and for any caller that must start cold.
const clearPageCache = () => pageCache.clear();
module.exports = { LoadStatus, clearPageCache, LOAD_TIMEOUT_MS, usePolling, h, cx, fill, Button, Badge, Select, Tabs, ErrorBox, errorText, formatTime, relativeTime, copyText, useLoad, useAction, useDelayedFlag, addRefreshListeners, useRefreshOnFocus };
