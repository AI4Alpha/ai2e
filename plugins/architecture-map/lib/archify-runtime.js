// The bundled Archify runtime (runtime/archify-3.2.0-workbench.1.zip, MIT; see runtime/NOTICE.md and third_party/archify).
// The archive is checked against runtime/pin.cjs (archive sha256 and every file's sha256) and extracted once into the
// plugin data directory; an existing extraction is re-verified file by file before first use in each Host process.
// No package manager, network or global installation is involved.
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const require = createRequire(import.meta.url);
export const PIN = require('../runtime/pin.cjs');
export const ARCHIVE = join(dirname(fileURLToPath(import.meta.url)), '..', 'runtime', PIN.archive);
const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 24 * 1024 * 1024;

export class RuntimeError extends Error {
  constructor(message) {
    super(message);
    this.code = 'render/runtime';
  }
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** Entries of a zip archive (stored or deflated), bounded; only names listed in `allowed` are accepted. */
export function readZip(buffer, allowed) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new RuntimeError('Archify 运行时压缩包损坏');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = new Map();
  let total = 0;
  for (let n = 0; n < count; n += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new RuntimeError('Archify 运行时压缩包损坏');
    const method = buffer.readUInt16LE(offset + 10);
    const compressed = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen);
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (!allowed.has(name) || name.split('/').some((s) => s === '..' || s === '') || name.startsWith('/')) throw new RuntimeError('Archify 运行时包含未登记的文件：' + name.slice(0, 120));
    if (size > MAX_FILE_BYTES || (total += size) > MAX_TOTAL_BYTES) throw new RuntimeError('Archify 运行时超出大小限制');
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new RuntimeError('Archify 运行时压缩包损坏');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + compressed);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: MAX_FILE_BYTES });
    else throw new RuntimeError('Archify 运行时压缩方式不受支持');
    if (data.length !== size) throw new RuntimeError('Archify 运行时压缩包损坏');
    files.set(name, data);
  }
  return files;
}

async function verifyDirectory(dir, pin) {
  for (const [name, digest] of Object.entries(pin.files)) {
    let bytes;
    try {
      bytes = await readFile(join(dir, name));
    } catch {
      return false;
    }
    if (sha256(bytes) !== digest) return false;
  }
  return true;
}

/**
 * Ensure the verified runtime exists under `root` and return its directory (containing archify/).
 * @param {{ root: string, archive?: string, pin?: object }} options
 */
export async function ensureRuntime({ root, archive = ARCHIVE, pin = PIN }) {
  const dir = join(root, 'runtime', 'archify-' + pin.version);
  if (await verifyDirectory(dir, pin)) return dir;
  const bytes = await readFile(archive);
  if (bytes.length > MAX_ARCHIVE_BYTES || sha256(bytes) !== pin.sha256) throw new RuntimeError('Archify 运行时摘要不符，拒绝使用');
  const files = readZip(bytes, new Set(Object.keys(pin.files)));
  for (const [name, digest] of Object.entries(pin.files)) {
    if (!files.has(name) || sha256(files.get(name)) !== digest) throw new RuntimeError('Archify 运行时文件摘要不符：' + name);
  }
  const staging = dir + '.' + randomBytes(6).toString('hex') + '.tmp';
  try {
    for (const [name, data] of files) {
      await mkdir(dirname(join(staging, name)), { recursive: true });
      await writeFile(join(staging, name), data, { mode: 0o644 });
    }
    await rm(dir, { recursive: true, force: true });
    await rename(staging, dir);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
  if (!(await verifyDirectory(dir, pin))) throw new RuntimeError('Archify 运行时解压后校验失败');
  return dir;
}

/** One verification per process (and per root): later calls reuse the result; a failure is retried next time. */
export function createRuntime(options) {
  let ready = null;
  return {
    get() {
      if (!ready) ready = ensureRuntime(options).catch((error) => {
        ready = null;
        throw error;
      });
      return ready;
    },
  };
}
