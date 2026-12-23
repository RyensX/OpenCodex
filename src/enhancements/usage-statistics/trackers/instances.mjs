// 完整快照用于识别新增实例；托盘驻留期间只合并发生变化的运行状态。
export function trackInstances(emit, onceToday) {
  let previous;
  const running = new Set();
  const attached = new Map();

  function daily() {
    if (running.size >= 2) {
      onceToday('multi_instance_active', () => emit('multi_instance_active', 'desktop'));
    }
  }

  function updateRuntimes(runtimes) {
    if (!previous) return;
    for (const [key, runtime] of Object.entries(runtimes)) {
      if (runtime.running) running.add(key);
      else running.delete(key);

      // 完整快照与增量可能重复。启动时间变化也表示实例已重新启动。
      if (runtime.connection?.phase !== 'attached') {
        attached.delete(key);
      } else if (!attached.has(key) || attached.get(key) !== runtime.startedAt) {
        attached.set(key, runtime.startedAt);
        emit('instance_connected', 'desktop');
      }
    }
    daily();
  }

  function update(instances, runtimes) {
    const current = new Set(instances.map(instance => instance.id));
    if (previous) {
      for (const key of current) if (!previous.has(key)) emit('instance_created', 'desktop');
      for (const key of attached.keys()) if (!current.has(key)) attached.delete(key);
    }
    previous = current;
    running.clear();
    updateRuntimes(runtimes);
  }
  return { update, updateRuntimes, daily };
}
