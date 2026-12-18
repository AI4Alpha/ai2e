// 页面框架几何（Linear A4A-2175）：内容左缘 24（窄屏 ≤640 为 16）、不居中限宽、头部 40 高、标题 28 高、控件统一 28（沿用 wb- 默认高度）、间距 8。
// 用 CSS 字符串断言固定数值；真实位置由宿主里的 getBoundingClientRect 验收。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const css = require('../client/src/styles.js')
const { WB_CSS, WB_SETTINGS_CSS } = require('../client/src/wb.js')
// ui-kit 的 wb- 共用样式（模型选择的窄屏单列）自带一条不具名的 @container，不归本插件管；本插件自己的规则都要具名
const ownCss = css.split(WB_CSS).join('').split(WB_SETTINGS_CSS).join('')
const rule = (selector) => {
  const found = css.split('\n').filter((line) => line.startsWith(selector + '{')).map((line) => line.slice(selector.length + 1, line.lastIndexOf('}')))
  assert.ok(found.length > 0, 'missing rule ' + selector)
  return found.join(';')
}

test('missing model notice wraps in normal content without a centered setup preface or clipping', () => {
  const notice = rule('.rvw-setup')
  assert.match(notice, /flex-wrap:wrap/)
  assert.match(notice, /min-width:0/)
  assert.doesNotMatch(notice, /max-width|height:|margin:[^;]*auto/)
  assert.match(rule('.rvw-setup>p'), /overflow-wrap:anywhere/)
  assert.doesNotMatch(rule('.rvw-setup>p'), /overflow:hidden|white-space:nowrap|text-overflow/)
})

test('审核：内容左缘 24，不再居中限宽，窄屏 16', () => {
  const content = rule('.rvw-content')
  assert.match(content, /padding:24px 24px \d+px/)
  assert.doesNotMatch(content, /max-width|margin:0 auto|clamp\(/)
  assert.match(css, /@container rvwpage \(max-width:640px\)\{\.rvw-content\{padding-left:16px;padding-right:16px\}\}/)
  assert.match(rule('.rvw-page'), /container-name:rvwpage/)
  assert.match(rule('.rvw-scroll'), /scrollbar-gutter:stable/)
  assert.match(rule('[data-platform=darwin] .rvw-content'), /padding-top:calc\(24px \+ var\(--dsh-frame-top-clearance,0px\)\)/)
})

test('审核：头部 40 单行居中且固定在顶部（滚动时不移动，底色盖住下面的内容），标题 28 高，页头用 ui-kit 共用样式（右侧控件间距 8、图标按钮 32）', () => {
  const heading = rule('.rvw-head')
  assert.match(heading, /(^|;)height:40px/)
  assert.match(rule('.wb-page-head'), /align-items:center/)
  assert.match(heading, /position:sticky;top:0/)
  assert.match(heading, /background:var\(--dsw-alias-bg-base\)/)
  assert.match(heading, /margin:-24px 0 0;padding:24px 0 12px/, '把内容区顶部的 24px 内边距并进头部，固定时贴着顶')
  assert.match(rule('[data-platform=darwin] .rvw-head'), /padding-top:calc\(24px \+ var\(--dsh-frame-top-clearance,0px\)\)/)
  assert.match(rule('.rvw-decide') + css, /top:calc\(var\(--rvw-head-h\) \+ 16px\)/, '宽屏侧栏决定区固定在头部下方')
  assert.match(heading, /min-height:0/, '覆盖共用页头的最小高度')
  assert.match(rule('.wb-page-head h1'), /line-height:28px/)
  const actions = rule('.wb-page-actions')
  assert.match(actions, /gap:8px/)
  assert.doesNotMatch(actions, /flex-wrap:wrap/)
  assert.match(css, /\.wb-page-actions \.wb-icon-btn\{[^}]*width:32px;height:32px/)
  assert.match(css, /\.wb-icon-btn\{width:28px;padding:0\}/)
  assert.match(css, /\.wb-btn,\.wb-icon-btn\{[^}]*height:28px/)
})

test('审核：窄屏（<640）隐藏扫描时间；工具栏页签在左、筛选在右，容器宽 <720 换行；每个 @container 都有名字', () => {
  assert.match(css, /@container rvwpage \(max-width:640px\)\{\.rvw-scan-time\{display:none\}\}/)
  const toolbar = rule('.rvw-toolbar')
  assert.match(toolbar, /display:flex/)
  assert.match(toolbar, /justify-content:space-between/)
  assert.match(css, /@container rvwcontent \(max-width:720px\)\{\.rvw-toolbar\{flex-wrap:wrap\}\}/)
  assert.match(rule('.rvw-content'), /container-name:rvwcontent/)
  assert.equal(/@container\s*\(/.test(ownCss), false)
})

test('审核：页签药丸式 28、选中不改字重；列表行 padding 10px 12px、最小高 60，有 hover / active / focus-visible；空状态 200 高；骨架无动画', () => {
  assert.match(rule('.rvw-pill'), /height:28px/)
  assert.match(rule('.rvw-pill'), /border-radius:6px/)
  assert.doesNotMatch(rule('.rvw-pill[aria-selected=true]'), /font-weight/)
  assert.match(rule('.rvw-tab-count'), /min-width:2ch/)
  const item = rule('.rvw-item')
  assert.match(item, /grid-template-areas:"head status" "desc meta"/)
  assert.match(item, /padding:10px 12px/)
  assert.match(item, /min-height:60px/)
  for (const state of ['.rvw-item:hover', '.rvw-item:active', '.rvw-item:focus-visible']) assert.ok(rule(state))
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{[^}]*\.rvw-item[^}]*transition:none/)
  assert.match(rule('.rvw-item-status .rvw-badge'), /min-width:64px/)
  assert.match(rule('.rvw-empty'), /height:200px/)
  assert.match(rule('.rvw-skel-row'), /height:60px/)
  assert.equal(/animation|@keyframes/.test(css), false, '骨架与页面没有动画')
})

test('审核：只用 --dsw-alias-* 令牌，没有写死的颜色；小节标题 13/20/600 secondary；来源 kv 的 dt 64', () => {
  const stripped = css.split('\n').filter((line) => !line.startsWith('.wb-')).join('\n')
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(stripped.replace(/box-shadow:0 0 0 3px/g, '')), false)
  assert.match(rule('.rvw-section>h2'), /font-size:13px;line-height:20px;font-weight:600;color:var\(--dsw-alias-label-secondary\)/)
  assert.match(rule('.rvw-origin .rvw-kv'), /grid-template-columns:64px/)
  assert.match(css, /\.wb-notice\[data-tone=warn\]/)
})
