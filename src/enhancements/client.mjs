import entries from 'enhancements:client';
import { launcherBridge } from './shared/launcher-bridge.mjs';
import { createScheduler } from './shared/scheduler.mjs';

// 单实例命令行模式没有主窗口，在当前客户端装配同一套启动器服务。
export function clientFeatures({ objects, remember, settings, owner, send, createLauncher }) {
  const scheduler = createScheduler();
  const activity = value => globalThis.__ocActivity(JSON.stringify(value));
  const embedded = createLauncher?.({ increment: counter => activity({ counter }) });
  const bridge = launcherBridge(scheduler, owner, embedded);
  const context = {
    // 插件按需登记已识别的能力，重连无需保留整份堆对象数组。
    objects, remember, scheduler, owner, send,
    report: (message, messageEn) => activity({ message, messageEn })
  };
  // 用插件 ID 隔离跨实例调用，客户端与启动器入口共享同一命名空间。
  const features = new Map(entries.map(({ id, create }) => [
    id, create({ ...context, id, settings, launcher: bridge.forPlugin(id) })
  ]));
  function update(value) {
    embedded?.update(value);
    for (const feature of features.values()) feature.update?.(value);
  }
  return {
    provides: Object.assign({}, ...Array.from(features.values(), feature => feature.provides)),
    get host() {
      // 只分发插件显式提供的网页订阅，其他宿主方法沿用原有入口。
      const subscribeWeb = (id, params, notify) => features.get(id)?.subscribeWeb?.(params, notify);
      return Object.assign({ subscribeWeb }, ...Array.from(features.values(), feature => feature.host));
    },
    attach(runtime) {
      for (const [id, feature] of features) feature.attach?.(runtime.feature(id));
      update(settings);
    },
    update,
    tick: scheduler.tick,
    acceptLauncher: bridge.accept,
    dispose() {
      for (const feature of features.values()) feature.dispose?.();
      bridge.dispose();
      embedded?.dispose();
      scheduler.dispose();
    }
  };
}
