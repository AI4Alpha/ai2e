// Read only the public bottom-bar marker. Popup proportions never depend on composer width.
function measurePopup({ doc, overlay }) {
  const box = overlay.getBoundingClientRect(), view = doc.defaultView;
  const bars = [...doc.querySelectorAll('[data-shell-bottom]')].filter(node => {
    const r = node.getBoundingClientRect(), style = view?.getComputedStyle(node);
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < box.bottom && style?.display !== 'none' && style?.visibility !== 'hidden';
  });
  const bottom = bars.length === 1 ? Math.max(0, box.bottom - bars[0].getBoundingClientRect().top) : 20;
  return { width: 400, bottom, mode: 'balanced' };
}
function observePopupPosition(element, { doc = element.ownerDocument } = {}) {
  const overlay = element.parentElement;
  if (!overlay) return () => {};
  let disposed = false, scheduled = false, resize;
  const update = () => {
    if (disposed) return;
    const next = measurePopup({ doc, overlay });
    for (const [key, value] of [['--review-popup-width', next.width + 'px'], ['--review-popup-bottom', next.bottom + 'px']]) {
      if (element.style.getPropertyValue(key) !== value) element.style.setProperty(key, value);
    }
    if (element.dataset.popupAlignment !== next.mode) element.dataset.popupAlignment = next.mode;
  };
  const schedule = () => { if (disposed || scheduled) return; scheduled = true; queueMicrotask(() => { scheduled = false; update(); }); };
  const Resize = doc.defaultView?.ResizeObserver;
  if (Resize) { resize = new Resize(schedule); resize.observe(overlay); for (const node of doc.querySelectorAll('[data-shell-bottom]')) resize.observe(node); }
  const Mutation = doc.defaultView?.MutationObserver;
  const mutation = Mutation ? new Mutation(() => { if (resize) for (const node of doc.querySelectorAll('[data-shell-bottom]')) resize.observe(node); schedule(); }) : null;
  mutation?.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
  doc.defaultView?.addEventListener('resize', schedule); update();
  return () => { disposed = true; resize?.disconnect(); mutation?.disconnect(); doc.defaultView?.removeEventListener('resize', schedule); };
}
module.exports = { measurePopup, observePopupPosition };
