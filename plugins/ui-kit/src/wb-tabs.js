// 下划线页签：role=tablist / tab，方向键、Home、End 切换并移动焦点。面板由调用方渲染。
export const WB_TABS_CSS = `
.wb-tabs{display:flex;flex-wrap:wrap;gap:24px;border-bottom:1px solid var(--dsw-alias-border-l1);margin:0 0 16px}
.wb-tab{height:40px;padding:0 2px;margin-bottom:-1px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:14px;font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:8px}
.wb-tab:hover{color:var(--dsw-alias-label-primary)}
.wb-tab[aria-selected=true]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-label-primary);font-weight:600}
.wb-tab:focus-visible{outline:2px solid var(--dsw-alias-label-primary);outline-offset:-2px;border-radius:4px}
.wb-tab-count{min-width:20px;height:20px;padding:0 4px;box-sizing:border-box;border-radius:6px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-size:12px;font-weight:600;line-height:20px;text-align:center}
`;

/** props: items [{ id, label, badge? }], value, onChange(id), label, idPrefix, className */
export function createWbTabs(React) {
  const h = React.createElement;
  return function WbTabs(props) {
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
      const list = event.currentTarget;
      const button = list && list.querySelectorAll ? list.querySelectorAll('[role=tab]')[next] : null;
      if (button && typeof button.focus === 'function') button.focus();
      // 切换后页签可能随面板一起重新挂载：按 id 再聚焦一次
      if (props.idPrefix && typeof document !== 'undefined') {
        const id = props.idPrefix + '-tab-' + ids[next];
        setTimeout(() => {
          const again = document.getElementById(id);
          if (again && document.activeElement !== again && typeof again.focus === 'function') again.focus();
        }, 0);
      }
    };
    return h('div', { className: 'wb-tabs' + (props.className ? ' ' + props.className : ''), role: 'tablist', 'aria-label': props.label, onKeyDown },
      props.items.map((item) => h('button', {
        key: item.id, type: 'button', role: 'tab', className: 'wb-tab', 'aria-selected': props.value === item.id,
        tabIndex: props.value === item.id ? 0 : -1,
        id: props.idPrefix ? props.idPrefix + '-tab-' + item.id : undefined,
        'aria-controls': props.idPrefix ? props.idPrefix + '-panel' : undefined,
        onClick: () => props.onChange(item.id),
      }, item.label, item.badge ? h('span', { className: 'wb-tab-count' }, item.badge) : null)));
  };
}
