// 只比较已保存的开关值，首次快照建立基线并排除统计插件自身。
export function trackEnhancements(id, emit, onceToday) {
  let previous;

  function daily() {
    for (const [key, enabled] of Object.entries(previous ?? {})) {
      if (key === id || !enabled) continue;
      onceToday('enhancement_active.' + key, () =>
        emit('enhancement_active', 'desktop', { enhancement_id: key }));
    }
  }

  function update(settings) {
    if (previous) {
      for (const [key, enabled] of Object.entries(settings)) {
        if (key === id || !Object.hasOwn(previous, key) || previous[key] === enabled) continue;
        const event = enabled ? 'enhancement_enabled' : 'enhancement_disabled';
        emit(event, 'desktop', { enhancement_id: key });
      }
    }
    previous = { ...settings };
    daily();
  }
  return { update, daily };
}
