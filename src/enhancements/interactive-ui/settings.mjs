import { changeTriggerMode, htmlWritesEnabled, triggerMode } from './mode.mjs';

// 触发策略走启动器统一的设置草稿和自动保存队列。
export function triggerSettings({ row, toggle, element, label: description }) {
  // 图标和总开关与首行的标题、说明垂直居中，附属控件单独占用第二行。
  Object.assign(row.style, { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', rowGap: '10px' });
  toggle.style.gridColumn = '3';
  const controls = element('div', 'feature-copy');
  Object.assign(controls.style, { gridColumn: '2', display: 'grid', justifyItems: 'start', gap: '12px' });
  const select = element('select');
  select.id = 'interactiveUI-mode';
  select.setAttribute('data-i18n-aria-label', 'enhancements.interactiveUI.mode');
  Object.assign(select.style, { width: '112px', marginTop: '0' });
  for (const mode of ['off', 'smart', 'proactive']) {
    const option = element('option');
    option.value = mode;
    option.dataset.i18n = 'enhancements.interactiveUI.' + mode;
    select.append(option);
  }
  // 授权选项独立保存，切换总开关时保留原有选择。
  const permission = element('label', 'check');
  permission.style.marginTop = '0';
  const allowHTML = element('input');
  allowHTML.type = 'checkbox';
  allowHTML.id = 'interactiveUI-allowHTML';
  const text = element('span');
  text.dataset.i18n = 'enhancements.interactiveUI.allowHTML';
  permission.append(allowHTML, text);
  controls.append(select, permission);
  row.append(controls);
  return {
    input(field, group, key, settings) {
      if (field === select) changeTriggerMode(settings, select.value);
      else if (field === allowHTML) settings.interactiveUIAllowHTML = allowHTML.checked;
      else return false;
      return true;
    },
    render({ config }, editing) {
      if (!editing) {
        select.value = triggerMode(config.settings);
        allowHTML.checked = htmlWritesEnabled(config.settings);
      }
      select.disabled = !(editing ? toggle.checked : config.settings.enhancements.interactiveUI);
      allowHTML.disabled = select.disabled;
    }
  };
}
