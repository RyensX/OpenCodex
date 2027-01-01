// 所有已连接实例都确认安装后才显示已生效。
function statusKey(enabled, connected, states) {
  if (!enabled) return 'off';
  if (!connected) return 'waiting';
  if (states.size !== connected) return 'checking';
  const active = [...states.values()].filter(Boolean).length;
  if (active === connected) return 'active';
  return active ? 'partial' : 'unavailable';
}

export function firewallSettings({ label, element, t, currentSettings }, id, states) {
  const line = element('span');
  line.style.display = 'block';
  line.style.marginTop = '5px';
  const status = element('span'), total = element('span');
  line.append(status, total);
  label.append(line);
  return {
    render({ config, summary }) {
      const key = statusKey(currentSettings().enhancements[id], summary.connectedInstances, states);
      const warning = key === 'partial' || key === 'unavailable';
      status.style.color = key === 'active' ? 'var(--accent-text)' :
        warning ? 'light-dark(#985000, #ffc377)' : '';
      status.textContent = t('enhancements.privacyFirewall.' + key);
      const count = config.counters === null
        ? t('enhancements.privacyFirewall.countUnavailable')
        : t('enhancements.privacyFirewall.count', { count: config.counters[id] ?? 0 });
      total.textContent = ' · ' + count;
    }
  };
}
