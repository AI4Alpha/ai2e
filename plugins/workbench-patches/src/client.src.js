// Maintained client source; build.mjs also emits the legacy package entry.
window.__ModuleLoader__.load({
  id: '@dsh-local/workbench-patches',
  factory(require) {
    const React = require('react'), h = React.createElement;
    // DOM_JOURNAL
    // SIDEBAR_MODULES
    // SETTINGS_ICONS_MODULE
    // WORKTREE_SETTINGS_MODULE
    const ROW = '@dsh-local/hide-contact-feedback:main';
    const LABELS = new Set(['意见反馈', 'Feedback', 'フィードバック', 'Comentarios', 'Commentaires', 'Rückmeldung', 'Обратная связь', 'Comentários']);
    // dsh-session-log-export menu.feedback copy (rc.4).
    const HEADER_LABELS = new Set(['反馈', 'Feedback', 'フィードバック', 'Comentarios', 'Commentaires', 'Rückmeldung', 'Обратная связь', 'Comentários']);
    const KEY = Symbol.for('workbench-patches:feedback-observer');
    function acquire() {
      if (window[KEY]) { window[KEY].users++; return release; }
      const journal = createDomJournal();
      const scan = () => {
        const kept = new Set();
        const anchors = document.querySelectorAll('button.hjANda_trigger[data-signed-out][aria-haspopup="menu"][aria-expanded="true"]');
        // The account menu is portalled. Match its native row structure and
        // glyphs as well as the localized copy, not arbitrary menu labels.
        const matches = [];
        if (anchors.length === 1) for (const menu of document.querySelectorAll('[role="menu"][data-menu-material]')) {
          const rows = [...menu.querySelectorAll('button[role="menuitem"]')].filter(row => !row.closest('[data-workbench-menu-actions]'));
          const [settings, button, auth] = rows;
          const viewport = settings?.parentElement?.parentElement;
          if (rows.length !== 3 || viewport?.getAttribute('role') !== 'presentation' || rows.some(row => row.parentElement?.parentElement !== viewport)
            || !settings.querySelector('svg[data-icon="dsw-icon-settings-outline-medium"]')
            || !button.querySelector('svg[data-icon="dsw-icon-paper-plane-outline-medium"]')
            || (anchors[0].getAttribute('data-signed-out') === 'true' && !auth.querySelector('svg[data-icon="dsw-icon-user-outline-medium"]'))
            || !LABELS.has((button.textContent || '').trim())) continue;
          matches.push(button);
        }
        // The conversation header's More menu (dsh-session-log-export): download + feedback rows.
        for (const menu of document.querySelectorAll('[role="menu"]')) {
          const rows = [...menu.querySelectorAll('button[role="menuitem"]')];
          const download = rows.filter(row => row.querySelector('svg[data-icon="dsw-icon-download-outline-regular"]'));
          const feedback = rows.filter(row => row.querySelector('svg[data-icon="dsw-icon-paper-plane-outline-regular"]') && HEADER_LABELS.has((row.textContent || '').trim()));
          if (download.length !== 1 || feedback.length !== 1 || rows.length > 4) continue;
          const [row] = feedback;
          kept.add(row);
          journal.writeStyle(row, 'display', 'none'); journal.write(row, 'disabled', ''); journal.write(row, 'tabindex', '-1');
          const wrap = row.parentElement;
          if (wrap && wrap.getAttribute('role') !== 'menu' && wrap.childElementCount === 1) { kept.add(wrap); journal.writeStyle(wrap, 'display', 'none'); }
        }
        if (matches.length === 1) {
          const [button] = matches;
          kept.add(button);
          journal.writeStyle(button, 'display', 'none');
          journal.write(button, 'disabled', '');
          journal.write(button, 'tabindex', '-1');
          const wrap = button.parentElement;
          if (wrap && wrap.getAttribute('role') !== 'menu' && wrap.childElementCount === 1) {
            kept.add(wrap);
            journal.writeStyle(wrap, 'display', 'none');
          }
        }
        for (const el of journal.elements()) if (!kept.has(el)) journal.restore(el);
      };
      // Apply at mutation delivery, before the next paint or user input.
      // Journal writes are idempotent, including the observer’s own mutations.
      const observer = new MutationObserver(scan);
      observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['role', 'disabled', 'tabindex', 'style', 'aria-expanded', 'aria-haspopup', 'data-signed-out', 'data-menu-material', 'data-icon', 'class'] });
      window[KEY] = { users: 1, stop() { observer.disconnect(); journal.dispose(); } };
      scan(); return release;
    }
    function release() { const state = window[KEY]; if (state && --state.users === 0) { state.stop(); delete window[KEY]; } }
    const STATES = { applied: '已应用', pending: '未应用', 'not-installed': '未安装', 'version-mismatch': '版本不符', conflict: '哈希冲突', partial: '部分应用', failed: '检查失败' };
    // Same carrier selection as dsh-client-connection; Desktop supplies authenticated IPC fetch.
    async function read(signal) {
      const carrier = globalThis.__DSH_TRANSPORT__;
      const send = carrier?.fetch ? carrier.fetch.bind(carrier) : globalThis.fetch.bind(globalThis);
      const response = await send('api/workbench-patches', { method: 'GET', ...(signal ? { signal } : {}) });
      if (!response.ok) throw Error('读取失败');
      return response.json();
    }
    function Settings() {
      const [status, setStatus] = React.useState(null), [error, setError] = React.useState('');
      React.useEffect(() => { let disposed = false; read().then(s => { if (!disposed) setStatus(s); }).catch(() => { if (!disposed) setError('读取失败；请确认Workbench补丁组件已启用。'); }); return () => { disposed = true; }; }, []);
      return h('section', { 'data-workbench-patches-settings': true },
        h('div', { role: 'status', style: { minHeight: 20 } }, error),
        status ? h(React.Fragment, null,
          h('details', { open: true }, h('summary', null, 'workbench:DSH补丁'), h('p', null, status.supported ? '意见反馈入口隐藏：随Workbench补丁运行时启停。' : '仅desktop支持运行时适配。')),
          ...status.patches.map(row => h('details', { key: row.pkg }, h('summary', null, row.title + ' · ' + (STATES[row.state] || row.state)), h('p', null, row.pkg + ' · 目标 ' + row.version + (row.installed ? ' · 已装 ' + row.installed : '')), row.files ? h('ul', null, ...row.files.map(file => h('li', { key: file.file }, file.file + ' · ' + file.state))) : null)),
          h('p', null, status.note),
          h('pre', { style: { whiteSpace: 'pre-wrap' } }, status.command + ' --check\n' + status.command + '\n' + status.command + ' --revert')) : null);
    }
    return { inject: ['slots'], apply(ctx) {
      ctx.effect(() => {
        const retryDelays = [250, 1000, 3000];
        let gone = false, dispose, pending, retryTimer, revision = 0;
        // Panels publish the tone of their entry dot here; the "面板" group shows the highest one on its own glyph.
        const panelDots = createPanelDots();
        const unprovideDots = ctx.reflect?.provide?.('workbenchPanelDots', panelDots);
        const groupDot = mountPanelGroupDot({ document, dots: panelDots });
        const disposeSwitchTheme = mountSwitchTheme(document);
        let disposeSidebar;
        // The right sidebar's start page lives in a clipped (overflow:hidden) tab body with no scroll of its own, so once more cards
        // are registered the first and last ones are cut off. The page marks itself with data-sidebar-right-guide (a host attribute,
        // not a generated class): make that element the scroll container, centred only while everything fits.
        const guideSheet = typeof document.head?.append === 'function' && typeof document.createElement === 'function' ? document.createElement('style') : null;
        if (guideSheet) {
          guideSheet.textContent = 'div[data-sidebar-right-guide]{flex:1 1 auto;min-height:0;max-height:100%;overflow-y:auto;overscroll-behavior:contain;justify-content:center;justify-content:safe center}';
          guideSheet.setAttribute?.('data-workbench-patches', 'right-sidebar-start-scroll');
          document.head.append(guideSheet);
        }
        const stopSidebar = () => { disposeSidebar?.(); disposeSidebar = undefined; };
        const cancelRetry = () => { if (retryTimer !== undefined) clearTimeout(retryTimer); retryTimer = undefined; };
        const refresh = (attempt = 0) => {
          if (gone) return;
          cancelRetry();
          pending?.abort();
          const controller = new AbortController(), current = ++revision;
          pending = controller;
          read(controller.signal).then(status => {
            if (gone || current !== revision) return;
            if (status.supported && !dispose) dispose = acquire();
            else if (!status.supported && dispose) { dispose(); dispose = undefined; }
            stopSidebar();
            if (status.supported === true && status.runtime?.sidebar) disposeSidebar = activateSidebar(ctx, status.runtime.sidebar, document, () => { if (!gone && current === revision) refresh(); });
            else if (status.runtime?.webSidebar) disposeSidebar = activateWebSidebar(ctx, status.runtime.webSidebar, document, () => { if (!gone && current === revision) refresh(); });
          }).catch(error => {
            if (gone || current !== revision || error?.name === 'AbortError') return;
            if (attempt === 0) console.warn('workbench-patches: status unavailable; retrying');
            if (attempt < retryDelays.length) retryTimer = setTimeout(() => {
              if (!gone && current === revision) refresh(attempt + 1);
            }, retryDelays[attempt]);
          });
        };
        const stop = ctx.on?.('connection/reset', () => {
          // The next status may describe a different Host. Release the sidebar
          // lease now, but keep the separately owned feedback observer alive.
          stopSidebar();
          refresh();
        });
        refresh();
        return () => {
          gone = true; revision++; cancelRetry(); pending?.abort(); stop?.();
          stopSidebar();
          groupDot.dispose();
          disposeSwitchTheme();
          unprovideDots?.();
          guideSheet?.remove();
          dispose?.();
        };
      }, 'workbench-patches: shared feedback observer');
      const SettingsEntry = ({ view }) => view === 'summary' ? null : h(PatchSettings);
      for (const key of ['@dsh-local/workbench#' + ROW, '@dsh-local/workbench-patches#' + ROW]) ctx.slots.inject('plugins.row.config', () => ctx.slots.register({ name: 'plugins.row.config', key }, SettingsEntry));
      ctx.slots.inject('workbench.component.settings', () => ctx.slots.register({ name: 'workbench.component.settings', key: ROW }, SettingsEntry));
      ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: '@dsh-local/workbench-patches', order: 190, label: () => /^zh/i.test(document.documentElement?.lang || '') ? 'Workbench补丁' : 'Workbench patches' }, SettingsEntry));
      SettingsIcons.registerSettingsIcon(ctx, '@dsh-local/workbench-patches', SettingsPatchIcon);
    } };
  },
});
