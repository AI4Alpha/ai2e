    function useT(tBound) {
      return useCallback((key, params) => fill(tBound(key), params), [tBound]);
    }

    /** 每 ms 毫秒重新渲染一次（只用于时间文本）。 */
    function useNow(ms) {
      const [now, setNow] = useState(() => Date.now());
      useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(id);
      }, [ms]);
      return now;
    }

    /** 延迟显示 + 最短显示时长（AGENTS.md 加载反馈规则），快操作不闪。 */
    function useDelayedFlag(active) {
      const ref = useRef({ since: null, shownAt: null });
      const [, force] = useState(0);
      const now = Date.now();
      if (active && ref.current.since === null) ref.current.since = now;
      if (!active) ref.current.since = null;
      const flag = VM.delayedFlag({ active, since: ref.current.since, shownAt: ref.current.shownAt }, now);
      if (flag.visible && ref.current.shownAt === null) ref.current.shownAt = now;
      if (!flag.visible) ref.current.shownAt = null;
      useEffect(() => {
        if (flag.nextCheckMs === null) return undefined;
        const id = setTimeout(() => force((n) => n + 1), Math.max(0, flag.nextCheckMs) + 5);
        return () => clearTimeout(id);
      });
      return flag.visible;
    }

    let idSeq = 0;
    function useStableId(prefix) {
      const ref = useRef(null);
      if (ref.current === null) {
        idSeq += 1;
        ref.current = prefix + idSeq;
      }
      return ref.current;
    }

    function timeText(t, rel) {
      return rel ? t(rel.key, { n: rel.n }) : '';
    }

    function svg(size, children, extra) {
      return h('svg', Object.assign({ width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, extra), children);
    }
    function CaretIcon() {
      return h('span', { className: 'lna-caret' }, svg(12, h('path', { d: 'M4 6l4 4 4-4' })));
    }
    function CheckIcon({ size }) {
      return svg(size || 14, h('path', { d: 'M3.5 8.5l3 3 6-7' }), { strokeWidth: 1.8 });
    }
    function XIcon() {
      return svg(12, h('path', { d: 'M4.5 4.5l7 7M11.5 4.5l-7 7' }));
    }
    function WarnIcon() {
      return h('span', { className: 'lna-alert-icon' }, svg(16, [h('path', { key: 'a', d: 'M8 2.5l6 10.5H2z' }), h('path', { key: 'b', d: 'M8 6.5v3' }), h('path', { key: 'c', d: 'M8 11.5v.01' })]));
    }
    function MoreIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true },
        h('circle', { cx: 3.5, cy: 8, r: 1.25 }), h('circle', { cx: 8, cy: 8, r: 1.25 }), h('circle', { cx: 12.5, cy: 8, r: 1.25 }));
    }

    function StateLabel({ tone, children, title, running }) {
      return h('span', { className: 'lna-state', 'data-tone': tone, title }, h('span', { className: running ? 'lna-diag-spinner' : 'lna-dot', 'aria-hidden': true }), children);
    }

    /** 需要人处理的标记：文字加圆点，不只靠颜色；error 语气用于「需要人处理」，其余待处理项用 warn。 */
    function Badge({ children, title, tone }) {
      const error = tone === 'error';
      return h('span', { className: 'wb-tag lna-badge ' + (error ? 'wb-tag-error' : 'wb-tag-warn'), 'data-tone': error ? 'error' : 'warn', title }, h('span', { className: 'lna-dot' }), children);
    }

    /** 低频操作菜单：点外面或按 Esc 关闭；删除类操作要再点一次确认。 */
    function Menu({ t, items }) {
      const [open, setOpen] = useState(false);
      const [armed, setArmed] = useState(null);
      const [pos, setPos] = useState(null);
      const ref = useRef(null);
      // The panel is fixed to the viewport, so a scrolling or clipping settings body never hides or shifts it.
      const toggle = () => {
        if (!open && ref.current) { const r = ref.current.getBoundingClientRect(); setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) }); }
        setOpen(!open);
      };
      useEffect(() => {
        if (!open) return undefined;
        const close = () => setOpen(false);
        window.addEventListener('scroll', close, true);
        window.addEventListener('resize', close);
        const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
        document.addEventListener('pointerdown', onDown);
        document.addEventListener('keydown', onKey);
        return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
      }, [open]);
      useEffect(() => { if (!open) setArmed(null); }, [open]);
      return h('div', { className: 'wb-drop', ref },
        h('button', { type: 'button', className: 'wb-icon-btn', 'aria-haspopup': 'menu', 'aria-expanded': open, title: t('menu.more'), 'aria-label': t('menu.more'), onClick: toggle }, h(MoreIcon)),
        open ? h('div', { className: 'wb-drop-pop', role: 'menu', style: pos ? { position: 'fixed', top: pos.top, right: pos.right, left: 'auto', zIndex: 1000 } : undefined }, items.filter(Boolean).map((item) => h('button', {
          key: item.key, type: 'button', role: 'menuitem', className: 'wb-drop-item', 'data-danger': item.danger ? 'true' : undefined,
          onClick: () => {
            if (item.danger && armed !== item.key) { setArmed(item.key); return; }
            setOpen(false);
            item.onSelect();
          },
        }, item.danger && armed === item.key ? t('confirm.remove') : item.label))) : null);
    }

    /** 需要再点一次确认的按钮（恢复默认、移除）；3 秒或失焦后复原。 */
    function ConfirmButton({ label, confirmLabel, onConfirm, disabled, small }) {
      const [armed, setArmed] = useState(false);
      useEffect(() => {
        if (!armed) return undefined;
        const id = setTimeout(() => setArmed(false), 3000);
        return () => clearTimeout(id);
      }, [armed]);
      return h('button', {
        type: 'button', className: 'wb-btn ' + (armed ? 'wb-btn-danger' : 'wb-btn-ghost') + (small ? ' wb-btn-sm' : ''), disabled,
        onBlur: () => setArmed(false),
        onClick: () => {
          if (!armed) { setArmed(true); return; }
          setArmed(false);
          onConfirm();
        },
      }, armed ? confirmLabel : label);
    }

    function TrashIcon() {
      return WbIcons.wbIcon(h, 'trash', { size: WbIcons.WB_ICON_SIZE.row });
    }

    function EditIcon() {
      return WbIcons.wbIcon(h, 'edit', { size: WbIcons.WB_ICON_SIZE.row });
    }

    /** 删除项目工作区前的确认：只解除绑定，不删除目录里的文件。 */
    function RemoveWorkspaceDialog({ t, row, onClose, onConfirm }) {
      return h(Dialog, { t, title: t('weekly.removeTitle'), onClose },
        h('div', { className: 'lna-dlg-form' },
          h('div', { className: 'lna-form-note' }, t('weekly.removeBody', { name: row.name })),
          h('div', { className: 'lna-path lna-muted', title: row.cwd || undefined }, row.cwdLabel || row.cwd),
          h('div', { className: 'lna-dialog-foot' },
            h('button', { type: 'button', className: 'wb-btn', onClick: onClose }, t('form.cancel')),
            h('button', { type: 'button', className: 'wb-btn wb-btn-danger', onClick: onConfirm }, t('weekly.removeSubmit')))));
    }

    /**
     * 带文字提示的图标按钮。提示是 position:fixed 的兄弟节点（不被表格容器的 overflow 裁切），
     * 用探针元素换算 fixed 的包含块原点（页面根有 container-type），默认放在按钮上方、右对齐，放不下改放下方。
     */
    function IconButton(props) {
      const { tip, className, children, onClick, ...rest } = props;
      const btnRef = useRef(null);
      const probeRef = useRef(null);
      const popRef = useRef(null);
      const timer = useRef(0);
      const [shown, setShown] = useState(false);
      const hide = () => { clearTimeout(timer.current); setShown(false); };
      const show = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setShown(true), 250); };
      useEffect(() => () => clearTimeout(timer.current), []);
      useEffect(() => {
        const a = btnRef.current, p = popRef.current, probe = probeRef.current;
        if (!shown || !a || !p || !probe) return;
        const ar = a.getBoundingClientRect(), pw = Math.ceil(p.getBoundingClientRect().width), ph = Math.ceil(p.getBoundingClientRect().height), o = probe.getBoundingClientRect();
        const page = a.closest('.lna-page');
        const pr = page ? page.getBoundingClientRect() : { top: 0, left: 0, right: window.innerWidth };
        let top = ar.top - ph - 6;
        if (top < Math.max(0, pr.top)) top = ar.bottom + 6;
        const left = Math.max(pr.left + 4, Math.min(ar.right - pw, pr.right - pw - 4));
        p.style.width = pw + 'px';
        p.style.top = (top - o.top) + 'px';
        p.style.left = (left - o.left) + 'px';
        p.style.visibility = 'visible';
      }, [shown, tip]);
      return h(React.Fragment, null,
        h('button', { ...rest, ref: btnRef, type: 'button', className: 'wb-icon-btn' + (className ? ' ' + className : ''), onClick: (e) => { hide(); if (onClick) onClick(e); }, onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: (e) => { hide(); if (rest.onBlur) rest.onBlur(e); } }, children),
        h('span', { ref: probeRef, className: 'lna-tip-probe', 'aria-hidden': true }),
        shown && tip ? h('span', { ref: popRef, className: 'lna-tip-pop', role: 'tooltip', style: { visibility: 'hidden', top: 0, left: 0, width: 'max-content', maxWidth: 260, boxSizing: 'border-box', whiteSpace: 'normal', overflowWrap: 'anywhere', wordBreak: 'normal' } }, tip) : null);
    }

    /**
     * 弹层定位：position:fixed（不被表格单元格裁切），按触发器与页面可视区计算（VM.placePopover）。
     * 用同一父元素下的探针元素换算 fixed 的包含块原点（祖先有 container-type / transform 时 fixed 不再相对视口）。
     */
    function usePlacement(open, anchorRef, popRef, probeRef, minWidth, maxWidth) {
      const run = useCallback(() => {
        const a = anchorRef.current;
        const p = popRef.current;
        const probe = probeRef.current;
        if (!a || !p || !probe) return;
        const page = a.closest('.lna-page');
        const pr = page ? page.getBoundingClientRect() : null;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const bounds = { top: Math.max(0, pr ? pr.top : 0), left: Math.max(0, pr ? pr.left : 0), right: Math.min(vw, pr ? pr.right : vw), bottom: Math.min(vh, pr ? pr.bottom : vh) };
        const origin = probe.getBoundingClientRect();
        p.style.maxHeight = 'none';
        const placed = VM.placePopover(a.getBoundingClientRect(), bounds, { minWidth, maxWidth, contentHeight: p.offsetHeight });
        p.style.width = placed.width + 'px';
        p.style.maxHeight = placed.maxHeight + 'px';
        p.style.top = (placed.top - origin.top) + 'px';
        p.style.left = (placed.left - origin.left) + 'px';
        p.setAttribute('data-side', placed.side);
      }, [anchorRef, popRef, probeRef, minWidth, maxWidth]);
      useLayoutEffect(() => {
        if (open) run();
      });
      useEffect(() => {
        if (!open) return undefined;
        const onMove = (e) => {
          if (popRef.current && e && e.target instanceof Node && popRef.current.contains(e.target)) return;
          run();
        };
        window.addEventListener('scroll', onMove, true);
        window.addEventListener('resize', onMove);
        return () => {
          window.removeEventListener('scroll', onMove, true);
          window.removeEventListener('resize', onMove);
        };
      }, [open, run, popRef]);
    }