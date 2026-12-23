import { moduleCache } from '../../bridge/desktop-adapter.mjs';
import { t } from '../i18n.mjs';

// 同一个模块必须同时导出会话、远程引用和端口工厂。只读取数据属性，避免触发宿主 getter。
function runtimeOf(exports) {
  if (!exports || typeof exports !== 'object') return;
  const functions = Object.values(Object.getOwnPropertyDescriptors(exports))
    .map(field => field.value)
    .filter(value => typeof value === 'function');
  const implementsAll = (...methods) => type =>
    methods.every(name => typeof type.prototype?.[name] === 'function');
  const Session = functions.find(implementsAll('getRemoteMain', 'getStats', 'drain'));
  if (!Session) return;
  const Stub = functions.find(implementsAll('dup', 'onRpcBroken', 'map'));
  if (!Stub) return;
  const Target = Object.getPrototypeOf(Stub);
  // 工厂签名为 (port, localRoot, options)，不依赖压缩后的导出名。
  const factories = functions.filter(fn =>
    fn !== Session && fn !== Stub && fn !== Target && fn.length === 3
  );
  if (factories.length === 1) return { Stub, Target, open: factories[0] };
}

export async function discoverRuntime() {
  for (const script of document.scripts) {
    if (script.type !== 'module' || !script.src || new URL(script.src).origin !== location.origin) continue;
    const cache = moduleCache(await import(script.src));
    if (!cache) continue;
    for (const record of Object.values(cache)) {
      try {
        const exports = record && Object.getOwnPropertyDescriptor(record, 'exports')?.value;
        const runtime = runtimeOf(exports);
        if (runtime) return runtime;
      } catch {
        // 其他模块可能导出了不可枚举的代理对象。
      }
    }
  }
  throw Error(t('browser.connection.rpcUnavailable'));
}

export function callAt(root, path, args) {
  const method = path.reduce((value, name) => value[name], root);
  return method(...args);
}

// RPC 对 Target 查找原型成员，对函数查找自有属性。延迟解析多级路径，调用时才取当前服务。
export function forwardingTarget(Target, invoke, dispose) {
  function member(path) {
    return new Proxy(async (...args) => invoke(path, args), {
      get(target, key, receiver) {
        if (typeof key === 'symbol') return Reflect.get(target, key, receiver);
        if (key !== 'then') return member([...path, key]);
      },
      getOwnPropertyDescriptor(target, key) {
        const own = Reflect.getOwnPropertyDescriptor(target, key);
        if (own || typeof key === 'symbol' || key === 'then') return own;
        return { configurable: true, value: member([...path, key]) };
      }
    });
  }
  return new Proxy(new Target(), {
    get(target, key, receiver) {
      if (key === Symbol.dispose && dispose) return dispose;
      if (typeof key === 'symbol' || key in target) return Reflect.get(target, key, receiver);
      if (key !== 'then') return member([key]);
    }
  });
}
