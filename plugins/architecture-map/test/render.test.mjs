// Archify runtime verification and the bounded render child process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARCHIVE, ensureRuntime, PIN, readZip, RuntimeError, sha256 } from '../lib/archify-runtime.js';
import { renderArchify, RenderError, scriptDigest, verifyHtml } from '../lib/render.js';
import { BRIDGE, BRIDGE_DIGEST, frameHtml, policy } from '../lib/frame.js';
import vm from 'node:vm';

test('restricted bridge digest and bbox fit use only the real bounded restore API', () => {
  assert.equal(BRIDGE_DIGEST, 'sha256-KN16pEJyEscR9L7wwEMX8yxf27IylY4eQwa2sQgfr0o=');
  assert.match(policy(), /connect-src 'none'; frame-src 'none'/);
  let receive, restored; const parent = { postMessage() {} };
  const rect = { left: 0, top: 0, right: 1000, bottom: 500, width: 1000, height: 500 };
  const svg = { querySelectorAll: () => [{ getBoundingClientRect: () => rect }], getBoundingClientRect: () => rect };
  const Archify = { view: { restore: c => { restored = c; }, state: () => restored } };
  const window = { parent, innerWidth: 600, innerHeight: 400, Archify, addEventListener: (_n, fn) => { receive = fn; } };
  vm.runInNewContext(BRIDGE, { window, Archify, document: { querySelectorAll: () => [], querySelector: () => svg, addEventListener() {} }, requestAnimationFrame: fn => fn(), setTimeout: () => 0, clearTimeout() {} });
  receive({ source: {}, data: { type: 'archify-fit' } }); assert.equal(restored, undefined);
  receive({ source: parent, data: { type: 'archify-fit' } });
  assert.equal(restored.scale, 0.536, '32px each side from actual bbox');
  window.innerWidth = 5000; window.innerHeight = 5000;
  receive({ source: parent, data: { type: 'archify-fit' } }); assert.equal(restored.scale, 1, 'never zoom in initially');
});

const temp = async (p) => realpath(await mkdtemp(join(tmpdir(), p)));
let shared;
async function runtimeDir() {
  if (!shared) shared = await ensureRuntime({ root: await temp('archmap-rt-') });
  return shared;
}

/** A stand-in renderer at <dir>/archify/renderers/tree/render-tree.mjs running `body` (argv: script, input, output). */
async function fakeRuntime(body) {
  const dir = await temp('archmap-fake-');
  await mkdir(join(dir, 'archify', 'renderers', 'tree'), { recursive: true });
  await writeFile(join(dir, 'archify', 'renderers', 'tree', 'render-tree.mjs'), "import { writeFileSync } from 'node:fs';\nconst [, , input, output] = process.argv;\n" + body);
  return dir;
}
const tinyTree = { schema_version: 1, diagram_type: 'tree', meta: { title: 't' }, nodes: [{ id: 'a', label: 'a' }] };

test('the bundled archive matches its pin; extraction verifies every file', async () => {
  assert.equal(sha256(await readFile(ARCHIVE)), PIN.sha256);
  const dir = await runtimeDir();
  for (const [name, digest] of Object.entries(PIN.files)) assert.equal(sha256(await readFile(join(dir, name))), digest, name);
});

test('a tampered extraction is replaced from the verified archive', async () => {
  const root = await temp('archmap-rt-');
  const dir = await ensureRuntime({ root });
  const file = join(dir, 'archify/renderers/tree/render-tree.mjs');
  await writeFile(file, 'process.exit(0)');
  await ensureRuntime({ root });
  assert.equal(sha256(await readFile(file)), PIN.files['archify/renderers/tree/render-tree.mjs']);
  await rm(root, { recursive: true, force: true });
});

test('an archive whose digest does not match the pin is refused', async () => {
  const root = await temp('archmap-rt-');
  await assert.rejects(ensureRuntime({ root, pin: { ...PIN, sha256: '0'.repeat(64) } }), (e) => e instanceof RuntimeError && /摘要不符/.test(e.message));
  const badFile = { ...PIN, files: { ...PIN.files, 'archify/LICENSE': '0'.repeat(64) } };
  await assert.rejects(ensureRuntime({ root, pin: badFile }), (e) => e instanceof RuntimeError && /archify\/LICENSE/.test(e.message));
  await rm(root, { recursive: true, force: true });
});

test('zip entries outside the pinned list are refused', async () => {
  const bytes = await readFile(ARCHIVE);
  assert.throws(() => readZip(bytes, new Set(['archify/LICENSE'])), /未登记/);
});

test('render: the real tree renderer produces HTML carrying exactly the pinned scripts', async () => {
  const html = await renderArchify({ runtimeDir: await runtimeDir(), kind: 'tree', input: tinyTree });
  assert.match(html, /data-node-id="a"/);
  assert.doesNotThrow(() => verifyHtml(html));
  const framed = frameHtml(html);
  assert.ok(framed.includes(BRIDGE_DIGEST), 'policy names the bridge');
  for (const s of PIN.scripts) assert.ok(policy().includes(s));
  assert.ok(framed.indexOf('Content-Security-Policy') < framed.indexOf('<script'), 'policy precedes every script');
});

test('render: an Archify rejection carries its diagnostics', async () => {
  const bad = { ...tinyTree, nodes: [{ id: 'a', label: 'a' }, { id: 'b', label: 'b' }] };
  await assert.rejects(renderArchify({ runtimeDir: await runtimeDir(), kind: 'tree', input: bad }), (e) => e instanceof RenderError && e.code === 'render/rejected' && Array.isArray(e.diagnostics) && e.diagnostics.some((d) => d.code === 'tree/root-count'));
});

test('render: a renderer that does not finish is killed at the time limit', async () => {
  const dir = await fakeRuntime('setInterval(() => {}, 1000);\n');
  const started = Date.now();
  await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree, timeoutMs: 400 }), (e) => e.code === 'render/timeout');
  assert.ok(Date.now() - started < 5000);
  await rm(dir, { recursive: true, force: true });
});

test('render: output over the size limit is refused', async () => {
  const dir = await fakeRuntime("writeFileSync(output, '<html><head></head><body>' + 'x'.repeat(4096) + '</body></html>');\n");
  await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree, maxOutputBytes: 1024 }), (e) => e.code === 'render/output-too-large');
  await rm(dir, { recursive: true, force: true });
});

test('render: diagnostics over the limit stop the process', async () => {
  const dir = await fakeRuntime("process.stderr.write('x'.repeat(400 * 1024)); setInterval(() => {}, 1000);\n");
  await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree, timeoutMs: 10000 }), (e) => e.code === 'render/diagnostics-too-large');
  await rm(dir, { recursive: true, force: true });
});

test('render: output whose scripts do not match the pinned digests is refused', async () => {
  const dir = await fakeRuntime("writeFileSync(output, '<html><head></head><body><script>fetch(\"https://example.com\")</script></body></html>');\n");
  await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree }), (e) => e.code === 'render/invalid-output' && /未知脚本/.test(e.message));
  const one = "<script>a()</script>";
  assert.throws(() => verifyHtml('<html><head></head><body>' + one + '</body></html>', [scriptDigest('a()'), scriptDigest('b()')]), /不完整/);
  await rm(dir, { recursive: true, force: true });
});

test('render: the child sees a minimal environment and no shell', async () => {
  const probe = await temp('archmap-probe-');
  const dir = await fakeRuntime("writeFileSync(" + JSON.stringify(join(probe, 'env.json')) + ", JSON.stringify(process.env));\n");
  process.env.ARCHMAP_SECRET_PROBE = 'leak';
  try {
    await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree }), (e) => e.code === 'render/no-output');
  } finally {
    delete process.env.ARCHMAP_SECRET_PROBE;
  }
  const env = JSON.parse(await readFile(join(probe, 'env.json'), 'utf8'));
  assert.equal(env.ARCHMAP_SECRET_PROBE, undefined);
  assert.equal(env.HOME, undefined);
  await rm(probe, { recursive: true, force: true });
  let seen = null;
  const launch = (exe, args, opts) => {
    seen = { exe, args, opts };
    throw new Error('stop');
  };
  await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree, launch }), (e) => e.code === 'render/spawn');
  assert.equal(seen.exe, process.execPath);
  assert.equal(seen.opts.shell, undefined);
  assert.deepEqual(Object.keys(seen.opts.env).sort(), ['ARCHIFY_DIAGNOSTIC_FORMAT', 'ELECTRON_RUN_AS_NODE', 'LANG', 'NODE_OPTIONS', 'PATH', 'TMPDIR']);
  assert.equal(seen.opts.env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(seen.opts.env.TMPDIR, seen.opts.cwd, 'temporary files stay in the private directory');
  assert.equal(seen.args.at(-3).endsWith('archify/renderers/tree/render-tree.mjs'), true);
  await rm(dir, { recursive: true, force: true });
});

test('render: an aborted render stops the child', async () => {
  const dir = await fakeRuntime('setInterval(() => {}, 1000);\n');
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  await assert.rejects(renderArchify({ runtimeDir: dir, kind: 'tree', input: tinyTree, signal: controller.signal }), (e) => e.code === 'render/aborted');
  await rm(dir, { recursive: true, force: true });
});