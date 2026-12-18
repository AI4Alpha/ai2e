// 表单字段的前端格式检查（纯函数）。规则：
//   { type: 'integer'|'number'|'enum'|'timestamp'|'url'|'text', required?, min?, max?, options?, protocols?, maxLength?, pattern? }
//   pattern 是 RegExp，只对文本类型生效，不匹配时报 format。
// validateField(value, rule) 返回 null（通过）或 { code, params }；validateMessage(error, lang) 给出短提示。
// 输入按控件原样传入（字符串或数字）；空值只有 required 时才报错。
const MESSAGES = {
  zh: { required: '必填', integer: '应为整数', number: '应为数字', min: '不能小于 {min}', max: '不能大于 {max}', enum: '不在可选值内', timestamp: '不是有效的时间', url: '不是有效的网址', protocol: '网址须以 {protocols} 开头', maxLength: '不能超过 {maxLength} 个字符', format: '格式不正确' },
  en: { required: 'Required', integer: 'Must be a whole number', number: 'Must be a number', min: 'Must be at least {min}', max: 'Must be at most {max}', enum: 'Not one of the allowed values', timestamp: 'Not a valid time', url: 'Not a valid URL', protocol: 'URL must start with {protocols}', maxLength: 'Must be at most {maxLength} characters', format: 'Invalid format' },
};
const fail = (code, params) => ({ code, params: params || {} });
const isEmpty = (value) => value === undefined || value === null || (typeof value === 'string' && value.trim() === '');
export function validateField(value, rule) {
  const r = rule || {};
  if (isEmpty(value)) return r.required ? fail('required') : null;
  if (r.type === 'integer' || r.type === 'number') {
    const text = typeof value === 'number' ? String(value) : String(value).trim();
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(text) || !Number.isFinite(Number(text))) return fail(r.type);
    const n = Number(text);
    if (r.type === 'integer' && !Number.isSafeInteger(n)) return fail('integer');
    if (typeof r.min === 'number' && n < r.min) return fail('min', { min: r.min });
    if (typeof r.max === 'number' && n > r.max) return fail('max', { max: r.max });
    return null;
  }
  if (r.type === 'enum') {
    const options = (r.options || []).map((o) => (o && typeof o === 'object' ? o.value : o));
    return options.some((o) => o === value || String(o) === String(value)) ? null : fail('enum');
  }
  if (r.type === 'timestamp') {
    const text = String(value).trim();
    const ms = /^\d{10}$/.test(text) ? Number(text) * 1000 : /^\d{13}$/.test(text) ? Number(text) : /^\d{4}-\d{2}-\d{2}/.test(text) ? Date.parse(text) : NaN;
    if (!Number.isFinite(ms)) return fail('timestamp');
    if (typeof r.min === 'number' && ms < r.min) return fail('min', { min: r.min });
    if (typeof r.max === 'number' && ms > r.max) return fail('max', { max: r.max });
    return null;
  }
  if (r.type === 'url') {
    const text = String(value).trim();
    const m = /^([a-z][a-z0-9+.-]*):\/\/[^\s/?#]+[^\s]*$/i.exec(text);
    if (!m) return fail('url');
    const protocols = r.protocols || ['http', 'https'];
    if (!protocols.includes(m[1].toLowerCase())) return fail('protocol', { protocols: protocols.map((p) => p + '://').join(' / ') });
    return null;
  }
  if (typeof r.maxLength === 'number' && String(value).length > r.maxLength) return fail('maxLength', { maxLength: r.maxLength });
  if (r.pattern instanceof RegExp && !r.pattern.test(String(value))) return fail('format');
  return null;
}
export function validateMessage(error, lang) {
  if (!error) return '';
  const table = MESSAGES[String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh'];
  return String(table[error.code] || error.code).replace(/\{(\w+)\}/g, (_, k) => (error.params && error.params[k] !== undefined ? String(error.params[k]) : ''));
}
export function validateAll(values, rules) {
  const errors = {};
  for (const key of Object.keys(rules || {})) { const e = validateField(values ? values[key] : undefined, rules[key]); if (e) errors[key] = e; }
  return errors;
}
