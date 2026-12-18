// The document shown in the view's sandboxed iframe: verified Archify HTML plus
// - a Content-Security-Policy that allows only the pinned viewer scripts and the bridge below (by hash), inline
//   styles, data: images/fonts, and no network, frames, forms or base changes;
// - a skin that hides Archify's page chrome (title, theme / style / export toolbar, side index, cards) so the
//   diagram and its own navigation (route, lens, finder, zoom) fill the frame;
// - the bridge: talks to the parent page through postMessage only. It sends ready / select / open / camera
//   messages carrying Archify node ids (never paths) and accepts theme / focus / restore messages from
//   window.parent only.
import { createHash } from 'node:crypto';
import { PIN } from './archify-runtime.js';
import { verifyHtml } from './render.js';

const digest = (text) => 'sha256-' + createHash('sha256').update(text).digest('base64');

export const SKIN = `
body > .toolbar, body .header, body .reader-rail, body .cards, body #btn-theme { display: none !important; }
html, body { margin: 0; }
body { padding: 0 !important; min-height: 100vh; background: var(--bg); }
body .container { max-width: none; margin: 0; padding: 0; }
body .container .diagram-container { border: 0; border-radius: 0; box-shadow: none; padding: 8px; min-height: 100vh; box-sizing: border-box; }
/* Shared with the parent legend: fixed pixel insets cross the iframe rem boundary.
   The renderer canvas can exceed the iframe height: anchor to its viewport, not that canvas.
   Wrap complete native buttons in the right lane rather than clipping or shrinking controls. */
body .container .diagram-container { height: 100vh; max-height: 100vh; overflow: hidden; --archify-nav-reserve: 0px !important; }
body .container .diagram-container .diagram-nav { position: absolute; right: 16px; bottom: 16px; translate: none !important; transform: none !important; max-width: calc(50% - 24px); box-sizing: border-box; flex-wrap: wrap; overflow: visible; }
body .container .diagram-container .diagram-nav button { flex-shrink: 0; }
[data-node-id] { cursor: pointer; }
`;

// Runs inside the iframe (opaque origin). Keep it ES5-ish and self-contained.
export const BRIDGE = `(function () {
  var parentWindow = window.parent;
  var COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\\([0-9.,%\\s]+\\))$/;
  var VARS = { bg: ['--bg', '--mask'], panel: ['--panel', '--toolbar-menu-bg'], text: ['--text', '--toolbar-text'], muted: ['--text-muted'], border: ['--panel-border', '--toolbar-border'] };
  function post(message) { try { parentWindow.postMessage(message, '*'); } catch (_) {} }
  function nodeIds() {
    var out = [];
    var list = document.querySelectorAll('svg [data-node-id]');
    for (var i = 0; i < list.length && out.length < 20000; i += 1) out.push(list[i].getAttribute('data-node-id'));
    return out;
  }
  function theme(message) {
    var root = document.documentElement;
    root.setAttribute('data-theme', message.dark ? 'dark' : 'light');
    var colors = message.colors || {};
    for (var key in VARS) {
      if (!Object.prototype.hasOwnProperty.call(VARS, key)) continue;
      var value = colors[key];
      for (var j = 0; j < VARS[key].length; j += 1) {
        if (typeof value === 'string' && COLOR.test(value.trim())) root.style.setProperty(VARS[key][j], value.trim());
        else root.style.removeProperty(VARS[key][j]);
      }
    }
  }
  function focus(id) {
    if (typeof id !== 'string' || id.length > 64 || !document.querySelector('svg [data-node-id="' + id.replace(/[^a-zA-Z0-9_-]/g, '') + '"]')) return;
    try { if (window.Archify && Archify.treeBranches && Archify.treeBranches.reveal) Archify.treeBranches.reveal(id); } catch (_) {}
    try { if (window.Archify && Archify.focus && Archify.focus.set) Archify.focus.set(id); } catch (_) {}
  }
  // Only the existing bounded Archify restore API owns camera transforms. Use actual rendered node/edge
  // rectangles for initial scale; restore still applies Archify's own pan clamp (no alternate camera engine).
  function initialFit() {
    try {
      if (!window.Archify || !Archify.view || !Archify.view.restore) return;
      var svg = document.querySelector('.diagram-container > svg');
      if (!svg) return;
      var nodes = svg.querySelectorAll('[data-node-id], [data-edge-from]');
      var left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (var i = 0; i < nodes.length; i += 1) {
        var r = nodes[i].getBoundingClientRect();
        if (!r.width && !r.height) continue;
        left = Math.min(left, r.left); top = Math.min(top, r.top);
        right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom);
      }
      if (!isFinite(left) || right <= left || bottom <= top) return;
      var rect = svg.getBoundingClientRect();
      var scale = Math.max(0.25, Math.min(1, (window.innerWidth - 64) / (right - left), (window.innerHeight - 64) / (bottom - top)));
      Archify.view.restore({ scale: scale, x: (window.innerWidth - (right - left) * scale) / 2 - (left - rect.left) * scale, y: (window.innerHeight - (bottom - top) * scale) / 2 - (top - rect.top) * scale });
      camera();
    } catch (_) {}
  }
  var timer = 0;
  function camera() {
    clearTimeout(timer);
    timer = setTimeout(function () {
      try { var state = window.Archify && Archify.view && Archify.view.state(); if (state) post({ type: 'archify-camera', camera: state }); } catch (_) {}
    }, 300);
  }
  window.addEventListener('message', function (event) {
    if (event.source !== parentWindow || !event.data || typeof event.data !== 'object') return;
    var data = event.data;
    if (data.type === 'archify-theme') theme(data);
    else if (data.type === 'archify-focus') { focus(data.id); camera(); }
    else if (data.type === 'archify-fit') requestAnimationFrame(function () { requestAnimationFrame(initialFit); });
    else if (data.type === 'archify-restore' && data.camera && window.Archify && Archify.view && Archify.view.restore) {
      requestAnimationFrame(function () { requestAnimationFrame(function () { try { Archify.view.restore(data.camera); } catch (_) {} }); });
    }
  });
  function nodeOf(target) { var node = target && target.closest ? target.closest('svg [data-node-id]') : null; return node ? node.getAttribute('data-node-id') : null; }
  // Capture phase: the viewer handles node clicks itself (focus, passport) and may stop them from bubbling.
  // A second click on the same node within 450ms opens its source (the viewer re-renders between clicks, so the
  // browser's dblclick is not reliable).
  var last = { id: null, at: 0 };
  document.addEventListener('click', function (event) {
    var id = nodeOf(event.target);
    if (id) {
      var now = Date.now();
      if (last.id === id && now - last.at < 450) { last = { id: null, at: 0 }; post({ type: 'archify-open', id: id }); return; }
      last = { id: id, at: now };
      post({ type: 'archify-select', id: id });
    } else if (event.target && event.target.closest && event.target.closest('.diagram-container svg') && !event.target.closest('[data-relationship-hit-key]')) post({ type: 'archify-select', id: null });
  }, true);
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' || !event.altKey) return;
    var id = nodeOf(event.target);
    if (id) { event.preventDefault(); post({ type: 'archify-open', id: id }); }
  }, true);
  ['pointerup', 'pointercancel', 'wheel', 'keyup', 'click'].forEach(function (name) { document.addEventListener(name, camera, { passive: true }); });
  post({ type: 'archify-ready', nodes: nodeIds() });
})();`;

export const BRIDGE_DIGEST = digest(BRIDGE);

export function policy(scripts = PIN.scripts) {
  return "default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src " + [...scripts, BRIDGE_DIGEST].map((v) => "'" + v + "'").join(' ') + "; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; media-src 'none'; form-action 'none'; base-uri 'none';";
}

/** Wrap verified Archify HTML for the sandboxed frame. */
export function frameHtml(html, { scripts = PIN.scripts, dark = false } = {}) {
  verifyHtml(html, scripts);
  return html
    .replace('<head>', '<head>\n<meta http-equiv="Content-Security-Policy" content="' + policy(scripts) + '">')
    .replace('</head>', '<style>' + SKIN + '</style>\n</head>')
    .replace(/<html\b([^>]*)>/i, (all, attrs) => (/data-theme=/.test(attrs) ? all : '<html' + attrs + ' data-theme="' + (dark ? 'dark' : 'light') + '">'))
    .replace(/<\/body>(?![\s\S]*<\/body>)/, '<script>' + BRIDGE + '</script>\n</body>');
}
