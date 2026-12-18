// 预览页内容：每个组件一节，数据全是模拟的。新增组件时在这里加一节。
export function mount({ React, createRoot, Dialog, Popover, kit, css }) {
  const h = React.createElement;
  const { useState } = React;
  const Tabs = kit.createWbTabs(React);
  const Drawer = kit.createWbDrawer(React, Dialog);
  const Pop = kit.createWbPopover(React, Popover);
  const Select = kit.createWbSelect ? kit.createWbSelect(React) : null;
  const pageCss = 'body{margin:0;overflow:hidden;font:14px/22px -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary)}'
    + '.pv-bar{position:sticky;top:0;z-index:50;display:flex;gap:8px;align-items:center;padding:8px 16px;border-bottom:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base)}'
    + '.pv-frame{position:relative;margin:0 auto;box-sizing:border-box;height:calc(100vh - 45px);container-type:inline-size}.pv-scroll{height:100%;overflow:auto;padding:24px;box-sizing:border-box}'
    + '.pv-sec{margin:0 0 40px}.pv-sec>h2{margin:0 0 12px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-tertiary,var(--dsw-alias-label-secondary))}'
    + '.pv-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pv-stack{display:flex;flex-direction:column;gap:16px}';
  const Sec = ({ title, children }) => h('section', { className: 'pv-sec', 'data-sec': title }, h('h2', null, title), children);
  const rows = [['poly-bot-rust', 'ok', '已发布', '71462904', '8 天前'], ['risk-limits', 'warn', '有草稿', 'a3f09c21', '2 小时前'], ['router-eu', 'error', '部署失败', '0be77d15', '刚刚']];

  function App() {
    const [dark, setDark] = useState(false);
    const [width, setWidth] = useState('100%');
    const [tab, setTab] = useState('config');
    const [drawer, setDrawer] = useState(null);
    const [picked, setPicked] = useState('risk-limits');
    const [method, setMethod] = useState('http');
    React.useEffect(() => { if (dark) document.body.setAttribute('data-ds-dark-theme', ''); else document.body.removeAttribute('data-ds-dark-theme'); }, [dark]);
    return h(React.Fragment, null,
      h('style', null, css + pageCss),
      h('div', { className: 'pv-bar' },
        h('button', { type: 'button', className: 'wb-btn', id: 'pv-theme', onClick: () => setDark(!dark) }, dark ? '浅色' : '深色'),
        ['100%', '860px', '660px', '420px'].map((w) => h('button', { key: w, type: 'button', className: 'wb-btn' + (width === w ? ' wb-btn-primary' : ''), 'data-width': w, onClick: () => setWidth(w) }, w))),
      h('div', { className: 'pv-frame', style: { width } }, h('div', { className: 'pv-scroll' },
        h(Sec, { title: '页头 wb-page-head' },
          h('div', { className: 'wb-page-head' },
            h('h1', null, h('button', { type: 'button', className: 'wb-icon-btn', 'aria-label': '返回' }, '←'), h('span', { className: 'wb-page-sep' }), h('span', { className: 'wb-page-title' }, 'poly-bot-rust-with-a-very-long-configuration-name'), h('span', { className: 'wb-tag wb-tag-warn' }, '审批中')),
            h('div', { className: 'wb-page-actions' }, h('button', { type: 'button', className: 'wb-btn' }, '同步'), h('button', { type: 'button', className: 'wb-btn' }, '发布'), h('button', { type: 'button', className: 'wb-btn wb-btn-primary', disabled: true }, '部署')))),
        h(Sec, { title: '按钮 / 标签 / 状态点' },
          h('div', { className: 'pv-stack' },
            h('div', { className: 'pv-row' }, ['wb-btn', 'wb-btn wb-btn-primary', 'wb-btn wb-btn-ghost', 'wb-btn wb-btn-danger', 'wb-btn wb-btn-lg', 'wb-btn wb-btn-sm'].map((c) => h('button', { key: c, type: 'button', className: c }, c.split(' ').pop().replace('wb-', ''))), h('button', { type: 'button', className: 'wb-btn', disabled: true }, 'disabled')),
            h('div', { className: 'pv-row' }, ['', 'business', 'done', 'success', 'warn', 'error'].map((k) => h('span', { key: k, className: 'wb-tag' + (k ? ' wb-tag-' + k : '') }, k || 'tag'))),
            h('div', { className: 'pv-row' }, [['', '未读取'], ['ok', '一致'], ['warn', '有差异'], ['error', '读取失败']].map(([tone, text]) => h('span', { key: text, className: 'wb-state', 'data-tone': tone || undefined }, text))))),
        h(Sec, { title: '提示条 wb-notice' },
          h('div', { className: 'wb-notice', role: 'note' }, h('div', { className: 'wb-notice-body' }, '还没有配置读取生产的方式。'), h('div', { className: 'wb-notice-actions' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm' }, '添加'))),
          h('div', { className: 'wb-notice', 'data-tone': 'warn', role: 'alert' }, h('div', { className: 'wb-notice-body' }, h('strong', null, '上次部署后生产与发布内容不一致'), h('span', null, '2026-11-24 15:36 核对时发现 3 处差异。'))),
          h('div', { className: 'wb-notice', 'data-tone': 'error', role: 'alert' }, h('div', { className: 'wb-notice-body' }, '读取失败：请先在侧栏账号菜单登录'), h('div', { className: 'wb-notice-actions' }, h('button', { type: 'button', className: 'wb-btn wb-btn-sm' }, '重试')))),
        h(Sec, { title: '页签 WbTabs' },
          h(Tabs, { label: '预览', idPrefix: 'pv', value: tab, onChange: setTab, items: [{ id: 'config', label: '配置' }, { id: 'files', label: '文件', badge: 3 }, { id: 'diff', label: '比对' }, { id: 'conn', label: '连接' }] }),
          h('div', { id: 'pv-panel', role: 'tabpanel' }, '当前页签：' + tab)),
        h(Sec, { title: '表格 wb-table' },
          h('div', { className: 'wb-table-wrap' }, h('table', { className: 'wb-table' },
            h('thead', null, h('tr', null, ['名称', '状态', 'main（短 SHA）', '最后活动'].map((x) => h('th', { key: x }, x)))),
            h('tbody', null, rows.map((r) => h('tr', { key: r[0], 'data-clickable': true, 'aria-selected': picked === r[0], onClick: () => setPicked(r[0]) },
              h('td', null, r[0]), h('td', null, h('span', { className: 'wb-state', 'data-tone': r[1] }, r[2])), h('td', null, r[3]), h('td', null, r[4]))))))),
        h(Sec, { title: '表单字段 wb-field 与卡片 wb-card' },
          h('section', { className: 'wb-card' },
            h('div', { className: 'wb-card-head' }, h('h2', { className: 'wb-card-title' }, '连接设置'), h('button', { type: 'button', className: 'wb-btn wb-btn-sm' }, '重新读取')),
            h('div', { className: 'pv-stack' },
              h('label', { className: 'wb-field' }, h('span', { className: 'wb-field-label' }, '名称', h('span', { className: 'wb-field-req' }, '*')), h('input', { className: 'wb-input', defaultValue: 'poly-bot-rust', style: { width: 'min(360px,100%)' } })),
              h('label', { className: 'wb-field' }, h('span', { className: 'wb-field-label' }, '接口地址'), h('input', { className: 'wb-input', placeholder: 'https://example.invalid' }), h('span', { className: 'wb-field-help' }, '只填到域名，路径在下方各请求里填')),
              Select ? h('div', { className: 'wb-field' }, h('span', { className: 'wb-field-label' }, '部署方式'), h('div', null, h(Select, { value: method, onChange: setMethod, 'aria-label': '部署方式', options: [{ value: 'http', label: 'HTTP 接口' }, { value: 'commands', label: '命令行' }] }))) : null,
              h('label', { className: 'wb-field' }, h('span', { className: 'wb-field-label' }, '说明'), h('textarea', { className: 'wb-input', placeholder: '可选' })),
              h('label', { className: 'wb-switch-row' }, h('span', null, '发布前先演练'), h('input', { type: 'checkbox', className: 'wb-switch', defaultChecked: true }))))),
        h(Sec, { title: '弹出面板 WbPopover' },
          h(Pop, { label: h('span', { className: 'wb-state', 'data-tone': 'warn' }, '仓库设置提示（2）'), title: 'acme/configs' },
            h('p', { style: { margin: '0 0 8px' } }, 'PR 合并后自动删除分支未启用，需要管理员配置。'), h('p', { style: { margin: 0 } }, '尚不能确认机器人可否绕过分支保护。'))),
        h(Sec, { title: '抽屉 WbDrawer' },
          h('div', { className: 'pv-row' },
            h('button', { type: 'button', className: 'wb-btn', id: 'pv-drawer-md', onClick: () => setDrawer('md') }, '发布（560）'),
            h('button', { type: 'button', className: 'wb-btn', id: 'pv-drawer-lg', onClick: () => setDrawer('lg') }, '部署确认（880）'),
            h('button', { type: 'button', className: 'wb-btn', id: 'pv-drawer-err', onClick: () => setDrawer('err') }, '带底部提示')))),
        drawer ? h(Drawer, {
          title: drawer === 'md' ? '发布' : '部署确认', subtitle: 'poly-bot-rust', size: drawer === 'md' ? 'md' : 'lg', closeLabel: '关闭', onClose: () => setDrawer(null),
          banner: drawer === 'err' ? '合并需要仓库管理员权限' : null,
          footerLead: drawer === 'md' ? null : h('input', { className: 'wb-input', placeholder: '验证码', style: { width: 140 } }),
          footer: h(React.Fragment, null, h('button', { type: 'button', className: 'wb-btn wb-btn-lg', onClick: () => setDrawer(null) }, '取消'), h('button', { type: 'button', className: 'wb-btn wb-btn-primary wb-btn-lg' }, drawer === 'md' ? '发布' : '确认部署')),
        }, h('div', { className: 'pv-stack' },
          h('label', { className: 'wb-field' }, h('span', { className: 'wb-field-label' }, 'PR 标题', h('span', { className: 'wb-field-req' }, '*')), h('input', { className: 'wb-input', placeholder: '一句话说明这次变更' })),
          Array.from({ length: 14 }, (_x, i) => h('p', { key: i, style: { margin: 0 } }, '第 ' + (i + 1) + ' 行内容，用来看抽屉正文滚动而页脚不动。')))) : null));
  }
  createRoot(document.getElementById('root')).render(h(App));
}
