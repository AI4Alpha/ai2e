// Pure display boundary: never render request errors, payloads or internal diagnostics.
export function loadStatusModel(load = {}) {
  const stamp = load.updatedAt;
  const ms = typeof stamp === 'number' ? stamp : typeof stamp === 'string' ? Date.parse(stamp) : NaN;
  return { error: Boolean(load.error), stale: load.stale === true, refreshing: load.refreshing === true,
    updatedAt: Number.isFinite(ms) && ms > 0 && ms <= 8640000000000000 ? new Date(ms).toISOString() : null };
}

export function createWbLoadStatus(React) {
  const h = React.createElement;
  return function LoadStatus({ load, t }) {
    const model = loadStatusModel(load);
    const [shown, setShown] = React.useState(false);
    const since = React.useRef(0);
    React.useEffect(() => {
      let timer;
      if (model.refreshing && !shown) timer = setTimeout(() => { since.current = Date.now(); setShown(true); }, 200);
      else if (!model.refreshing && shown) timer = setTimeout(() => setShown(false), Math.max(0, 400 - (Date.now() - since.current)));
      return () => clearTimeout(timer);
    }, [model.refreshing, shown]);
    // One fixed line is present even when empty; long copy truncates rather than moving content.
    return h('div', { className: 'wb-load-status', style: { height: 28, minHeight: 28, display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden', whiteSpace: 'nowrap', fontSize: 12 }, 'data-stale': model.stale || undefined },
      h('span', { role: 'status', 'aria-live': 'polite', style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } },
        model.error ? t('load.failed') : shown ? t('load.refreshing') : model.stale ? t('load.stale') : '',
        model.error && model.stale ? ' · ' + t('load.stale') : ''),
      model.updatedAt ? h('time', { dateTime: model.updatedAt, title: model.updatedAt }, t('load.updated', { time: new Date(model.updatedAt).toLocaleTimeString() })) : null,
      model.error && typeof load.reload === 'function' ? h('button', { type: 'button', className: 'wb-btn wb-btn-sm wb-btn-ghost', disabled: model.refreshing, onClick: () => load.reload() }, t('retry')) : null);
  };
}
