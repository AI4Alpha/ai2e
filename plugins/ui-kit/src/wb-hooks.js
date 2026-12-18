// Shared small helpers every plugin page uses the same way: class-name join, error and time text, refresh-on-focus and the busy/error
// state of one user action. ES module without imports: a plugin build inlines it (require('../../../ui-kit/src/wb-hooks.js')) and
// calls createWbHooks(React) for the two hooks. useLoad stays per plugin: its caching and timeout behaviour differs on purpose.

export function cx() {
  return Array.prototype.filter.call(arguments, Boolean).join(' ');
}

/** The text of an API error: the plugin's own 'err.<CODE>' text when it has one, else its 'err.UNKNOWN', plus the server message. */
export function errorText(t, error) {
  if (!error) return '';
  const key = 'err.' + error.code;
  const known = t(key);
  const label = known && known !== key && !String(known).endsWith(key) ? known : t('err.UNKNOWN');
  return label + (error.message ? '：' + error.message : '');
}

/** YYYY-MM-DD HH:mm in local time; an unparseable value is shown as given. */
export function formatTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/** Calls onRefresh when the window regains focus or becomes visible, at most once per minGapMs (default 1500). Returns the remover. */
export function addRefreshListeners(onRefresh, minGapMs) {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
  const gap = minGapMs === undefined ? 1500 : minGapMs;
  let last = 0;
  const fire = () => {
    const now = Date.now();
    if (now - last < gap) return;
    last = now;
    onRefresh();
  };
  const onFocus = () => fire();
  const onVisible = () => { if (document.visibilityState === 'visible') fire(); };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export function createWbHooks(React) {
  const { useCallback, useEffect, useRef, useState } = React;
  /** { busy, error, setError, run(call) }: run() awaits an API call returning {ok, value|error}; late results after unmount are dropped. */
  function useAction() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const mounted = useRef(true);
    useEffect(() => () => { mounted.current = false; }, []);
    const run = useCallback(async (call) => {
      setBusy(true);
      setError(null);
      const outcome = await call();
      if (mounted.current) {
        setBusy(false);
        if (!outcome || !outcome.ok) setError((outcome && outcome.error) || { code: 'UNKNOWN', message: '' });
      }
      return outcome || { ok: false, error: { code: 'UNKNOWN', message: '' } };
    }, []);
    return { busy, error, setError, run };
  }
  function useRefreshOnFocus(onRefresh) {
    const latest = useRef(onRefresh);
    latest.current = onRefresh;
    useEffect(() => addRefreshListeners(() => latest.current()), []);
  }
  return { useAction, useRefreshOnFocus };
}
