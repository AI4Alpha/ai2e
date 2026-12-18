// Deterministic JSON equality; object key order does not imply a visible change.
function signature(value) {
  if (Array.isArray(value)) return '[' + value.map(signature).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + signature(value[k])).join(',') + '}';
  return JSON.stringify(value);
}
module.exports = { signature };
