// 会话标签（conversation.view）里的页面要「头部固定、内容区自己滚动」，必须先拿到一个确定的高度。
// 对话进行中宿主让标签区随内容增高，页面的 height:100% 算不出来：整页变成对话滚动条里的一长条，头部跟着滚走，
// 内部滚动区也因为没有高度限制而不能滚（滚轮落在它上面没有反应，只能拖右边的滚动条）。
// 宿主为此留了一个约定：标签内容里有 data-conversation-composer-overlay 时，标签区取满可用高度，输入框浮在底部。
// 这里给页面根元素打上这个标记，锁住外层滚动条，再把根元素的高度量到输入框上沿，页面自己的滚动区就有了边界。
// 不在会话标签里（主面板、右侧栏）默认什么也不做；传 viewportFallback 则退回按窗口底边量高度。
export function bindConversationViewport(el, options) {
  const win = (options && options.window) || (typeof window === 'undefined' ? null : window);
  if (!el || !win || typeof el.closest !== 'function') return () => {};
  const owner = el.closest('[data-conversation-scroll]');
  if (!owner && !(options && options.viewportFallback)) return () => {};
  const host = el.closest('[data-conversation-content]');
  const seat = host ? host.querySelector('[data-composer-seat]') : null;
  const saved = owner ? { overflow: owner.style.overflow, top: owner.scrollTop, left: owner.scrollLeft } : null;
  const hadOverlay = el.hasAttribute('data-conversation-composer-overlay');
  if (owner) {
    el.setAttribute('data-conversation-composer-overlay', '');
    owner.style.overflow = 'hidden';
    owner.scrollTop = 0;
  }
  const update = () => {
    if (owner) owner.scrollTop = 0;
    const top = el.getBoundingClientRect().top;
    const vv = win.visualViewport;
    const viewportBottom = vv ? vv.offsetTop + vv.height : win.innerHeight;
    let bottom = owner ? Math.min(viewportBottom, owner.getBoundingClientRect().bottom) : viewportBottom;
    if (seat && seat.getBoundingClientRect().height > 0) bottom = Math.min(bottom, seat.getBoundingClientRect().top - 16);
    const height = Math.max(0, Math.floor(bottom - top));
    if (el.style.height !== height + 'px') el.style.height = height + 'px';
  };
  update();
  const ro = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(update) : null;
  if (ro) {
    if (owner) ro.observe(owner); else if (el.parentElement) ro.observe(el.parentElement);
    if (seat) ro.observe(seat);
  }
  win.addEventListener('resize', update);
  if (win.visualViewport) win.visualViewport.addEventListener('resize', update);
  return () => {
    if (ro) ro.disconnect();
    win.removeEventListener('resize', update);
    if (win.visualViewport) win.visualViewport.removeEventListener('resize', update);
    el.style.removeProperty('height');
    if (owner && saved) {
      if (!hadOverlay) el.removeAttribute('data-conversation-composer-overlay');
      owner.style.overflow = saved.overflow;
      owner.scrollTop = saved.top;
      owner.scrollLeft = saved.left;
    }
  };
}
