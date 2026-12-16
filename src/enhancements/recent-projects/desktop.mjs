import { orderKey, preferencesKey, sortKey } from './ranking.mjs';

// 复用附着时已发现的对象。只保留侧栏需要的信号、查询缓存和会话目录。
export function desktopSidebar(objects, remember) {
  const keys = [orderKey, sortKey, preferencesKey];
  const signals = new Map();
  const clients = new Set();
  let catalog;
  for (const object of objects) {
    if (Object.hasOwn(object, 'key')) {
      const key = Object.getOwnPropertyDescriptor(object, 'key').value;
      if (keys.includes(key)) {
        // 用状态键和读写订阅能力识别信号，不绑定包装字段名。
        const signal = Object.values(Object.getOwnPropertyDescriptors(object))
          .map((field) => field.value)
          .find(
            (value) =>
              typeof value?.get === 'function' &&
              typeof value.set === 'function' &&
              typeof value.subscribe === 'function'
          );
        if (signal) signals.set(key, signal);
      }
    }
    if (Object.hasOwn(object, 'queryClient')) {
      const client = Object.getOwnPropertyDescriptor(object, 'queryClient').value;
      if (typeof client?.getQueryCache === 'function') clients.add(client);
    }
    // 模块发现路径提供目录信号，跟随最新值，沿用已有的订阅生命周期。
    if (Object.hasOwn(object, 'catalogReader')) {
      const reader = object.catalogReader;
      catalog = { catalogReader: reader, get current() {
        const current = reader.get();
        return { reader, keys: current.keys, read: key => current.read(key) };
      } };
    }
    if (Object.hasOwn(object, 'current')) {
      const value = Object.getOwnPropertyDescriptor(object, 'current').value;
      if (
        Array.isArray(value?.keys) &&
        typeof value.read === 'function' &&
        (typeof value.reader?.subscribe === 'function' || value.byConversation instanceof Map)
      )
        catalog = object;
    }
  }
  // 按查询结果能力识别缓存，启动查询更名或已被回收时仍能使用项目数据。
  const caches = [...clients].map((client) => client.getQueryCache());
  const cache =
    caches.length === 1
      ? caches[0]
      : caches.find((cache) =>
          cache.getAll().some((query) => query.state.data?.globalStateEntries || projectKey(query))
        );
  const order = signals.get(orderKey);
  if (typeof order?.set !== 'function' || !cache) return;
  // 重连重新订阅当前目录，缓存条目只包含实际使用的信号和查询客户端。
  for (const [key, signal] of signals) remember?.({ key, signal });
  for (const queryClient of clients) remember?.({ queryClient });
  if (catalog) remember?.(catalog);
  const listeners = new Set();
  let applied, reader, unsubscribeReader, projects;
  function readCatalog() {
    const current = catalog.current;
    projects.catalog(current.keys.map((key) => current.read(key)).filter(Boolean));
  }
  function followCatalog() {
    // 切换账号或排序模式时，宿主会重新创建目录读取器。
    if (!catalog || reader === catalog.current.reader) return;
    unsubscribeReader?.();
    reader = catalog.current.reader;
    unsubscribeReader = reader?.subscribe?.(() => queueMicrotask(readCatalog));
    readCatalog();
  }
  function projectKey(query) {
    const [, operation, params] = query.queryKey;
    if (operation !== 'get-global-state') return;
    return ['local-projects', 'thread-project-assignments'].find(
      (key) => params === JSON.stringify({ key }) || params?.key === key
    );
  }
  function readQuery(query) {
    const data = query.state.data;
    if (data?.globalStateEntries) projects.observe(data);
    const key = projectKey(query);
    if (key && data) projects.observe({ globalStateEntries: [{ key, value: data.value }] });
  }
  return {
    connect(runtime) {
      projects = runtime;
      const state = Object.fromEntries([...signals].map(([key, signal]) => [key, signal.get()]));
      state[orderKey] ??= [];
      projects.observe({ type: 'persisted-atom-sync', state });
      const remove = [...signals].map(([key, signal]) =>
        signal.subscribe(() => {
          const value = signal.get();
          // 只接收官方的偏好更新，避免把增强后的顺序保存为用户原始顺序。
          if (key === orderKey && value === applied) return;
          projects.observe({ type: 'persisted-atom-updated', key, value, deleted: value == null });
        })
      );
      // 先读启动快照，再用各项目查询的最新结果覆盖。
      const queries = cache.getAll();
      for (const query of queries) if (query.state.data?.globalStateEntries) readQuery(query);
      for (const query of queries) if (projectKey(query)) readQuery(query);
      remove.push(
        cache.subscribe(({ type, query, action }) => {
          if (type === 'updated' && action.type === 'success') readQuery(query);
        })
      );
      followCatalog();
      return () => {
        unsubscribeReader?.();
        for (const release of remove) release();
      };
    },
    followCatalog,
    publish({ value }) {
      // 仅更新视图信号，跳过官方写入持久化偏好的接口。
      applied = value;
      order.set(value);
      for (const listener of listeners) listener({ key: orderKey, value });
    },
    subscribe(listener) {
      listeners.add(listener);
      if (applied !== undefined) listener({ key: orderKey, value: applied });
      return () => listeners.delete(listener);
    }
  };
}
