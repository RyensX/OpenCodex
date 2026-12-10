const commonMessages = {
  'common.close': ['关闭', 'Close'],
  'common.cancel': ['取消', 'Cancel'],
  'common.remove': ['移除', 'Remove'],
  'common.removeNamed': ['移除 {name}', 'Remove {name}'],
  'common.unknown': ['未知', 'Unknown']
};

let activeLocale = 'zh-CN';
const listeners = new Set();
const localizedAttributes = ['aria-label', 'title', 'placeholder'];
const bindings = ['[data-i18n]', ...localizedAttributes.map(name => `[data-i18n-${name}]`)].join(',');

export const locale = () => activeLocale;

export function setLocale(value) {
  const next = value === 'zh-CN' ? 'zh-CN' : 'en';
  if (next === activeLocale) return;
  activeLocale = next;
  for (const listener of listeners) listener();
}

export function onLocaleChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function createI18n(messages) {
  const parameters = new WeakMap();
  function t(key, values) {
    const entries = Object.hasOwn(messages, key) ? messages[key] : commonMessages[key];
    const text = entries?.[activeLocale === 'zh-CN' ? 0 : 1] ?? key;
    return values ? text.replace(/\{(\w+)\}/g, (_, name) => values[name]) : text;
  }
  function setMessage(node, key, values) {
    // 控件保留语义键与参数，切换语言时只替换文案。
    node.dataset.i18n = key;
    parameters.set(node, values);
    node.textContent = t(key, values);
  }
  function localize(root) {
    for (const node of root.querySelectorAll(bindings)) {
      if (node.dataset.i18n) {
        const text = t(node.dataset.i18n, parameters.get(node));
        if (node.textContent !== text) node.textContent = text;
      }
      for (const attr of localizedAttributes) {
        const key = node.getAttribute('data-i18n-' + attr);
        if (key) node.setAttribute(attr, t(key));
      }
    }
  }
  return { t, localize, setMessage };
}
