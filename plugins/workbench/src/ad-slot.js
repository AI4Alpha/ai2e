// 广告位（FDE-8）。由 Workbench client 内联，经 ctx.reflect.provide('workbenchAds') 提供给自研插件：
//   const Ad = ctx.get('workbenchAds')?.AdSlot; Ad ? h(Ad, { placement: 'review-list' }) : null
// 同一个框里轮流显示 Carbon 广告和 ads.json 里的返佣推广（云服务器等），框在视野内且页面在前台时每 30 秒换一条。
// Carbon 部分按其 API integration 文档：每次显示一条 Carbon 广告就请求一次（不复用旧响应）；没有投放时显示自己的推广；
// 整条广告一个链接（新标签、rel="sponsored noopener"），链接外显示「ads via Carbon」；图片不裁剪；
// 图片显示后触发 pixel；在视野内满一秒才记 statview。
// 都没有内容时不渲染任何东西，所以广告位只放在内容末尾，出现时不推动上方内容。
export const AD_SLOT_CSS = `
.wb-ad-slot{display:flex;flex-direction:column;gap:4px;width:100%;max-width:420px;min-width:0;container-type:inline-size;font-family:inherit}
.wb-ad-box{position:relative;min-height:116px;display:flex}
.wb-ad-box[data-format=cover]{min-height:204px}
.wb-ad-item{display:flex;flex:1;min-width:0;animation:wb-ad-in .2s ease-out}
@keyframes wb-ad-in{from{opacity:0}to{opacity:1}}
@media (prefers-reduced-motion:reduce){.wb-ad-item{animation:none}}
.wb-ad{display:flex;gap:12px;align-items:flex-start;box-sizing:border-box;width:100%;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary);text-decoration:none;transition:border-color .12s}
.wb-ad:hover,.wb-ad:focus-visible{border-color:var(--dsw-alias-border-l3)}
.wb-ad-img{flex:none;display:flex;align-items:center;justify-content:center;border-radius:4px;overflow:hidden}
.wb-ad-img img{display:block;max-width:100%;height:auto}
.wb-ad-text{flex:1;min-width:0;margin:0;font-size:12px;line-height:18px;overflow-wrap:anywhere}
.wb-ad-promo-icon{width:130px;height:100px;background:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));color:var(--dsw-alias-label-secondary)}
.wb-ad-promo-icon img{width:40px;height:40px;object-fit:contain}
.wb-ad-promo-body{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.wb-ad-promo-title{font-size:13px;line-height:20px;font-weight:600}
.wb-ad-meta{display:flex;align-items:center;justify-content:flex-end;gap:4px;min-height:16px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.wb-ad-meta a{color:inherit;text-decoration:none}
.wb-ad-meta a:hover{text-decoration:underline}
.wb-ad-cover{position:relative;isolation:isolate;display:grid;grid-template-columns:180px minmax(0,1fr);gap:12px;box-sizing:border-box;width:100%;padding:12px;border-radius:8px;overflow:hidden;color:#fff;text-decoration:none;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--art) center/cover}
.wb-ad-cover::before{content:"";position:absolute;inset:0;z-index:-1;background:color-mix(in srgb,var(--bg) 80%,transparent);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.wb-ad-cover-image{display:block;width:180px;height:180px;border-radius:4px}
.wb-ad-cover-text{display:flex;flex-direction:column;gap:8px;min-width:0}
.wb-ad-cover-logo{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-width:0}
.wb-ad-cover-logo p{flex:1 1 120px}
.wb-ad-cover-logo img{flex:none;width:125px;height:50px}
.wb-ad-cover-logo p,.wb-ad-cover-desc{margin:0;font-size:12px;line-height:18px;overflow-wrap:anywhere}
.wb-ad-cover-desc{flex:1}
.wb-ad-cta{align-self:flex-start;padding:4px 12px;border-radius:6px;background:#fff;color:#111;font-size:12px;line-height:20px;font-weight:600;white-space:nowrap}
@container (width < 360px){.wb-ad-cover{grid-template-columns:1fr;justify-items:center}.wb-ad-cover-text{width:100%}}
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
  return h('svg', { width: 40, height: 40, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
    h('path', { d: 'M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 8.97V18H7Z' }),
    h('path', { d: 'M9 14.5h6M12 11.5v6' }));
}

/**
 * request(body) => Promise<json>：POST /api/workbench/ads。label() 返回本地化的「广告」，english() 为 true 时优先用英文推广文案。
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
    let unit, format = 'classic', via = null;
    if (current.kind === 'promo') {
      const p = current.promo;
      const en = english() && p.titleEn && p.textEn;
      unit = h('a', { ...linkProps(p.url), className: 'wb-ad wb-ad-promo', 'data-promo': p.id },
        h('span', { className: 'wb-ad-img wb-ad-promo-icon' }, current.icon ? h('img', { src: current.icon, alt: '' }) : CloudIcon(h)),
        h('span', { className: 'wb-ad-promo-body' },
          h('span', { className: 'wb-ad-promo-title' }, en ? p.titleEn : p.title),
          h('span', { className: 'wb-ad-text' }, en ? p.textEn : p.text)));
    } else {
      const { ad, image, logo } = current;
      const onImageLoad = () => {
        if (renderedSent.current === ad.token) return;
        renderedSent.current = ad.token;
        request({ op: 'rendered', token: ad.token }).catch(() => {});
      };
      via = ad.viaLink ? h('a', { href: ad.viaLink, target: '_blank', rel: 'noopener' }, 'ads via Carbon') : h('span', null, 'ads via Carbon');
      if (ad.format === 'cover') {
        format = 'cover';
        unit = h('a', { ...linkProps(ad.link), className: 'wb-ad-cover', style: { '--bg': ad.backgroundColor, '--art': 'url("' + image + '")' } },
          h('img', { className: 'wb-ad-cover-image', src: image, alt: ad.company || '', width: 180, height: 180, onLoad: onImageLoad }),
          h('div', { className: 'wb-ad-cover-text' },
            h('div', { className: 'wb-ad-cover-logo' }, h('img', { src: logo, alt: '', width: 125, height: 50 }), h('p', null, ad.tagline)),
            h('p', { className: 'wb-ad-cover-desc' }, ad.description),
            h('span', { className: 'wb-ad-cta' }, ad.callToAction)));
      } else {
        unit = h('a', { ...linkProps(ad.link), className: 'wb-ad' },
          h('span', { className: 'wb-ad-img', style: ad.image.ground && HEX.test(ad.image.ground) ? { background: ad.image.ground, padding: 4 } : undefined },
            h('img', { src: image, alt: ad.company || '', width: ad.image.width, height: ad.image.ground ? undefined : ad.image.height, onLoad: onImageLoad })),
          h('p', { className: 'wb-ad-text' }, ad.description));
      }
    }
    return h('aside', { ref: slot, className: 'wb-ad-slot', 'aria-label': label(), 'data-placement': placement },
      h('style', null, AD_SLOT_CSS),
      h('div', { className: 'wb-ad-box', 'data-format': format }, h('div', { key, className: 'wb-ad-item' }, unit)),
      h('div', { className: 'wb-ad-meta' }, h('span', null, label()), via ? h(React.Fragment, null, h('span', { 'aria-hidden': true }, '·'), via) : null));
  }
  return AdSlot;
}
