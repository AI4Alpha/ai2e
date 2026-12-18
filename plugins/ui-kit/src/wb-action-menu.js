// Imports-free factory for inline plugin builds. Reuses WB_DROP_CSS.
// renderTrigger receives DOM button props; spread them on the consumer's icon button.
export function createWbActionMenu(React) {
  const { createElement: h, useState, useRef, useLayoutEffect, useEffect, useId } = React;
  return function ActionMenu({ label, items = [], disabled = false, renderTrigger }) {
    const [open, setOpen] = useState(false);
    const root = useRef(null);
    const menu = useRef(null);
    const last = useRef(false);
    const id = useId();
    const unavailable = disabled || !items.length;
    const trigger = () => root.current?.querySelector('[aria-haspopup="menu"]');
    const buttons = () => [...(menu.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [])];
    const focusEdge = (end) => { const list = buttons(); (end ? list[list.length - 1] : list[0])?.focus(); if (!list.length) menu.current?.focus(); };
    const show = (end = false) => { if (unavailable) return; last.current = end; if (open) focusEdge(end); else setOpen(true); };
    const close = (restore = false) => { setOpen(false); if (restore) trigger()?.focus(); };
    useLayoutEffect(() => { if (open) focusEdge(last.current); }, [open]);
    useEffect(() => { if (unavailable) setOpen(false); }, [unavailable]);
    useLayoutEffect(() => {
      if (!open) return;
      const popup = menu.current;
      const doc = popup.ownerDocument;
      const win = doc.defaultView;
      const place = () => {
        const box = trigger()?.getBoundingClientRect();
        if (!box) return;
        const edge = 8, gap = 4;
        const width = Math.max(0, win.innerWidth - edge * 2);
        Object.assign(popup.style, { position: 'fixed', left: '0px', right: 'auto', top: '0px', minWidth: Math.min(96, width) + 'px', maxWidth: width + 'px', maxHeight: '280px', overflowY: 'auto', zIndex: '1000' });
        // Measuring at zero compensates a transformed ancestor's fixed containing block.
        const origin = popup.getBoundingClientRect();
        const natural = Math.min(280, Math.max(origin.height, popup.scrollHeight + 2));
        const below = Math.max(0, win.innerHeight - box.bottom - gap - edge);
        const above = Math.max(0, box.top - gap - edge);
        const up = natural > below && above > below;
        const height = Math.min(natural, up ? above : below);
        const left = Math.max(edge, Math.min(box.right - origin.width, win.innerWidth - origin.width - edge));
        const top = Math.max(edge, Math.min(up ? box.top - gap - height : box.bottom + gap, win.innerHeight - height - edge));
        Object.assign(popup.style, { left: (left - origin.left) + 'px', top: (top - origin.top) + 'px', maxHeight: height + 'px' });
      };
      const outside = (event) => { if (!root.current?.contains(event.target)) setOpen(false); };
      const scroll = (event) => { if (!popup.contains(event.target)) place(); };
      place();
      doc.addEventListener('pointerdown', outside, true);
      doc.addEventListener('focusin', outside);
      doc.addEventListener('scroll', scroll, true);
      win.addEventListener('resize', place);
      return () => {
        doc.removeEventListener('pointerdown', outside, true);
        doc.removeEventListener('focusin', outside);
        doc.removeEventListener('scroll', scroll, true);
        win.removeEventListener('resize', place);
      };
    }, [open, items]);
    const triggerProps = {
      type: 'button', disabled: unavailable, 'aria-label': label, 'aria-haspopup': 'menu',
      'aria-expanded': open, 'aria-controls': open ? id : undefined,
      onClick: () => open ? close() : show(),
      onKeyDown: (event) => {
        if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
          event.preventDefault(); event.stopPropagation(); show(event.key === 'ArrowUp');
        }
      }
    };
    return h('span', { className: 'wb-drop', ref: root },
      renderTrigger ? renderTrigger(triggerProps) : h('button', { ...triggerProps, className: 'wb-btn' }, label),
      open && h('div', { className: 'wb-drop-pop', role: 'menu', id, 'aria-label': label, ref: menu, tabIndex: -1,
        onKeyDown: (event) => {
          const list = buttons();
          const index = list.indexOf(menu.current.ownerDocument.activeElement);
          if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault(); event.stopPropagation();
            if (event.key === 'Home' || event.key === 'End') focusEdge(event.key === 'End');
            else list[(index + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
          } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
          else if (event.key === 'Tab') close(true);
          else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); list[index]?.click(); }
        }
      }, items.map((item) => h('button', { key: item.key, type: 'button', role: 'menuitem', tabIndex: -1,
        className: 'wb-drop-item', disabled: !!item.disabled, 'aria-disabled': !!item.disabled, 'data-danger': item.danger ? 'true' : undefined,
        onClick: () => { if (item.disabled) return; close(true); item.onSelect?.(); }
      }, item.label))));
  };
}
