// Compare-before-restore: never overwrite a newer React/user write.
export function createDomJournal() {
  const records = new Map();
  function write(el, key, value) {
    let fields = records.get(el); if (!fields) { fields = new Map(); records.set(el, fields); }
    const current = el.getAttribute(key), prior = fields.get(key);
    if (!prior || current !== prior.last) fields.set(key, { before: current, last: value });
    else prior.last = value;
    if (current === value) return;
    if (value === null) el.removeAttribute(key); else el.setAttribute(key, value);
  }
  function writeStyle(el, key, value) {
    let fields = records.get(el); if (!fields) { fields = new Map(); records.set(el, fields); }
    const field = 'style:' + key, current = el.style.getPropertyValue(key), prior = fields.get(field);
    if (!prior || current !== prior.last) fields.set(field, { before: current, last: value, priority: el.style.getPropertyPriority(key) }); else prior.last = value;
    if (current !== value) el.style.setProperty(key, value);
  }
  function restore(el) {
    const fields = records.get(el); if (!fields) return;
    for (const [key, { before, last, priority }] of fields) {
      if (key.startsWith('style:')) { const property = key.slice(6); if (el.style.getPropertyValue(property) === last) { if (!before) el.style.removeProperty(property); else el.style.setProperty(property, before, priority); } }
      else if (el.getAttribute(key) === last) { if (before === null) el.removeAttribute(key); else el.setAttribute(key, before); }
    }
    records.delete(el);
  }
  return { write, writeStyle, restore, elements: () => [...records.keys()], dispose() { for (const el of [...records.keys()]) restore(el); } };
}
