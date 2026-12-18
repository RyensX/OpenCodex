import { t } from '../i18n.mjs';
import { wrapManager } from './submissions.mjs';

// 挂载前保存原有入口，内部分类请求直接使用它，避免再次经过提交代理。
export function desktopManagers(objects, remember) {
  const managers = objects.filter(value =>
    Object.hasOwn(value, 'forHost') && Object.hasOwn(value, 'collectAppStateSnapshot'));
  if (!managers.length && objects.some(value => {
    try { return Object.hasOwn(value, 'appServerManagers') && value.appServerManagers != null; }
    catch { return false; }
  })) {
    // 用固定标记区分启动等待与挂载异常，避免依赖本地化文案。
    throw Object.assign(Error(t('enhancements.errors.messageManagerNotReady')), { code: 'OC_CLIENT_NOT_READY' });
  }

  // 记录原管理器，卸载时仍按原路径恢复方法。
  remember?.(...managers);
  const restores = [];
  let active = true;
  return {
    forHost: managers[0]?.forHost.bind(managers[0]),
    attach(pipeline) {
      for (const manager of managers) {
        const descriptor = Object.getOwnPropertyDescriptor(manager, 'forHost');
        const original = manager.forHost;
        function wrapped(hostId) {
          return wrapManager(original.call(this, hostId), hostId,
            (...args) => pipeline.prepareSubmission(...args), () => active);
        }
        manager.forHost = wrapped;
        restores.push(() => {
          if (manager.forHost === wrapped) Object.defineProperty(manager, 'forHost', descriptor);
        });
      }
    },
    dispose() {
      active = false;
      for (const restore of restores.reverse()) restore();
    }
  };
}
