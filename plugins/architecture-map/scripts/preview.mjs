// Development-only browser preview (not shipped): serves client.js with React 18 UMD builds, a stand-in module
// loader / Cordis context and the real Host route (handleRequest + worker generation) for the given projects.
// Usage: REACT_UMD_DIR=<dir with react.development.js and react-dom.development.js> \
//        node scripts/preview.mjs <port> <data-dir> <current-project> [other-project ...]
// The stand-in sidebarRight records openResource calls in window.__opened, uiWorkspace.openSession calls in
// window.__sessions. Conversations opened by 「让 AI 生成…」 are recorded (GET /__conversations); POST /__tool
// { name, args, sessionId } runs an architecture_diagram_* tool as that conversation would.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';
import { handleRequest } from '../index.js';
import { createModelSettings, MODEL_SLOTS } from '../lib/model-settings.js';
import { createSlotStore } from '../lib/model-route.js';
import { createStore } from '../lib/store.js';
import { createScheduler } from '../lib/scheduler.js';
import { generateAndRender } from '../index.js';
import { createViews } from '../lib/views.js';
import { createRuntime } from '../lib/archify-runtime.js';
import { createAiDiagrams } from '../lib/ai-diagrams.js';
import { createTools } from '../lib/tools.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [portArg, dataDir, current, ...others] = process.argv.slice(2);
if (!portArg || !dataDir || !current || !process.env.REACT_UMD_DIR) {
  console.error('usage: REACT_UMD_DIR=... node scripts/preview.mjs <port> <data-dir> <current-project> [other ...]');
  process.exit(2);
}
const umd = process.env.REACT_UMD_DIR;
const projects = [current, ...others].map((p) => realpathSync(p));
const store = createStore(dataDir);
const runtime = createRuntime({ root: dataDir });
const views = createViews({ root: dataDir, runtime, log: console.warn });
const ai = createAiDiagrams({ root: dataDir, runtime });
const scheduler = createScheduler({ store, run: generateAndRender(views, null), log: console.warn });
scheduler.start({ startDelayMs: 1000, tickMs: Number(process.env.TICK_MS || 60000) });
const opened = [];
const conversations = {
  async create({ cwd, title }) {
    const sessionId = 'c' + (opened.length + 1);
    opened.push({ sessionId, cwd, title, messages: [] });
    return { sessionId };
  },
  async deliver(sessionId, text) {
    opened.find((c) => c.sessionId === sessionId).messages.push(text);
  },
};
const services = {
  sessions: { get: (id) => (id === 's1' || opened.some((c) => c.sessionId === id) ? { id } : undefined) },
  workingDirectory: { get: () => projects[0] },
  workspaceRegistry: { list: () => projects.map((path) => ({ path, title: path.slice(path.lastIndexOf('/') + 1), sessionIds: [] })) },
};
// Fake host llm catalog with a saved route, so the AI request is available in the local preview.
const previewLlm = { listProviders: () => [{ id: 'preview', name: 'Preview' }], listModels: async () => [{ id: 'model', name: 'Model', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }], defaultEffort: 'low' } }] };
const model = createModelSettings({ getLlm: () => previewLlm, store: createSlotStore({ format: 'preview', slots: MODEL_SLOTS, memory: { diagram: { provider: 'preview', model: 'model', reasoningEffort: 'low' } } }) });
const deps = { services: () => services, store, scheduler, views, ai, conversations, model, log: console.warn };
const toolset = createTools({ services: () => services, store, ai, runtime });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>architecture-map preview</title>
<style>html,body{margin:0;height:100%;font-family:-apple-system,system-ui,sans-serif}
body{--dsw-alias-bg-base:#ffffff;--dsw-alias-label-primary:#1f1f1f;--dsw-alias-label-secondary:#6b6b6b;--dsw-alias-border-l2:#e3e3e3;--dsw-alias-border-l3:#c9c9c9;--dsw-alias-bg-layer-1:#ffffff;--dsw-alias-interactive-bg-hover:#f2f3f5;--dsw-alias-state-business-primary:#247bbf;--dsw-alias-state-warn-primary:#d9822b;--dsw-alias-state-error-primary:#e5484d}
body.dark{--dsw-alias-bg-base:#1e1e1e;--dsw-alias-label-primary:#e6e6e6;--dsw-alias-label-secondary:#a3a3a3;--dsw-alias-border-l2:#383838;--dsw-alias-border-l3:#4a4a4a;--dsw-alias-bg-layer-1:#262626;--dsw-alias-interactive-bg-hover:#2e2e2e;--dsw-alias-state-business-primary:#4c9be0;--dsw-alias-state-warn-primary:#e0a050}
#root{height:100vh}</style></head><body><div id="root"></div>
<script src="/react.js"></script><script src="/react-dom.js"></script>
<script>window.__opened=[];window.__sessions=[];window.__ModuleLoader__={load:function(m){window.__plugin=m;}};</script>
<script src="/client.js"></script>
<script>
var plugin = window.__plugin.factory(function (n) { return n === 'react' ? React : null; });
var dict = {}; var view;
var ctx = {
  effect: function (fn) { fn(); },
  locale: { register: function (ns, d) { Object.assign(dict, d[location.hash === '#en' ? 'en' : 'zh']); return function () {}; }, bind: function () { return function (k) { return k in dict ? dict[k] : k; }; } },
  slots: { inject: function (_n, fn) { fn(); }, register: function (o, c) { view = { options: o, component: c }; return function () {}; } },
  get: function (n) {
    if (n === 'sidebarRight') return { openResource: function (a, o) { window.__opened.push({ address: a, options: o }); } };
    if (n === 'uiWorkspace') return { openSession: function (id) { window.__sessions.push(id); } };
    return undefined;
  },
};
plugin.apply(ctx);
window.__view = view.options;
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(view.component, { sessionId: 's1' }));
</script></body></html>`;

createServer(async (req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  try {
    if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/#') || req.url.startsWith('/?'))) return send(200, 'text/html; charset=utf-8', PAGE);
    if (req.url === '/react.js') return send(200, 'text/javascript', readFileSync(join(umd, 'react.development.js')));
    if (req.url === '/react-dom.js') return send(200, 'text/javascript', readFileSync(join(umd, 'react-dom.development.js')));
    if (req.url === '/client.js') return send(200, 'text/javascript', readFileSync(join(root, 'client.js')));
    if (req.method === 'GET' && req.url === '/__conversations') return send(200, 'application/json', JSON.stringify(opened));
    if (req.method === 'POST' && req.url === '/__tool') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const { name, args, sessionId } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      try {
        return send(200, 'application/json', JSON.stringify({ ok: true, result: await toolset.find((t) => t.name === name).execute(args, { agent: { id: sessionId } }) }));
      } catch (error) {
        return send(200, 'application/json', JSON.stringify({ ok: false, error: String(error.message || error) }));
      }
    }
    if (req.method === 'POST' && req.url === '/api/architecture-map') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const response = await handleRequest(deps, new Request('http://localhost/api/architecture-map', { method: 'POST', headers: { 'content-type': req.headers['content-type'] || '' }, body: Buffer.concat(chunks) }));
      return send(response.status, 'application/json; charset=utf-8', await response.text());
    }
    send(404, 'text/plain', 'not found');
  } catch (error) {
    send(500, 'text/plain', String(error && error.stack || error));
  }
}).listen(Number(portArg), '127.0.0.1', () => console.log('preview on http://127.0.0.1:' + portArg));
