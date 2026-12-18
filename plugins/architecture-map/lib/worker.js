// Worker-thread entry: runs one generation off the Host's event loop and posts the result or a coded error.
import { parentPort, workerData } from 'node:worker_threads';
import { generate } from './generate.js';

try {
  const result = await generate(workerData);
  parentPort.postMessage({ ok: true, result });
} catch (error) {
  parentPort.postMessage({ ok: false, error: { code: (error && error.code) || 'generate/failed', message: String((error && error.message) || error).slice(0, 300) } });
}
