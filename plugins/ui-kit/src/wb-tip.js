// WbTip: the shared round "?" hint with a rich tooltip. ES module without imports: a plugin build inlines it as a module named WbTipKit and calls WbTipKit.createWbTip(React) once, and uses wb-settings.js's CSS (the .wb-tip / .wb-tip-pop rules live there).
// <WbTip text="**标题**\n- 条目一\n- 条目二 `代码`" tone="info|warn|error" side="end" />
// text is a small Markdown subset: blank line = paragraph, "- " / "* " / "1. " lists, **bold**, `code`; a single newline is a line break.
// The bubble is position:fixed (never clipped by an overflow container), opens at once on hover or focus and closes on leave, Esc or blur.
export function parseTipMarkdown(text) {
  const lines = String(text == null ? '' : text).replace(/\r/g, '').split('\n');
  const blocks = [];
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) { blocks.push({ type: 'p', lines: para }); para = []; } };
  const flushList = () => { if (list) { blocks.push(list); list = null; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (!line.trim()) { flushPara(); flushList(); continue; }
    if (bullet || numbered) {
      flushPara();
      const ordered = Boolean(numbered);
      if (!list || list.ordered !== ordered) { flushList(); list = { type: 'list', ordered, items: [] }; }
      list.items.push((bullet || numbered)[1]);
      continue;
    }
    flushList();
    para.push(line.trim());
  }
  flushPara(); flushList();
  return blocks;
}
export function parseTipInline(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { type: 'b', value: m[1] } : { type: 'code', value: m[2] });
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}
export function createWbTip(React) {
  const h = React.createElement;
  const { useState, useRef, useEffect } = React;
  const useLayoutEffect = React.useLayoutEffect || React.useEffect;
  const inline = (text) => parseTipInline(text).map((part, i) => part.type === 'b' ? h('strong', { key: i }, part.value) : part.type === 'code' ? h('code', { key: i }, part.value) : part.value);
  const body = (text) => parseTipMarkdown(text).map((block, i) => block.type === 'p'
    ? h('p', { key: i }, block.lines.map((line, j) => [j ? h('br', { key: 'b' + j }) : null, h('span', { key: j }, inline(line))]))
    : h(block.ordered ? 'ol' : 'ul', { key: i }, block.items.map((item, j) => h('li', { key: j }, inline(item)))));
  function WbTip({ text, tone, side, label }) {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState(null);
    const ref = useRef(null);
    const pop = useRef(null);
    const timer = useRef(null);
    const show = () => { clearTimeout(timer.current); setOpen(true); };
    const hide = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(false), 60); };
    useEffect(() => () => clearTimeout(timer.current), []);
    useLayoutEffect(() => {
      if (!open || !ref.current || !pop.current) { setPos(null); return; }
      const a = ref.current.getBoundingClientRect();
      const b = pop.current.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      let left = side === 'end' ? a.right - b.width : a.left - 8;
      left = Math.max(8, Math.min(left, vw - b.width - 8));
      let top = a.bottom + 6;
      if (top + b.height > vh - 8 && a.top - b.height - 6 > 8) top = a.top - b.height - 6;
      setPos({ left, top });
    }, [open, text]);
    useEffect(() => {
      if (!open) return undefined;
      const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
      const onScroll = () => setOpen(false);
      document.addEventListener('keydown', onKey);
      window.addEventListener('scroll', onScroll, true);
      return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('scroll', onScroll, true); };
    }, [open]);
    if (!text) return null;
    return h('span', { ref, className: 'wb-tip', tabIndex: 0, role: 'note', 'aria-label': label || String(text).replace(/[*`]/g, ''), 'data-tip': text, 'data-rich': 'true', 'data-tone': tone, 'data-side': side,
      onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide },
      open ? h('span', { ref: pop, className: 'wb-tip-pop', role: 'tooltip', style: pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }, onMouseEnter: show, onMouseLeave: hide }, body(text)) : null);
  }
  return { WbTip };
}
