// Remote 调用封装：统一成 {ok:true, value} / {ok:false, error:{code, message, details}}。
// 网关会把方法返回值包一层 {ok, value}；Host 方法本身也返回 {ok, value|error}，所以这里最多拆两层。
const { METHODS, NO_INPUT } = require('./contract');

function isEnvelope(value) {
  return value !== null && typeof value === 'object' && typeof value.ok === 'boolean' && ('value' in value || 'error' in value);
}

function normalizeError(error) {
  if (!error || typeof error !== 'object') return { code: 'UNKNOWN', message: String(error || ''), details: {} };
  return {
    code: typeof error.code === 'string' && error.code ? error.code : 'UNKNOWN',
    message: typeof error.message === 'string' ? error.message : '',
    details: error.details && typeof error.details === 'object' ? error.details : {},
  };
}

function unwrap(outcome) {
  let current = outcome;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!isEnvelope(current)) return { ok: true, value: current };
    if (current.ok !== true) return { ok: false, error: normalizeError(current.error) };
    if (!isEnvelope(current.value)) return { ok: true, value: current.value };
    current = current.value;
  }
  return { ok: true, value: current };
}

// remote：ctx.get('remote.review') 或 mock。返回 { method(input) → Promise<Outcome> }。
function createApi(remote) {
  const api = {};
  for (const method of METHODS) {
    api[method] = async (input) => {
      if (!remote || typeof remote[method] !== 'function') {
        return { ok: false, error: { code: 'UNAVAILABLE', message: method, details: {} } };
      }
      try {
        const outcome = NO_INPUT[method] ? await remote[method]() : await remote[method](input || {});
        return unwrap(outcome);
      } catch (cause) {
        return { ok: false, error: { code: (cause && cause.code) || 'TRANSPORT', message: cause && cause.message ? cause.message : String(cause), details: {} } };
      }
    };
  }
  return api;
}

module.exports = { createApi, unwrap };
