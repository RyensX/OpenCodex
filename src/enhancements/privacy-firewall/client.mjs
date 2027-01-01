import { requestPrototype } from './adapter.mjs';
import { interceptTelemetry } from './interceptor.mjs';

// 每个挂载独立管理拦截器，重连只保留请求服务原型。
export default function privacyClient({ id, objects, remember, launcher, scheduler }) {
  const target = requestPrototype(objects, remember);
  let interceptor, timer;

  function stop() {
    scheduler.clear(timer);
    timer = undefined;
    interceptor?.dispose();
    interceptor = undefined;
  }

  return {
    update(settings) {
      if (!settings.enhancements[id]) return stop();
      if (timer !== undefined) return;
      interceptor = interceptTelemetry(target, () => launcher.notify('blocked'));
      // 首次心跳时启动器已开始接收消息，定期同步可在启动器重载后恢复状态。
      timer = scheduler.setInterval(() => {
        launcher.notify('status', interceptor?.installed() ?? false);
      }, 4000, { immediate: true });
    },
    dispose: stop
  };
}
