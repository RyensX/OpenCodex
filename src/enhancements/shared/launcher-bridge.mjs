// 消息桥只处理请求关联和生命周期，插件名限定调用范围。
export function launcherBridge(scheduler, owner, embedded) {
  const waiting = new Map();
  function accept(id, reply) {
    const request = waiting.get(id);
    if (!request) return false;
    waiting.delete(id);
    scheduler.clear(request.timer);
    if (reply.error) request.reject(Error(reply.error));
    else request.resolve(reply.value);
    return true;
  }
  return {
    forPlugin(plugin) {
      return {
        async invoke(method, payload) {
          if (embedded) return embedded.dispatch({ plugin, method, payload }, owner);
          const id = crypto.randomUUID();
          return new Promise((resolve, reject) => {
            const timer = scheduler.setTimeout(() => accept(id, { error: 'Launcher timeout' }), 5000);
            waiting.set(id, { resolve, reject, timer });
            globalThis.__ocLauncher(JSON.stringify({ plugin, method, payload, id }));
          });
        },
        notify(method, payload) {
          if (embedded) return embedded.dispatch({ plugin, method, payload }, owner);
          globalThis.__ocLauncher(JSON.stringify({ plugin, method, payload }));
        }
      };
    },
    accept,
    dispose() {
      for (const id of waiting.keys()) accept(id, { error: 'Launcher disconnected' });
      embedded?.disconnect(owner);
    }
  };
}
