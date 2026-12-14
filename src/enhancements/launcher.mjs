import entries from 'enhancements:launcher';

// 启动器入口只注册共享服务，插件自行声明可调用的方法。
export function createLauncher(context) {
  const plugins = new Map(entries.map(({ id, create }) => [id, create({ ...context, id })]));
  return {
    // UI 扩展只由主窗口读取，无界面模式仅使用共享服务。
    settingsFor(id) {
      return plugins.get(id);
    },
    update(settings) {
      for (const plugin of plugins.values()) plugin.update?.(settings);
    },
    dispose() {
      for (const plugin of plugins.values()) plugin.dispose?.();
    },
    dispatch({ plugin, method, payload }, owner) {
      const methods = plugins.get(plugin)?.methods;
      if (!methods || !Object.hasOwn(methods, method)) throw Error('Unknown enhancement method');
      return methods[method](payload, owner);
    },
    disconnect(owner) {
      for (const plugin of plugins.values()) plugin.disconnect?.(owner);
    }
  };
}
