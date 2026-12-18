// WbSelect: a self-drawn select (combobox trigger + listbox popup) shared by Workbench plugins.
// ES module without imports: a plugin build inlines it with /*@@MODULE ../ui-kit/src/wb-select.js as WbSelectKit@@*/ and calls
// WbSelectKit.createWbSelect(React) once. It uses nothing but the React handed in (createElement and hooks), no react-dom.
//
// props: options [{ value, label, description?, disabled? }], value, onChange(value), disabled, placeholder,
//   'aria-label', id, className (on the root), style, onFocus, onOpenChange(open), menuClassName.
// The popup is position:fixed, placed from the trigger rect: left-aligned, at least as wide as the trigger, flipped upwards
// when there is less room below than above, and closed on scroll or resize, so no overflow container clips it. A containing
// block created by an ancestor (transform, contain, container-type) is measured and compensated for.
export function createWbSelect(React) {
  const h = React.createElement;
  const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React;
  const MENU_MAX = 280;
  const GAP = 4;
  const EDGE = 8;
  let seq = 0;

  const svg = (className, size, children) => h('svg', { className, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' }, children);

  function nextEnabled(options, from, step) {
    const n = options.length;
    if (!n) return -1;
    let i = from;
    for (let k = 0; k < n; k++) {
      i = (i + step + n) % n;
      if (!options[i].disabled) return i;
    }
    return -1;
  }
  const edgeEnabled = (options, last) => {
    const list = last ? options.map((_o, i) => i).reverse() : options.map((_o, i) => i);
    return list.find((i) => !options[i].disabled) ?? -1;
  };

  function WbSelect(props) {
    const { options = [], value, onChange, disabled, placeholder, id, className, style, menuClassName, onFocus, onOpenChange } = props;
    const idRef = useRef(null);
    if (idRef.current === null) idRef.current = 'wb-select-' + (++seq);
    const listId = idRef.current + '-list';
    const [open, setOpenState] = useState(false);
    const [cursor, setCursor] = useState(-1);
    const rootRef = useRef(null);
    const triggerRef = useRef(null);
    const menuRef = useRef(null);
    const selected = options.findIndex((o) => o.value === value);
    const isDisabled = !!disabled || !options.length;
    const hasDescription = options.some((o) => o.description);

    const setOpen = setOpenState;
    const seen = useRef(false);
    useEffect(() => {
      if (seen.current && onOpenChange) onOpenChange(open);
      seen.current = true;
    }, [open]);
    const openMenu = () => {
      if (isDisabled) return;
      setCursor(selected >= 0 && !options[selected].disabled ? selected : edgeEnabled(options, false));
      setOpen(true);
    };
    const choose = (i) => {
      const option = options[i];
      if (!option || option.disabled) return;
      setOpen(false);
      if (triggerRef.current) triggerRef.current.focus();
      if (option.value !== value && onChange) onChange(option.value);
    };

    // Place the fixed menu next to the trigger before paint.
    const place = useCallback(() => {
      const menu = menuRef.current;
      const trigger = triggerRef.current;
      if (!menu || !trigger) return;
      const box = trigger.getBoundingClientRect();
      const vw = window.innerWidth || document.documentElement.clientWidth;
      const vh = window.innerHeight || document.documentElement.clientHeight;
      menu.style.left = '0px';
      menu.style.top = '0px';
      menu.style.maxHeight = MENU_MAX + 'px';
      menu.style.minWidth = box.width + 'px';
      // Rows with a description wrap inside the trigger's width; plain labels may grow to their content.
      menu.style.maxWidth = hasDescription ? Math.max(box.width, 160) + 'px' : '';
      // At (0,0) the menu sits on the origin of its containing block: the viewport, or an ancestor with transform/contain.
      const origin = menu.getBoundingClientRect();
      const width = origin.width;
      const natural = Math.min(menu.scrollHeight + 2, MENU_MAX);
      const below = vh - box.bottom - GAP - EDGE;
      const above = box.top - GAP - EDGE;
      const up = natural > below && above > below;
      const room = Math.max(up ? above : below, 80);
      const height = Math.min(natural, room);
      const left = Math.max(EDGE, Math.min(box.left, vw - width - EDGE));
      const top = up ? box.top - GAP - height : box.bottom + GAP;
      menu.style.maxHeight = Math.min(MENU_MAX, room) + 'px';
      menu.style.left = (left - origin.left) + 'px';
      menu.style.top = (top - origin.top) + 'px';
      menu.style.visibility = 'visible';
    }, [hasDescription]);
    useLayoutEffect(() => { if (open) place(); }, [open, options, place]);

    useEffect(() => {
      if (!open) return undefined;
      const onDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
      const onScroll = (e) => { if (!(menuRef.current && e.target && menuRef.current.contains(e.target))) setOpen(false); };
      const onResize = () => setOpen(false);
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onResize);
      return () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onResize);
      };
    }, [open]);

    // Keep the cursor row visible while moving with the keyboard.
    useEffect(() => {
      const menu = menuRef.current;
      const row = open && menu ? menu.children[cursor] : null;
      if (!row) return;
      if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop - 4;
      else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight + 4;
    }, [open, cursor]);

    const onKeyDown = (e) => {
      const key = e.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        e.preventDefault();
        if (!open) return openMenu();
        const step = key === 'ArrowDown' ? 1 : -1;
        setCursor((c) => (c < 0 ? (step > 0 ? edgeEnabled(options, false) : edgeEnabled(options, true)) : nextEnabled(options, c, step)));
      } else if (key === 'Home' || key === 'End') {
        if (!open) return;
        e.preventDefault();
        setCursor(edgeEnabled(options, key === 'End'));
      } else if (key === 'Enter' || key === ' ') {
        e.preventDefault();
        if (!open) openMenu();
        else choose(cursor);
      } else if (key === 'Escape') {
        if (!open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      } else if (key === 'Tab' && open) setOpen(false);
    };

    const current = selected >= 0 ? options[selected] : null;
    return h('span', { className: 'wb-select-root' + (className ? ' ' + className : ''), style, ref: rootRef },
      h('button', {
        type: 'button', id, ref: triggerRef, className: 'wb-select', role: 'combobox', disabled: isDisabled,
        'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': open ? listId : undefined,
        'aria-activedescendant': open && cursor >= 0 ? idRef.current + '-opt-' + cursor : undefined,
        'aria-label': props['aria-label'], 'aria-labelledby': props['aria-labelledby'],
        'aria-describedby': props['aria-describedby'], 'aria-invalid': props['aria-invalid'], 'aria-required': props['aria-required'],
        onClick: () => (open ? setOpen(false) : openMenu()), onKeyDown, onFocus,
      },
      h('span', { className: 'wb-select-text' + (current ? '' : ' wb-select-placeholder') }, current ? current.label : (placeholder || '')),
      svg('wb-select-arrow', 14, h('path', { d: 'M6 9l6 6 6-6' }))),
      open ? h('ul', { ref: menuRef, id: listId, role: 'listbox', className: 'wb-menu' + (menuClassName ? ' ' + menuClassName : ''), 'aria-label': props['aria-label'], 'aria-labelledby': props['aria-labelledby'], style: { visibility: 'hidden', left: 0, top: 0 } },
        options.map((o, i) => h('li', {
          key: String(o.value), id: idRef.current + '-opt-' + i, role: 'option', 'aria-selected': i === selected ? 'true' : 'false', 'aria-disabled': o.disabled ? 'true' : undefined,
          className: 'wb-option' + (i === cursor ? ' is-cursor' : '') + (i === selected ? ' is-selected' : '') + (o.disabled ? ' is-disabled' : ''),
          onMouseDown: (e) => e.preventDefault(), onMouseEnter: () => { if (!o.disabled) setCursor(i); }, onClick: () => choose(i),
        },
        h('span', { className: 'wb-option-main' }, h('span', { className: 'wb-option-label' }, o.label),
          i === selected ? svg('wb-option-check', 14, h('path', { d: 'M5 12l5 5 9-10' })) : null),
        o.description ? h('span', { className: 'wb-option-desc' }, o.description) : null))) : null);
  }
  return WbSelect;
}
