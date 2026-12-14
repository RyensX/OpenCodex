import { $, element } from './dom.js';
import { icon } from './icons.js';
import { invoke } from './api.js';
import { state, busy, dirty, savedEnhancements } from './state.js';
import { locale, t } from './i18n.js';
import features from 'enhancements:settings';
import { descriptions } from './messages.js';

// 草稿与保存队列由设置面板独立持有，保持原有合并和提交时机。
export function createSettings({ act, render, notice, enhancements }) {
  const language = $('language');
  language.onchange = () => act('save', { language: language.value });
  const dynamicDetails = new Map();
  $('network-form').onsubmit = async (event) => {
    event.preventDefault();
    if (await act('save', { port: Number($('port').value) })) {
      dirty.delete('settings');
      notice(t('launcher.settings.networkSaved'));
    }
  };
  let saveTimer,
    savingEnhancements = false,
    pendingSettings;

  // 同时只发送一次写入；请求期间的编辑合并到下一份快照。
  async function flushEnhancements() {
    clearTimeout(saveTimer);
    if (savingEnhancements || !pendingSettings) return;
    savingEnhancements = true;
    try {
      while (pendingSettings) {
        const settings = pendingSettings;
        pendingSettings = null;
        try {
          const result = await invoke('action', { action: 'save', payload: { settings } });
          savedEnhancements();
          if (!pendingSettings) dirty.delete('enhancements');
          render(result);
        } catch (error) {
          pendingSettings ??= settings;
          notice(String(error), true);
          break;
        }
      }
    } finally {
      savingEnhancements = false;
    }
  }

  let draftSettings;
  const currentSettings = () => dirty.has('enhancements') ? draftSettings : state.config.settings;
  function queueSettings(settings, immediate) {
    dirty.add('enhancements');
    pendingSettings = draftSettings = settings;
    clearTimeout(saveTimer);
    if (immediate) void flushEnhancements();
    else saveTimer = setTimeout(flushEnhancements, 350);
  }

  // 自定义面板可提供自己的开关，普通开关由公共页面创建。
  const panels = [];
  const context = {
    $, element, icon, t, locale, invoke, notice, currentSettings, queueSettings,
    snapshot: () => state
  };
  for (const { id, icon: symbol } of features) {
    const plugin = enhancements.settingsFor(id);
    if (plugin?.customPanel) {
      panels.push(plugin.mountSettings(context));
      continue;
    }
    const row = element('div', 'feature-row'),
      graphic = element('span', 'feature-icon'),
      label = element('label', 'feature-copy');
    graphic.append(icon(symbol));
    label.htmlFor = 'feature-' + id;
    const heading = element('strong'),
      detail = element('span');
    heading.dataset.i18n = `enhancements.${id}.title`;
    if (descriptions.has(id)) dynamicDetails.set(detail, descriptions.get(id));
    else detail.dataset.i18n = `enhancements.${id}.description`;
    label.append(heading, detail);
    const toggle = element('input', 'switch');
    toggle.type = 'checkbox';
    toggle.id = 'feature-' + id;
    toggle.setAttribute('data-i18n-aria-label', heading.dataset.i18n);
    toggle.setAttribute('role', 'switch');
    row.append(graphic, label, toggle);
    if (plugin?.mountSettings) {
      panels.push(plugin.mountSettings({ ...context, row, label, toggle }));
    }
    $('features').append(row);
  }
  $('enhancements').addEventListener('input', (event) => {
    const field = event.target;
    if (!state || !field.matches('input, select')) return;
    const separator = field.id.indexOf('-');
    const group = field.id.slice(0, separator), key = field.id.slice(separator + 1);
    const settings = structuredClone(currentSettings());
    if (group === 'feature') settings.enhancements[key] = field.checked;
    else if (!panels.some(panel => panel.input?.(field, group, key, settings))) return;
    queueSettings(settings, field.matches('select, [type="checkbox"]'));
  });
  // 离开输入框时立即提交最后一次输入，不等延迟计时器。
  $('enhancements').addEventListener('change', flushEnhancements);
  $('network-form').addEventListener('input', () => dirty.add('settings'));
  return {
    show() {
      for (const panel of panels) panel.show?.();
    },
    render(snapshot) {
      const { config } = snapshot;
      language.disabled = busy;
      if (!busy) language.value = config.language;
      // 动态说明跟随快照和当前语言变化。
      for (const [detail, describe] of dynamicDetails) {
        const text = describe(config, t);
        if (detail.textContent !== text) detail.textContent = text;
      }
      if (!dirty.has('settings')) {
        $('port').value = config.port;
      }
      const editing = dirty.has('enhancements');
      for (const panel of panels) panel.render?.(snapshot, editing);
      if (!editing) {
        for (const { id } of features) $('feature-' + id).checked = config.settings.enhancements[id];
      }
    }
  };
}
