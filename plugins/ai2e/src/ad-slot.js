// 推荐位（FDE-8，代码里沿用 AdSlot 名称）。由 ai2e client 内联，经 ctx.reflect.provide('workbenchAds') 提供给自研插件：
//   const Ad = ctx.get('workbenchAds')?.AdSlot; Ad ? h(Ad, { placement: 'review-list' }) : null
// 同一个框里轮流显示 Carbon 广告和 ads.json 里的返佣推广（云服务器等），框在视野内且页面在前台时每 30 秒换一条。
// Carbon 部分按其 API integration 文档：每次显示一条 Carbon 广告就请求一次（不复用旧响应）；没有投放时显示自己的推广；
// 样式是与页面其他卡片一致的推荐卡片（标识、标题、说明、右上角「推荐」、可选的优惠行）；整张卡片一个链接（新标签、rel="sponsored noopener"），
// Carbon 的「ads via Carbon」是卡片内单独的链接，不在主链接里；图片不裁剪；
// 图片显示后触发 pixel；在视野内满一秒才记 statview。
// 都没有内容时不渲染任何东西，所以广告位只放在内容末尾，出现时不推动上方内容；框在宿主容器内靠右（margin-left:auto），放在页面末尾即位于右下角。
export const AD_SLOT_CSS = `
.wb-ad-slot{width:100%;max-width:480px;min-width:0;margin-left:auto;font-family:inherit}
.wb-ad-item{animation:wb-ad-in .2s ease-out}
@keyframes wb-ad-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.wb-ad-item{animation:none}}
.wb-ad-card{position:relative;display:flex;flex-direction:column;gap:12px;box-sizing:border-box;padding:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base));color:var(--dsw-alias-label-primary);transition:border-color .12s}
.wb-ad-card:hover,.wb-ad-card:focus-within{border-color:var(--dsw-alias-border-l3)}
.wb-ad-link{position:absolute;inset:0;z-index:1;border-radius:inherit}
.wb-ad-link:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.wb-ad-head{display:flex;align-items:flex-start;gap:12px;min-width:0}
.wb-ad-logo{flex:none;display:flex;align-items:center;justify-content:center;width:44px;height:44px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-secondary);overflow:hidden}
.wb-ad-logo img{display:block;width:28px;height:28px;object-fit:contain}
.wb-ad-logo[data-kind=carbon]{width:72px;height:56px;border:0;border-radius:6px;background:transparent}
.wb-ad-logo[data-kind=carbon] img{width:100%;height:100%}
.wb-ad-body{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.wb-ad-title{font-size:15px;line-height:22px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wb-ad-desc{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.wb-ad-side{flex:none;align-self:stretch;display:flex;flex-direction:column;align-items:flex-end;justify-content:space-between;gap:8px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.wb-ad-tag{display:flex;gap:4px;white-space:nowrap}
.wb-ad-tag a{position:relative;z-index:2;color:inherit;text-decoration:none}
.wb-ad-tag a:hover{text-decoration:underline}
.wb-ad-go{display:flex;transition:color .12s}
.wb-ad-card:hover .wb-ad-go{color:var(--dsw-alias-label-primary)}
.wb-ad-offer{display:flex;align-items:baseline;gap:6px;padding:8px 12px;border-radius:8px;background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 8%,transparent);color:var(--dsw-alias-state-business-primary);font-size:13px;line-height:20px;font-weight:600;overflow-wrap:anywhere}
`;

const HEX = /^#[0-9a-f]{3,8}$/i;
const PLACEMENT = /^[a-z][a-z0-9-]{0,31}$/;
export const ROTATE_SECONDS = 30;

function blobUrl(image) {
  if (!image || typeof image.data !== 'string' || typeof image.mime !== 'string') return '';
  try {
    const bytes = Uint8Array.from(atob(image.data), c => c.charCodeAt(0));
    return URL.createObjectURL(new Blob([bytes], { type: image.mime }));
  } catch { return ''; }
}

function shuffle(list, random = Math.random) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** 广告是否算在视野内：面积 ≥ 242500px² 时 30%，否则 50%。 */
const inViewRatio = (rect) => rect.width * rect.height >= 242500 ? 0.3 : 0.5;

/** 在视野内满一秒后回调一次（切到后台标签页或滚出视野重新计时）。 */
export function watchView(el, onViewed) {
  if (!el || typeof IntersectionObserver !== 'function') return () => {};
  let inView = false, counting = false, timer = null, done = false;
  const stop = () => { clearTimeout(timer); io.disconnect(); document.removeEventListener('visibilitychange', check); };
  function check() {
    const now = inView && !document.hidden;
    if (now === counting || done) return;
    counting = now;
    clearTimeout(timer);
    if (now) timer = setTimeout(() => { done = true; stop(); onViewed(); }, 1000);
  }
  const io = new IntersectionObserver(([entry]) => {
    inView = entry.intersectionRatio >= inViewRatio(entry.boundingClientRect);
    check();
  }, { threshold: [0, 0.3, 0.5, 1] });
  io.observe(el);
  document.addEventListener('visibilitychange', check);
  return stop;
}

/** 持续报告框是否可见（在视野内且页面在前台），轮换计时只在可见时走。 */
export function watchVisible(el, onChange) {
  if (!el || typeof IntersectionObserver !== 'function') return () => {};
  let inView = false;
  const report = () => onChange(inView && !document.hidden);
  const io = new IntersectionObserver(([entry]) => { inView = entry.intersectionRatio >= inViewRatio(entry.boundingClientRect); report(); }, { threshold: [0, 0.3, 0.5, 1] });
  io.observe(el);
  document.addEventListener('visibilitychange', report);
  return () => { io.disconnect(); document.removeEventListener('visibilitychange', report); };
}

function CloudIcon(h) {
  return h('svg', { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 8.97V18H7Z' }));
}

function GoIcon(h) {
  return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M5 11 11 5M6 5h5v5' }));
}

/**
 * request(body) => Promise<json>：POST /api/workbench/ads。label() 返回本地化的「推荐」，english() 为 true 时优先用英文推广文案。
 * options.random、options.tickMs 只供测试替换。
 */
export function createAdSlot(React, request, label, english = () => false, options = {}) {
  const h = React.createElement;
  const random = options.random || Math.random;
  const tickMs = options.tickMs || 1000;
  function AdSlot({ placement }) {
    const valid = typeof placement === 'string' && PLACEMENT.test(placement);
    const [order, setOrder] = React.useState(null);
    const [index, setIndex] = React.useState(0);
    const [current, setCurrent] = React.useState(null);
    const slot = React.useRef(null);
    const visible = React.useRef(false);
    const renderedSent = React.useRef('');

    // 内容来源：Carbon（启用时排第一）＋ 推广条目（随机顺序）。
    React.useEffect(() => {
      if (!valid) return undefined;
      let alive = true;
      request({ op: 'slot' }).then((info) => {
        if (!alive || !info || !info.ok) return;
        const promos = Array.isArray(info.promotions) ? info.promotions.filter(p => p && typeof p.url === 'string' && p.title && p.text) : [];
        setOrder([...(info.carbon ? [{ kind: 'carbon' }] : []), ...shuffle(promos, random).map(promo => ({ kind: 'promo', promo }))]);
      }).catch(() => {});
      return () => { alive = false; };
    }, [placement]);

    // 当前这一条：推广的图标由 Host 下载转交，这里转成对象 URL；Carbon 每次轮到都重新请求，没有投放就从顺序里去掉 Carbon。
    const item = order && order.length ? order[index % order.length] : null;
    React.useEffect(() => {
      if (!item) { setCurrent(null); return undefined; }
      if (item.kind === 'promo') {
        const icon = blobUrl(item.promo.icon);
        setCurrent({ kind: 'promo', promo: item.promo, icon });
        return () => { if (icon) URL.revokeObjectURL(icon); };
      }
      let alive = true;
      const urls = [];
      request({ op: 'serve', placement }).then((result) => {
        if (!alive) return;
        const ad = result && result.ok ? result.ad : null;
        const image = ad ? blobUrl(ad.image) : '';
        const logo = ad && ad.format === 'cover' ? blobUrl(ad.logo) : '';
        for (const url of [image, logo]) if (url) urls.push(url);
        const usable = ad && typeof ad.token === 'string' && typeof ad.link === 'string' && image && (ad.format !== 'cover' || (logo && HEX.test(ad.backgroundColor || '')));
        if (usable) { setCurrent({ kind: 'carbon', ad, image, logo }); return; }
        setOrder(list => (list || []).filter(entry => entry.kind !== 'carbon'));
        setIndex(0);
      }).catch(() => { if (alive) { setOrder(list => (list || []).filter(entry => entry.kind !== 'carbon')); setIndex(0); } });
      return () => { alive = false; for (const url of urls) URL.revokeObjectURL(url); };
    }, [item, placement]);

    // 轮换：可见时累计秒数，满 30 秒换下一条；只有一条时不换。
    const count = order ? order.length : 0;
    React.useEffect(() => {
      if (count < 2 || !current) return undefined;
      const stopVisible = watchVisible(slot.current, (value) => { visible.current = value; });
      let seconds = 0;
      const timer = setInterval(() => {
        if (!visible.current) return;
        seconds += 1;
        if (seconds >= ROTATE_SECONDS) { seconds = 0; setIndex(i => i + 1); }
      }, tickMs);
      return () => { clearInterval(timer); stopVisible(); };
    }, [count, current && current.kind === 'carbon' ? current.ad.token : current && current.promo.id]);

    // Carbon 的可见度统计：每条 Carbon 广告在视野内满一秒后一次。
    const token = current && current.kind === 'carbon' ? current.ad.token : '';
    React.useEffect(() => {
      if (!token) return undefined;
      return watchView(slot.current, () => { request({ op: 'viewed', token }).catch(() => {}); });
    }, [token]);

    if (!valid || !current) return null;
    const linkProps = (href) => ({ href, target: '_blank', rel: 'sponsored noopener' });
    const key = current.kind === 'carbon' ? current.ad.token : current.promo.id + ':' + index;
    let card;
    if (current.kind === 'promo') {
      const p = current.promo;
      const en = english() && p.titleEn && p.textEn;
      card = {
        kind: 'promo', href: p.url, promo: p.id,
        logo: current.icon ? h('img', { src: current.icon, alt: '' }) : CloudIcon(h),
        title: en ? p.titleEn : p.title, desc: en ? p.textEn : p.text,
        offer: en ? (p.offerEn || '') : (p.offer || ''),
      };
    } else {
      const { ad, image, logo } = current;
      const onImageLoad = () => {
        if (renderedSent.current === ad.token) return;
        renderedSent.current = ad.token;
        request({ op: 'rendered', token: ad.token }).catch(() => {});
      };
      const cover = ad.format === 'cover';
      card = {
        kind: 'carbon', href: ad.link,
        logo: h('img', { src: cover ? logo : image, alt: ad.company || '', onLoad: onImageLoad }),
        title: ad.company || (cover ? ad.tagline : '') || '', desc: ad.description || '',
        offer: cover ? (ad.callToAction || '') : '',
        via: ad.viaLink ? h('a', { href: ad.viaLink, target: '_blank', rel: 'noopener' }, 'ads via Carbon') : h('span', null, 'ads via Carbon'),
      };
    }
    return h('aside', { ref: slot, className: 'wb-ad-slot', 'aria-label': label(), 'data-placement': placement },
      h('style', null, AD_SLOT_CSS),
      h('div', { key, className: 'wb-ad-item' },
        h('div', { className: 'wb-ad-card', 'data-kind': card.kind },
          h('div', { className: 'wb-ad-head' },
            h('span', { className: 'wb-ad-logo', 'data-kind': card.kind }, card.logo),
            h('span', { className: 'wb-ad-body' },
              card.title ? h('span', { className: 'wb-ad-title' }, card.title) : null,
              card.desc ? h('span', { className: 'wb-ad-desc' }, card.desc) : null),
            h('span', { className: 'wb-ad-side' },
              h('span', { className: 'wb-ad-tag' }, h('span', null, label()), card.via ? h(React.Fragment, null, h('span', { 'aria-hidden': true }, '·'), card.via) : null),
              h('span', { className: 'wb-ad-go' }, GoIcon(h)))),
          card.offer ? h('span', { className: 'wb-ad-offer' }, h('span', { 'aria-hidden': true }, '✦'), h('span', null, card.offer)) : null,
          h('a', { ...linkProps(card.href), className: 'wb-ad-link', 'data-promo': card.promo, 'aria-label': [card.title, card.desc, card.offer].filter(Boolean).join(' · ') }))));
  }
  return AdSlot;
}
