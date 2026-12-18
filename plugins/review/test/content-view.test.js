// 审核内容的结构化展示：Markdown 渲染器（md.js）与内容解析（content-view.js）。纯函数 + 服务端渲染，不需要 jsdom；折叠交互见 panel.test.js。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
let React, renderToStaticMarkup
try {
  React = require('react')
  ;({ renderToStaticMarkup } = require('react-dom/server'))
} catch {
  renderToStaticMarkup = null
}
const options = { skip: !renderToStaticMarkup && 'development React not installed' }
const BT = '`'

const md = options.skip ? null : require('../client/src/md.js')
const cv = options.skip ? null : require('../client/src/content-view.js')
const { zh } = options.skip ? { zh: {} } : require('../client/src/i18n.js')
const fill = (text, params) => String(text).replace(/\{(\w+)\}/g, (_m, key) => (params && key in params ? params[key] : '{' + key + '}'))
const t = (key, params) => fill(zh[key] ?? key, params)
const html = (text) => renderToStaticMarkup(React.createElement(React.Fragment, null, md.renderMarkdown(text)))
const view = (text) => renderToStaticMarkup(React.createElement(cv.ContentView, { t, text }))

test('md：标题、段落、有序/无序列表（两级）、粗体、斜体、行内代码、围栏代码块、水平线', options, () => {
  const out = html(['## 小标题', '一段 **粗体** 和 *斜体* 以及 ' + BT + 'code<b>' + BT + '。', '', '- 一', '  - 一.一', '  - 一.二', '- 二', '', '1. 甲', '2) 乙', '', '---', '', BT.repeat(3) + 'js', 'const a = "<i>"; **不解析**', BT.repeat(3)].join('\n'))
  assert.match(out, /<h4 class="rvw-md-h">小标题<\/h4>/)
  assert.match(out, /<strong>粗体<\/strong>/)
  assert.match(out, /<em>斜体<\/em>/)
  assert.match(out, /<code class="rvw-md-code">code&lt;b&gt;<\/code>/)
  assert.match(out, /<ul class="rvw-md-list"><li>一<ul class="rvw-md-list rvw-md-sub"><li>一\.一<\/li><li>一\.二<\/li><\/ul><\/li><li>二<\/li><\/ul>/)
  assert.match(out, /<ol class="rvw-md-list"><li>甲<\/li><li>乙<\/li><\/ol>/)
  assert.match(out, /<hr class="rvw-md-rule"\/>/)
  assert.match(out, /<pre class="rvw-md-pre"><code>const a = &quot;&lt;i&gt;&quot;; \*\*不解析\*\*<\/code><\/pre>/, '围栏内不解析，且转义')
})

test('md：三级缩进并入第二级；未闭合的围栏到结尾；转义字符', options, () => {
  const blocks = md.parseMarkdown('- a\n  - b\n    - c\n      - d\n- e')
  assert.equal(blocks.length, 1)
  assert.deepEqual(blocks[0].items.map((i) => i.text), ['a', 'e'])
  assert.deepEqual(blocks[0].items[0].children.items.map((i) => i.text), ['b', 'c', 'd'], '最多两级')
  assert.deepEqual(md.parseMarkdown(BT.repeat(3) + '\nx\ny').map((b) => [b.type, b.text]), [['code', 'x\ny']])
  assert.equal(md.plainText('**粗** 和 ' + BT + 'code' + BT + ' \\*字面\\*'), '粗 和 code *字面*')
})

test('md：链接只渲染 http(s)，带 rel=noopener noreferrer；其余形式按原文显示', options, () => {
  const ok = html('[文档](https://example.invalid/a?b=1) 与 [本地](http://localhost:3000/x)')
  assert.match(ok, /<a href="https:\/\/example\.invalid\/a\?b=1" target="_blank" rel="noopener noreferrer" class="rvw-md-link">文档<\/a>/)
  assert.match(ok, /<a href="http:\/\/localhost:3000\/x"[^>]*rel="noopener noreferrer"/)
  for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html;base64,AAAA', 'vbscript:x', 'ftp://example.invalid/f', '//evil.invalid/x', '/relative/path', 'file:///etc/passwd', ' javascript:alert(1)']) {
    const out = html('[点我](' + bad + ')')
    assert.equal(out.includes('<a '), false, bad)
    assert.ok(out.includes('点我'), '文字仍显示：' + bad)
  }
  assert.equal(html('[点我](https://example.invalid/x" onclick="alert(1))').includes('<a '), false, '带引号的地址不当链接')
})

test('md：恶意输入只会变成文本——脚本、事件属性、图片、HTML 都被转义；表格按文本显示', options, () => {
  const out = html('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n![img](https://example.invalid/a.png)\n\n**<b>x</b>**\n\n| a | b |\n|---|---|\n| 1 | 2 |')
  assert.equal(/<script|<img|<b>|onerror=alert\(1\)>|<table/.test(out), false, out)
  assert.ok(out.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(out.includes('![img](https://example.invalid/a.png)'), '图片不支持，原文显示')
  assert.ok(out.includes('| a | b |'), '表格按文本显示')
  assert.equal(/dangerouslySetInnerHTML/.test(require('node:fs').readFileSync(new URL('../client/src/md.js', import.meta.url), 'utf8').replace(/\/\/[^\n]*/g, '')), false)
})

test('md：超长行、深嵌套、海量行都有界；空内容与非字符串渲染为空', options, () => {
  const started = Date.now()
  const long = html('x'.repeat(200000))
  assert.ok(long.length < 25000, '输入总长有上限：' + long.length)
  const nested = html('*'.repeat(5000) + 'a' + '*'.repeat(5000))
  const stars = html('**a *b **c *d **e *f **g*** end**'.repeat(200))
  const lines = html(Array.from({ length: 5000 }, (_v, i) => '- 行 ' + i).join('\n'))
  assert.ok(nested.length > 0 && stars.length > 0 && lines.length > 0)
  assert.ok(Date.now() - started < 3000, '恶意输入不会拖垮渲染：' + (Date.now() - started) + 'ms')
  assert.equal((lines.match(/<li>/g) || []).length <= 600, true, '行数有上限')
  const clipped = md.parseMarkdown('y'.repeat(5000))
  assert.ok(clipped[0].text.length <= md.MAX_LINE_CHARS + 1, '单行有上限')
  for (const empty of ['', '   \n\n ', null, undefined, 42, {}]) assert.deepEqual(md.renderMarkdown(empty), [], String(empty))
  assert.equal(renderToStaticMarkup(React.createElement(md.Markdown, { text: '' })), '')
})

const STRUCTURED = ['## 总结', '登录跳转改为先校验会话。', '- 新增 **会话校验** 函数', '- 旧路径保留', '', '## 详细', '- ' + BT + 'src/auth/session.js' + BT + '（+40/-3）：新增校验函数', '- ' + BT + 'src/auth/login.js' + BT + '（+5/-9）：登录前先校验', '- ' + BT + 'test/auth.test.js' + BT + '（+20/-0）：补充用例', '- 另有 2 个改动未逐项描述：docs/a.md、docs/b.md', '', '## 风险', '- 没有覆盖过期会话'].join('\n')

test('parseContent：总结 / 详细 / 风险分段；文件行带增删与说明；「另有 N 个」计入详细项数', options, () => {
  const parsed = cv.parseContent(STRUCTURED)
  assert.equal(parsed.structured, true)
  assert.equal(parsed.summary, '登录跳转改为先校验会话。\n- 新增 **会话校验** 函数\n- 旧路径保留')
  assert.deepEqual(parsed.files.map((f) => [f.path, f.dir, f.name, f.added, f.deleted, f.note]), [
    ['src/auth/session.js', 'src/auth', 'session.js', 40, 3, '新增校验函数'],
    ['src/auth/login.js', 'src/auth', 'login.js', 5, 9, '登录前先校验'],
    ['test/auth.test.js', 'test', 'auth.test.js', 20, 0, '补充用例'],
  ])
  assert.deepEqual(parsed.more, { count: 2, paths: ['docs/a.md', 'docs/b.md'] })
  assert.deepEqual(parsed.risks, ['没有覆盖过期会话'])
  assert.equal(cv.detailCount(parsed), 5)
  assert.equal(cv.summaryLead(STRUCTURED), '登录跳转改为先校验会话。')
  assert.equal(cv.summaryLead('## 总结\n- 只有要点一。其余\n'), '只有要点一。', '没有总述时取第一条')
})

test('parseContent：旧单（纯文本，每行「路径：说明」）整段当总结，路径行进详细，风险与未展示改动识别出来；没有结构的文字原样当总结', options, () => {
  const legacy = ['改了登录流程。', 'src/a.js：新增校验', '- ' + BT + 'src/b.js' + BT + '：删掉旧分支', '风险：没有测试', '含疑似密钥文件：.env（内容未传给模型）', '未展示内容的改动：x/y.png、x/z.bin'].join('\n')
  const parsed = cv.parseContent(legacy)
  assert.equal(parsed.structured, false)
  assert.equal(parsed.summary, '改了登录流程。')
  assert.deepEqual(parsed.files.map((f) => f.path), ['src/a.js', 'src/b.js'])
  assert.deepEqual(parsed.risks, ['没有测试', '含疑似密钥文件：.env（内容未传给模型）'])
  assert.deepEqual(parsed.more, { count: 2, paths: ['x/y.png', 'x/z.bin'] })
  const plain = cv.parseContent('工作区「alpha」共 3 项未提交改动（修改 2、新增 1），例如：a.js、b.js 等')
  assert.equal(plain.summary, '工作区「alpha」共 3 项未提交改动（修改 2、新增 1），例如：a.js、b.js 等', '模板文字不会被误当文件行')
  assert.equal(plain.files.length, 0)
  assert.equal(cv.summaryLead('定时扫描发现 3 项改动。其余说明'), '定时扫描发现 3 项改动。')
  const accept = cv.parseContent('Linear issue A4A-1「标题」处于 Human Review。验收项共 5 项：已勾选 2，未勾选 3。待核对：1) 甲；2) 乙；另有 1 项未列出。')
  assert.equal(accept.summary, 'Linear issue A4A-1「标题」处于 Human Review。')
  assert.deepEqual(accept.acceptance, { items: ['甲', '乙'], done: 2, open: 3, total: 5, unlisted: 1 })
  for (const empty of ['', null, undefined, 7]) assert.deepEqual([cv.parseContent(empty).summary, cv.parseContent(empty).files.length, cv.parseContent(empty).risks.length], ['', 0, 0])
  assert.equal(view(''), '')
})

test('折叠阈值：文件超过 8 个折叠其余；按目录分组保持首次出现顺序；风险超过 3 条折叠；详细默认折叠成一条', options, () => {
  const files = Array.from({ length: 11 }, (_v, i) => ({ path: (i % 3 === 0 ? 'a' : 'b') + '/f' + i + '.js', dir: i % 3 === 0 ? 'a' : 'b', name: 'f' + i + '.js', note: 'n' }))
  assert.deepEqual(cv.groupFiles(files).map((g) => [g.dir, g.files.length]), [['a', 4], ['b', 7]])
  const folded = cv.foldFiles(files, cv.FOLD_FILES)
  assert.equal(folded.hidden, 3)
  assert.equal(folded.groups.flatMap((g) => g.files).length, 8)
  assert.deepEqual(cv.foldFiles(files.slice(0, 8), cv.FOLD_FILES), { groups: cv.groupFiles(files.slice(0, 8)), hidden: 0 })
  assert.equal([cv.FOLD_FILES, cv.FOLD_RISKS].join(), '8,3')
  const out = view(STRUCTURED)
  assert.ok(out.includes('<strong>会话校验</strong>'), '总结用 Markdown 渲染，要点是列表')
  assert.match(out, /<button type="button" class="rvw-cv-bar" aria-expanded="false">[^]*详细（5 项）/)
  assert.equal(out.includes('rvw-frow'), false, '详细默认折叠，文件行不渲染')
  assert.match(out, /class="wb-notice rvw-cv-risks" data-tone="warn"[^]*没有覆盖过期会话/)
  const risky = view('## 总结\n一句。\n## 风险\n' + ['甲', '乙', '丙', '丁', '戊'].map((x) => '- ' + x).join('\n'))
  assert.equal((risky.match(/<li>/g) || []).length, 3, '风险最多展开 3 条')
  assert.ok(risky.includes('展开其余 2 项'))
})

test('validation and pending headings remain authored evidence, long manual text is folded without deleting the original model', options, () => {
  const parsed = cv.parseContent('## 总结\n改进审核。\n## 验证\n- npm test 未运行\n## 待验\n- 用户重启后检查\n## 风险\n- 兼容旧单')
  assert.equal(parsed.validation, '- npm test 未运行')
  assert.equal(parsed.pending, '- 用户重启后检查')
  const output = view('这是手动提交的说明。' + '还有需要核对的细节。'.repeat(70))
  assert.match(output, /rvw-cv-full-summary/)
  assert.match(output, /展开完整说明/)
  assert.equal(cv.isDuplicateSummary('相同的长说明'.repeat(30) + '未验证', '相同的长说明'.repeat(30) + '已验证'), false)
})

test('isDuplicateSummary：完整相同才去重，前缀相同不隐藏附加风险', options, () => {
  assert.equal(cv.isDuplicateSummary('定时扫描：工作区「alpha」有 3 项未提交改动。', '定时扫描：工作区「alpha」有 3 项未提交改动'), true)
  assert.equal(cv.isDuplicateSummary('修复登录跳转，并补测试', '修复登录跳转 并补测试。另有说明'), false)
  assert.equal(cv.isDuplicateSummary('修复登录跳转', '重构支付模块'), false)
  assert.equal(cv.isDuplicateSummary('短', '短'), false)
  assert.equal(cv.isDuplicateSummary('', '内容'), false)
})
