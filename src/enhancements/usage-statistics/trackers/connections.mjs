// 只统计各实例连接数的增量，单次推送可以包含多个新连接。
export function trackConnections(emit) {
  const counts = new Map();
  return runtimes => {
    for (const [id, runtime] of Object.entries(runtimes)) {
      const previous = counts.get(id) ?? 0;
      counts.set(id, runtime.clients);
      for (let i = previous; i < runtime.clients; i++) emit('web_connected', 'web');
    }
  };
}
