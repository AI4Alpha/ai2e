// Offline staging only: no installed-host discovery, execution, or network access.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join, dirname, relative, isAbsolute } from 'node:path';
const source = JSON.parse(fs.readFileSync(new URL('./dsh-user-approval-source.json', import.meta.url)));
export const HOST_PACKAGE = source.pkg;
export const HOST_VERSION = source.version;
const digest = b => createHash('sha256').update(b).digest('hex');
const marker = '.workbench-isolated-host.json';
const plain = (p, file = false) => { const s = fs.lstatSync(p); return fs.realpathSync(p) === p && (file ? s.isFile() && s.nlink === 1 : s.isDirectory()); };
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
// Bounded reads also reject growth between stat and read; these local files are never streams.
const boundedRead = (path, limit) => {
 const fd = fs.openSync(path, 'r');
 try { if (fs.fstatSync(fd).size > limit) throw Error('file-size'); const out = Buffer.alloc(limit + 1); let n = 0, count; while (n <= limit && (count = fs.readSync(fd,out,n,out.length-n,null))) n += count; if (n > limit) throw Error('file-size'); return out.subarray(0,n); } finally { fs.closeSync(fd); }
};
export function parseHostArchive(bytes) {
 if (bytes.length > 4 * 1024 * 1024) throw Error('archive-size');
 const data = gunzipSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }), files = {};
 let offset = 0;
 while (offset + 512 <= data.length) {
  const h = data.subarray(offset, offset + 512);
  if (h.every(x => x === 0)) { if (!data.subarray(offset).every(x => x === 0)) throw Error('archive-tail'); break; }
  const text = (a,b) => h.subarray(a,b).toString('utf8').replace(/\0.*$/s, '');
  const name = text(0,100), prefix = text(345,500), type = text(156,157);
  if (prefix || !name.startsWith('package/') || name.includes('\\') || name.split('/').some(p => !p || p === '.' || p === '..') || isAbsolute(name) || !['0',''].includes(type)) throw Error('archive-member');
  const file = name.slice(8);
  if (Object.hasOwn(files,file)) throw Error('archive-duplicate');
  const raw = text(124,136).trim(); if (!/^[0-7]+$/.test(raw)) throw Error('archive-size');
  const size = parseInt(raw,8); if (offset + 512 + size > data.length) throw Error('archive-truncated');
  const checksum = parseInt(text(148,156).trim(),8);
  const sum = h.reduce((n,b,i) => n + (i >= 148 && i < 156 ? 32 : b),0);
  if (sum !== checksum) throw Error('archive-checksum');
  files[file] = Buffer.from(data.subarray(offset + 512, offset + 512 + size));
  offset += 512 + Math.ceil(size / 512) * 512;
 }
 if (!Object.keys(files).length || offset + 512 > data.length) throw Error('archive-truncated');
 return files;
}
export function stageIsolatedHost(bytes) {
 if (digest(bytes) !== source.sha256 || 'sha512-' + createHash('sha512').update(bytes).digest('base64') !== source.integrity) throw Error('unknown-source');
 const files = parseHostArchive(bytes);
 const hashes = Object.fromEntries(Object.entries(files).map(([p,b]) => [p,digest(b)]));
 if (!same(hashes,source.members)) throw Error('source-members');
 const pkg = JSON.parse(files['package.json']);
 if (pkg.name !== source.pkg || pkg.version !== source.version) throw Error('source-package');
 const root = fs.mkdtempSync(join(fs.realpathSync(tmpdir()), 'workbench-isolated-host-'));
 try {
  const dir = join(root,'node_modules',source.pkg);
  for (const [file,body] of Object.entries(files)) { const dest = join(dir,file); fs.mkdirSync(dirname(dest), {recursive:true,mode:0o700}); fs.writeFileSync(dest,body,{flag:'wx',mode:0o600}); }
  fs.writeFileSync(join(root,marker),JSON.stringify({schema:1,tool:'workbench-isolated-host',pkg:source.pkg,version:source.version,sourceSha256:source.sha256,members:source.members}),{flag:'wx',mode:0o600});
  return root;
 } catch(error) { fs.rmSync(root,{recursive:true,force:true}); throw error; }
}
export function guardIsolatedHost(root, entry) {
 try {
  const temp = fs.realpathSync(tmpdir()), rel = relative(temp,root);
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || rel.includes('/') || !rel.startsWith('workbench-isolated-host-') || !plain(root)) return false;
  const manifest = join(root,marker); if (!plain(manifest,true)) return false;
  const m = JSON.parse(boundedRead(manifest, 32 * 1024).toString('utf8'));
  if (!same(m,{schema:1,tool:'workbench-isolated-host',pkg:source.pkg,version:source.version,sourceSha256:source.sha256,members:source.members})) return false;
  if (entry.pkg !== source.pkg || entry.version !== source.version || !entry.file || !Array.isArray(entry.files) || !entry.files.length || entry.files.length > Object.keys(source.members).length || new Set(entry.files).size !== entry.files.length || !entry.hashes) return false;
  const dir = join(root,'node_modules',source.pkg);
  for (const p of [join(root,'node_modules'),join(root,'node_modules/@deepseek-ai'),dir]) if (!plain(p)) return false;
  for (const name of ['.workbench-patches-backups', '.workbench-patches-lock']) { const p = join(dir,name); if (fs.existsSync(p) && !plain(p)) return false; }
  if (entry.files.some(p => !Object.hasOwn(source.members,p) || entry.hashes[p]?.sha256 !== source.members[p] || !/^[a-f0-9]{64}$/.test(entry.hashes[p]?.patchedSha256 ?? '') || entry.hashes[p].patchedSha256 === source.members[p])) return false;
  for (const [file,hash] of Object.entries(source.members)) {
   const dest = join(dir,file); let folder = dirname(dest);
   while (folder !== dir) { if (!plain(folder)) return false; folder = dirname(folder); }
   if (!plain(dest,true)) return false;
   const current = digest(boundedRead(dest, 2 * 1024 * 1024)), spec = entry.files.includes(file) ? entry.hashes[file] : undefined;
   if (current !== hash && (!spec || current !== spec.patchedSha256)) return false;
  }
  const pkg = JSON.parse(boundedRead(join(dir,'package.json'), 32 * 1024).toString('utf8'));
  return pkg.name === source.pkg && pkg.version === source.version;
 } catch { return false; }
}
