import { clientFeatures } from './client.mjs';
import { enhancements } from './runtime.mjs';
import { setLocale } from '../i18n.mjs';
import { t } from './i18n.mjs';

// 接入层只识别消息能力；增强业务由网页与客户端共用的运行时处理。
export function mountLocal(objects, settings, owner, publish, createLauncher, remember) {
  const existing = globalThis.__ocEnhancements;
  if (existing?.owner === owner) {
    existing.update(settings);
    existing.renew();
    return existing;
  }
  existing?.dispose();
  setLocale(settings.locale);
  const endpoints = objects.filter(value => {
    try {
      return Object.hasOwn(value, 'postMessage') &&
        ['postMessage', 'getState', 'setState'].every(key => typeof value[key] === 'function');
    } catch { return false; }
  });
  const hubs = objects.filter(value => {
    try {
      return !Object.hasOwn(value, 'constructor') &&
        ['interceptHostMessages', 'subscribe', 'dispatchHostMessage'].every(key => typeof value[key] === 'function');
    } catch { return false; }
  });
  if (endpoints.length !== 1 || hubs.length !== 1)
    throw Error(t('enhancements.errors.messagingInterfaceMissing'));
  const [endpoint] = endpoints, [hub] = hubs;
  remember?.(endpoint, hub);
  const descriptor = Object.getOwnPropertyDescriptor(endpoint, 'postMessage');
  const original = endpoint.postMessage;
  let disposed = false, timer;
  const waiting = new Map();
  // 插件先提供宿主能力，公共功能创建完成后才安装提交拦截器。
  const send = message => original.call(endpoint, message);
  const client = clientFeatures({ objects, remember, settings, owner, send, createLauncher });
  const effects = enhancements(settings, send, publish, () => client);
  function fail(message, error) {
    hub.dispatchHostMessage({
      type: 'mcp-response', hostId: message.hostId,
      message: { id: message.request.id, error: { code: -32000, message: error.message } }
    });
  }
  function wrapper(message) {
    if (disposed || message?.type !== 'mcp-request') return original.apply(this, arguments);
    const key = JSON.stringify([message.hostId, message.request.id]);
    waiting.set(key, message);
    void effects.outgoing(message).then(result => {
      if (disposed) return;
      waiting.delete(key);
      if (result.response) hub.dispatchHostMessage(result.response);
      else return send(result.message);
    }).catch(error => {
      waiting.delete(key);
      if (!disposed) fail(message, error);
    });
  }
  let unsubscribe = () => {};
  // 安装失败和正常卸载使用同一套恢复顺序。
  function detach() {
    if (endpoint.postMessage === wrapper) Object.defineProperty(endpoint, 'postMessage', descriptor);
    unsubscribe();
    client.dispose();
    effects.dispose();
  }
  try {
    endpoint.postMessage = wrapper;
    unsubscribe = hub.interceptHostMessages(message => {
      const result = effects.incoming(message);
      if (result === null) return true;
      if (result !== message) Object.assign(message, result);
      return false;
    });
    client.attach(effects);
  } catch (error) {
    detach();
    throw error;
  }
  const runtime = {
    owner,
    ...client.host,
    acceptLauncher: client.acceptLauncher,
    update(value) {
      effects.update(value);
      client.update(value);
    },
    acceptRoute: effects.acceptRoute,
    heartbeat() {
      runtime.renew();
      client.tick();
    },
    renew() {
      if (disposed) throw Error(t('enhancements.errors.runtimeUnloaded'));
      clearTimeout(timer);
      timer = setTimeout(() => runtime.dispose(), 8000);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      detach();
      for (const message of waiting.values()) fail(message, Error(t('enhancements.errors.resendAfterDisconnect')));
      waiting.clear();
      if (globalThis.__ocEnhancements === runtime) delete globalThis.__ocEnhancements;
    }
  };
  globalThis.__ocEnhancements = runtime;
  runtime.renew();
  return runtime;
}
