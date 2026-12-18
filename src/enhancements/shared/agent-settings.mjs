// 两个插件各自保存选择，旧配置缺少字段时默认合并。
export function agentSettings({ row, toggle, element }, id) {
  const key = id + 'IncludeSubagents';
  Object.assign(row.style, {
    display: 'grid', gridTemplateColumns: id === 'tokenUsage' ? 'auto minmax(0, 1fr) auto auto' : 'auto minmax(0, 1fr) auto',
    rowGap: '8px'
  });
  toggle.style.gridColumn = '-2';
  const label = element('label', 'check');
  Object.assign(label.style, { gridColumn: '2', marginTop: '0', justifySelf: 'start' });
  const checkbox = element('input');
  checkbox.type = 'checkbox';
  checkbox.id = id + '-includeSubagents';
  const text = element('span');
  text.dataset.i18n = 'enhancements.' + id + '.includeSubagents';
  label.append(checkbox, text);
  row.append(label);
  return {
    input(field, group, name, settings) {
      if (field !== checkbox) return false;
      settings[key] = checkbox.checked;
      return true;
    },
    render({ config }, editing) {
      if (!editing) checkbox.checked = config.settings[key] ?? true;
      checkbox.disabled = !(editing ? toggle.checked : config.settings.enhancements[id]);
    }
  };
}
