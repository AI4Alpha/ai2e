// 生成组件预览页 dist/preview.html（不提交）：用模拟数据渲染 ui-kit 的每个组件，可切浅色 / 深色与容器宽度。
// 只给开发看，不进 DSH。主题变量在生成时从本机安装的 DSH 读取，所以不会与宿主脱节；找不到 DSH 时报错退出。
// 用法：node scripts/preview.mjs [输出路径]   （需要本机有 bun 和仓库根目录的 react / react-dom）
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = resolve(process.argv[2] || join(root, 'dist', 'preview.html'));
const require = createRequire(import.meta.url);
const THEME = 'node_modules/@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css';
const candidates = [process.env.DSH_HOME, '/usr/local/lib/node_modules/@deepseek-ai/dsh', '/opt/homebrew/lib/node_modules/@deepseek-ai/dsh'].filter(Boolean).map((d) => join(d, THEME));
const themeFile = candidates.find((file) => existsSync(file));
if (!themeFile) { console.error('找不到 DSH 主题样式，设 DSH_HOME 指向 dsh 安装目录后重试'); process.exit(1); }
// 只取未限定平台的 body 规则：浅色与 body[data-ds-dark-theme] 深色。
const theme = readFileSync(themeFile, 'utf8').split(/(?=^html\[)/m)[0];

const work = mkdtempSync(join(tmpdir(), 'wb-preview-'));
try {
  const src = (name) => JSON.stringify(join(root, 'src', name));
  const styleModules = readdirSync(join(root, 'src')).filter((f) => /^wb-.*\.js$/.test(f));
  writeFileSync(join(work, 'entry.js'), [
    "import React from 'react';",
    "import { createRoot } from 'react-dom/client';",
    'import { Dialog, Popover } from ' + JSON.stringify(join(root, 'vendor', 'base-ui.cjs')) + ';',
    ...styleModules.map((f, i) => 'import * as m' + i + ' from ' + src(f) + ';'),
    'const mods = [' + styleModules.map((_f, i) => 'm' + i).join(', ') + '];',
    "const css = mods.flatMap((m) => Object.entries(m).filter(([k, v]) => /CSS$/.test(k) && typeof v === 'string').map(([, v]) => v)).join('\\n');",
    'const kit = Object.assign({}, ...mods);',
    'import { mount } from ' + JSON.stringify(join(here, 'preview-app.js')) + ';',
    'mount({ React, createRoot, Dialog, Popover, kit, css });',
  ].join('\n'));
  const reactDir = dirname(dirname(require.resolve('react/package.json', { paths: [join(root, '..', '..')] })));
  execFileSync('bun', ['build', 'entry.js', '--format=iife', '--minify', '--define', 'process.env.NODE_ENV="production"', '--outfile', 'out.js'], { cwd: work, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NODE_PATH: reactDir } });
  const js = readFileSync(join(work, 'out.js'), 'utf8').replace(/<\/script/g, '<\\/script');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>ui-kit 预览</title><style>' + theme + '</style></head><body><div id="root"></div><script>' + js + '</script></body></html>');
  console.log('preview written: ' + out);
} finally { rmSync(work, { recursive: true, force: true }); }
