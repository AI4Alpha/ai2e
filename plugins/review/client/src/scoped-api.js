// 会话标签（Linear A4A-2179）的 Remote 调用：每个调用带 scopeSessionId，由 Host 解析会话所属工作区并只返回该工作区的数据。
// close() 后（标签卸载或切到别的会话）在途和迟到的结果一律变成 STALE 失败，不会进入下一个会话的视图。纯模块，Node 可直接测试。
const { METHODS, NO_INPUT } = require('./contract');

const STALE = { ok: false, error: { code: 'STALE', message: '', details: {} } };

function createScopedApi(api, sessionId) {
  if (!api || typeof sessionId !== 'string' || !sessionId) throw new TypeError('createScopedApi(api, sessionId)');
  let closed = false;
  const scoped = {};
  for (const method of METHODS) {
    scoped[method] = async (input) => {
      if (closed) return STALE;
      // 无参数方法（全局待审数）不带作用域，标签内不提供，避免显示其他工作区的计数。
      if (NO_INPUT[method]) return { ok: false, error: { code: 'UNAVAILABLE', message: method, details: {} } };
      const outcome = await api[method](Object.assign({}, input || {}, { scopeSessionId: sessionId }));
      return closed ? STALE : outcome;
    };
  }
  Object.defineProperty(scoped, 'close', { value: () => { closed = true; } });
  Object.defineProperty(scoped, 'closed', { value: () => closed });
  return scoped;
}

module.exports = { createScopedApi, STALE };
