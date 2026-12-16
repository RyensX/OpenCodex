// CDP 在隔离上下文中调用。只选取 IPC 和网页启动所需的运行环境字段。
function findPreload(...scopes) {
  const candidates = scopes.length
    ? scopes.flatMap(scope => Object.values(Object.getOwnPropertyDescriptors(scope.object ?? scope))
        .map(field => field.value).filter(value => value && typeof value === 'object'))
    : this;
  const interfaces = new Set();
  let process;
  for (const value of candidates) {
    try {
      // 预加载监听器通常引用 Electron 模块，旧版堆查询直接返回 IPC 实例。
      const ipc = scopes.length && Object.hasOwn(value, 'ipcRenderer') ? value.ipcRenderer : value;
      if (!Object.hasOwn(ipc, 'constructor') &&
          ['invoke', 'send', 'sendSync', 'on', 'emit', 'postMessage', 'sendToHost']
            .every(key => typeof ipc[key] === 'function')) interfaces.add(ipc);
      if (Object.hasOwn(value, 'platform') && value.type === 'renderer' && value.versions?.electron)
        process ??= value;
    } catch {
      // 部分宿主代理不允许读取属性，继续检查其余候选项。
    }
  }
  if (interfaces.size !== 1 || !process) return null;
  const { platform, arch, versions, version, type, sandboxed, contextIsolated } = process;
  return {
    ipc: interfaces.values().next().value,
    metadata: { platform, arch, versions, version, type, sandboxed, contextIsolated, argv: [] }
  };
}
