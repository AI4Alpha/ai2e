// Run one generation in a worker thread with a time limit and a heap cap; the Host process only waits.
import { Worker } from 'node:worker_threads';

export const DEFAULT_TIMEOUT_MS = 180000;

export class GenerateError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * @param {{ path: string, title: string, python?: string|null, limits?: object }} input
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] - aborting terminates the worker
 */
export function runInWorker(input, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const signal = options.signal;
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      reject(new GenerateError('generate/aborted', '生成已中止'));
      return;
    }
    let settled = false;
    const onAbort = () => finish(reject, new GenerateError('generate/aborted', '生成已中止'));
    const worker = new Worker(new URL('./worker.js', import.meta.url), { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(value);
      worker.terminate().catch(() => {});
    };
    const timer = setTimeout(() => finish(reject, new GenerateError('generate/timeout', '生成超时（超过 ' + Math.round(timeoutMs / 1000) + ' 秒）')), timeoutMs);
    worker.once('message', (msg) => {
      if (msg && msg.ok) finish(resolve, msg.result);
      else finish(reject, new GenerateError((msg && msg.error && msg.error.code) || 'generate/failed', (msg && msg.error && msg.error.message) || '生成失败'));
    });
    worker.once('error', (error) => finish(reject, new GenerateError('generate/crashed', String((error && error.message) || error).slice(0, 300))));
    worker.once('exit', (code) => finish(reject, new GenerateError('generate/crashed', '生成进程意外退出（' + code + '）')));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}
