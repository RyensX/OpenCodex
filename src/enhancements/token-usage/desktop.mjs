import { t } from './i18n.mjs';
import { t as runtimeText } from '../i18n.mjs';

// 请求序号与等待队列随挂载释放，宿主按 owner 将回执发回原窗口。
export function desktopUsage(owner) {
  let sequence = 0;
  const requests = new Map();
  return {
    read(query) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const timeout = setTimeout(() => {
          requests.delete(id);
          reject(Error(t('enhancements.tokenUsage.errors.requestTimeout')));
        }, 10000);
        requests.set(id, { resolve, reject, timeout });
        globalThis.__ocTokenUsage(JSON.stringify({ id, owner, query }));
      });
    },
    accept(id, reply) {
      const request = requests.get(id);
      if (!request) return;
      requests.delete(id);
      clearTimeout(request.timeout);
      if (reply.error) request.reject(Error(reply.error));
      else request.resolve(reply.value);
    },
    dispose() {
      for (const request of requests.values()) {
        clearTimeout(request.timeout);
        request.reject(Error(runtimeText('enhancements.errors.runtimeClosed')));
      }
      requests.clear();
    }
  };
}
