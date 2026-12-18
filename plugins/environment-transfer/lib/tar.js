// 最小 ustar 读写（gzip 外壳用 Node 内置 zlib）。只产生/只接受普通文件条目；
// 长路径与超大文件用 PAX 扩展头（path/size）。读取时拒绝链接、设备文件、GNU 长名等其他类型，
// 由调用方校验成员路径。无第三方依赖。
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { once } from 'node:events'
import zlib from 'node:zlib'

const BLOCK = 512
const ZERO = Buffer.alloc(BLOCK)
const MAX_OCTAL_SIZE = 0o77777777777 // 8 GiB - 1
const READ_CHUNK = 1 << 20

export class TarError extends Error {
  constructor(message, code = 'invalid-archive') {
    super(message)
    this.code = code
  }
}

function octal(value, width) {
  const s = Math.floor(value).toString(8)
  if (s.length > width - 1) throw new TarError('数值超出 tar 头字段宽度', 'internal')
  return s.padStart(width - 1, '0') + '\0'
}

function header({ name, size, mtime, type = '0', mode = 0o644 }) {
  const buf = Buffer.alloc(BLOCK)
  buf.write(name, 0, 100, 'utf8')
  buf.write(octal(mode, 8), 100, 8, 'ascii')
  buf.write(octal(0, 8), 108, 8, 'ascii')
  buf.write(octal(0, 8), 116, 8, 'ascii')
  buf.write(octal(size, 12), 124, 12, 'ascii')
  buf.write(octal(mtime, 12), 136, 12, 'ascii')
  buf.fill(0x20, 148, 156)
  buf.write(type, 156, 1, 'ascii')
  buf.write('ustar\0', 257, 6, 'ascii')
  buf.write('00', 263, 2, 'ascii')
  let sum = 0
  for (const b of buf) sum += b
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii')
  return buf
}

function paxRecord(key, value) {
  const body = ' ' + key + '=' + value + '\n'
  let len = Buffer.byteLength(body) + 1
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body)
  return String(len) + body
}

const pad = (size) => (size % BLOCK === 0 ? 0 : BLOCK - (size % BLOCK))

/** 写一个 tar.gz：先写到 `<file>.partial`，成功后改名。 */
export class TarGzWriter {
  constructor(file, { level = 6 } = {}) {
    this.file = file
    this.partial = file + '.partial'
    this.out = fs.createWriteStream(this.partial, { flags: 'wx', mode: 0o600 })
    this.gzip = zlib.createGzip({ level })
    this.gzip.pipe(this.out)
    this.names = new Set()
    this.bytes = 0
    this.failed = null
    this.gzip.on('error', (e) => { this.failed ??= e })
    this.out.on('error', (e) => { this.failed ??= e })
  }

  async #write(buf) {
    if (this.failed) throw this.failed
    if (!this.gzip.write(buf)) await once(this.gzip, 'drain')
  }

  async #header(name, size, mtime, mode) {
    if (this.names.has(name)) throw new TarError('重复的成员：' + name, 'internal')
    this.names.add(name)
    const nameBytes = Buffer.byteLength(name)
    const needPax = nameBytes > 100 || size > MAX_OCTAL_SIZE || /[^\x20-\x7e]/.test(name)
    if (needPax) {
      const pax = Buffer.from((nameBytes > 100 || /[^\x20-\x7e]/.test(name) ? paxRecord('path', name) : '') + (size > MAX_OCTAL_SIZE ? paxRecord('size', String(size)) : ''), 'utf8')
      await this.#write(header({ name: 'PaxHeader', size: pax.length, mtime, type: 'x' }))
      await this.#write(pax)
      if (pad(pax.length)) await this.#write(Buffer.alloc(pad(pax.length)))
    }
    const shortName = needPax ? Buffer.from(name).subarray(0, 100).toString('utf8').replace(/\uFFFD+$/, '') : name
    await this.#write(header({ name: shortName, size: Math.min(size, MAX_OCTAL_SIZE), mtime, mode }))
  }

  /** 写入一段内存数据。返回 {size, sha256}。 */
  async addBuffer(name, data, { mtime = Date.now() / 1000, mode = 0o644 } = {}) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data)
    await this.#header(name, buf.length, mtime, mode)
    await this.#write(buf)
    if (pad(buf.length)) await this.#write(Buffer.alloc(pad(buf.length)))
    this.bytes += buf.length
    return { size: buf.length, sha256: createHash('sha256').update(buf).digest('hex') }
  }

  /**
   * 写入一个磁盘文件。小文件先整体读入保证一致；大文件按打开时的大小精确读取，
   * 导出期间文件变短则失败（tar 头已写出，无法跳过）。
   */
  async addFile(name, path, { smallLimit = 32 << 20 } = {}) {
    const fh = await fs.promises.open(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
    try {
      const st = await fh.stat()
      if (!st.isFile()) throw new TarError('不是普通文件：' + path, 'source-changed')
      const mtime = Math.floor(st.mtimeMs / 1000)
      // 只保留可执行位，其余权限由导入方决定。
      const mode = st.mode & 0o111 ? 0o755 : 0o644
      if (st.size <= smallLimit) {
        const buf = await fh.readFile()
        return { ...(await this.addBuffer(name, buf, { mtime, mode })), ...(mode === 0o755 ? { exec: true } : {}) }
      }
      await this.#header(name, st.size, mtime, mode)
      const hash = createHash('sha256')
      const chunk = Buffer.alloc(READ_CHUNK)
      let left = st.size
      let pos = 0
      while (left > 0) {
        const { bytesRead } = await fh.read(chunk, 0, Math.min(READ_CHUNK, left), pos)
        if (bytesRead === 0) throw new TarError('文件在导出过程中变短：' + path, 'source-changed')
        const part = Buffer.from(chunk.subarray(0, bytesRead))
        hash.update(part)
        await this.#write(part)
        left -= bytesRead
        pos += bytesRead
      }
      if (pad(st.size)) await this.#write(Buffer.alloc(pad(st.size)))
      this.bytes += st.size
      return { size: st.size, sha256: hash.digest('hex'), ...(mode === 0o755 ? { exec: true } : {}) }
    } finally {
      await fh.close()
    }
  }

  /** 写结束块并改名为最终文件名。 */
  async finish() {
    await this.#write(Buffer.alloc(BLOCK * 2))
    this.gzip.end()
    await once(this.out, 'close')
    if (this.failed) throw this.failed
    await fs.promises.rename(this.partial, this.file)
  }

  async abort() {
    this.gzip.destroy()
    this.out.destroy()
    await fs.promises.rm(this.partial, { force: true })
  }
}

function readString(buf, start, len) {
  const end = buf.indexOf(0, start)
  return buf.toString('utf8', start, end >= 0 && end < start + len ? end : start + len)
}

function readOctal(buf, start, len) {
  const s = readString(buf, start, len).trim()
  if (s === '') return 0
  if (!/^[0-7]+$/.test(s)) throw new TarError('tar 头中的数值无效')
  return parseInt(s, 8)
}

function checksumOk(buf) {
  const stored = readOctal(buf, 148, 8)
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : buf[i]
  return sum === stored
}

function parsePax(buf) {
  const out = {}
  let i = 0
  while (i < buf.length) {
    const sp = buf.indexOf(0x20, i)
    if (sp < 0) throw new TarError('PAX 扩展头无效')
    const len = parseInt(buf.toString('ascii', i, sp), 10)
    if (!Number.isSafeInteger(len) || len <= sp - i || i + len > buf.length) throw new TarError('PAX 扩展头无效')
    const rec = buf.toString('utf8', sp + 1, i + len - 1)
    const eq = rec.indexOf('=')
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1)
    i += len
  }
  return out
}

/**
 * 流式读取 tar.gz。onEntry({name, size}) 返回 {write(buf), end()}（可为异步）或 null 跳过。
 * limits: maxBytes 解压后总字节上限，maxEntries 成员数上限，maxPax 单个扩展头上限。
 * 只接受普通文件（'0'/'\0'）、目录（'5'，忽略）与 PAX（'x'/'g'）；其他类型直接拒绝。
 */
export async function readTarGz(file, onEntry, { maxBytes = 64 * 2 ** 30, maxEntries = 2_000_000, maxPax = 64 * 1024, signal } = {}) {
  const input = fs.createReadStream(file)
  const gunzip = zlib.createGunzip()
  input.pipe(gunzip)
  let buf = Buffer.alloc(0)
  let total = 0
  let entries = 0
  let state = 'header' // header | data | pad | pax | end
  let cur = null
  let sink = null
  let left = 0
  let padLeft = 0
  let paxBuf = null
  let pax = {}
  let ended = false
  try {
    for await (const chunk of gunzip) {
      signal?.throwIfAborted()
      total += chunk.length
      if (total > maxBytes) throw new TarError('解压后大小超过上限', 'too-large')
      if (ended) continue
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      while (buf.length) {
        if (state === 'header') {
          if (buf.length < BLOCK) break
          const h = buf.subarray(0, BLOCK)
          buf = buf.subarray(BLOCK)
          if (h.equals(ZERO)) { ended = true; buf = Buffer.alloc(0); break }
          if (!checksumOk(h)) throw new TarError('tar 头校验和错误')
          const type = String.fromCharCode(h[156] || 0x30)
          let size = readOctal(h, 124, 12)
          const magic = h.toString('ascii', 257, 262)
          let name = readString(h, 0, 100)
          if (magic === 'ustar') {
            const prefix = readString(h, 345, 155)
            if (prefix) name = prefix + '/' + name
          }
          if (type === 'x' || type === 'g') {
            if (size > maxPax) throw new TarError('PAX 扩展头过大')
            paxBuf = { type, chunks: [], left: size }
            padLeft = pad(size)
            state = 'pax'
            if (size === 0) { state = padLeft ? 'pad' : 'header'; if (type === 'x') pax = {} }
            continue
          }
          if (pax.size !== undefined) {
            if (!/^\d+$/.test(pax.size)) throw new TarError('PAX size 无效')
            size = Number(pax.size)
          }
          if (pax.path !== undefined) name = pax.path
          pax = {}
          if (type === '5') {
            if (size !== 0) throw new TarError('目录条目不应有数据')
            state = 'header'
            continue
          }
          if (type !== '0' && type !== '\0') throw new TarError('不支持的成员类型（链接或设备文件）：' + name, 'unsafe-entry')
          if (++entries > maxEntries) throw new TarError('成员数量超过上限', 'too-large')
          cur = { name, size }
          sink = await onEntry(cur)
          left = size
          padLeft = pad(size)
          state = left > 0 ? 'data' : padLeft ? 'pad' : 'header'
          if (left === 0 && sink) { await sink.end(); sink = null }
        } else if (state === 'pax') {
          const take = Math.min(paxBuf.left, buf.length)
          paxBuf.chunks.push(buf.subarray(0, take))
          paxBuf.left -= take
          buf = buf.subarray(take)
          if (paxBuf.left === 0) {
            const parsed = parsePax(Buffer.concat(paxBuf.chunks))
            if (paxBuf.type === 'x') pax = parsed
            paxBuf = null
            state = padLeft ? 'pad' : 'header'
          }
        } else if (state === 'data') {
          const take = Math.min(left, buf.length)
          if (sink) await sink.write(Buffer.from(buf.subarray(0, take)))
          left -= take
          buf = buf.subarray(take)
          if (left === 0) {
            if (sink) await sink.end()
            sink = null
            state = padLeft ? 'pad' : 'header'
          }
        } else if (state === 'pad') {
          const take = Math.min(padLeft, buf.length)
          padLeft -= take
          buf = buf.subarray(take)
          if (padLeft === 0) state = 'header'
        }
      }
    }
    if (!ended) throw new TarError('压缩包不完整（缺少结束块）')
    return { entries, bytes: total }
  } catch (error) {
    if (sink?.abort) await sink.abort().catch(() => {})
    if (error?.code === 'Z_DATA_ERROR' || error?.code === 'Z_BUF_ERROR' || error?.errno === -3) throw new TarError('不是有效的 gzip 压缩包')
    throw error
  } finally {
    input.destroy()
    gunzip.destroy()
  }
}
