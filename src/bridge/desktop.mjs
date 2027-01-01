import { orderKey, preferencesKey, sortKey } from '../enhancements/recent-projects/ranking.mjs';
import { moduleCache, desktopStore, familySignal, boundValues, rpcSession } from './desktop-adapter.mjs';

// 模块可能直接导出 iframe 窗口或将其作为成员导出。跨域窗口只允许访问少数属性，
// 在枚举或探测业务字段前通过窗口自身的 window 引用识别并跳过。
function isWindow(value) {
  return value && typeof value === 'object' && Object.hasOwn(value, 'window') && value.window === value;
}

// 只复用已经执行的入口与模块缓存，避免调用模块工厂或重新加载页面。
export async function loadedExports() {
  const values = new Set();
  for (const script of document.scripts) {
    if (script.type !== 'module' || !script.src) continue;
    if (!script.src.startsWith('app://-/') && new URL(script.src).origin !== location.origin) continue;
    const entry = await import(script.src);
    const cache = moduleCache(entry);
    if (!cache) continue;
    // 与缓存识别使用同样的规则，跳过访问器和已卸载模块。
    for (const key of Object.keys(cache)) {
      const record = Object.getOwnPropertyDescriptor(cache, key)?.value;
      if (!record) continue;
      const exports = Object.getOwnPropertyDescriptor(record, 'exports')?.value;
      if (isWindow(exports)) continue;
      values.add(exports);
      if (!exports || typeof exports !== 'object') continue;
      for (const key of Object.keys(exports)) {
        try {
          const value = exports[key];
          if (!isWindow(value)) values.add(value);
        } catch {
          // 循环依赖中的导出可能尚未初始化。
        }
      }
    }
  }
  return values;
}

// 只读已创建的绑定，避免主动初始化服务。目录变化由原有订阅跟踪。
function desktopBindings(store, definitions) {
  const objects = [{ queryClient: store.queryClient }];
  for (const family of store.families) {
    for (const key of [orderKey, sortKey, preferencesKey]) {
      const signal = familySignal(family.get(key), key);
      if (signal?.key === key) objects.push(signal);
    }
  }
  for (const [binding, value] of boundValues(store, definitions)) {
    if (value && Object.hasOwn(value, 'forHost') && Object.hasOwn(value, 'collectAppStateSnapshot') &&
        typeof value.forHost === 'function' && typeof value.collectAppStateSnapshot === 'function')
      objects.push(value);
    if (value?.byConversation instanceof Map && Array.isArray(value.keys) && typeof value.read === 'function' &&
        typeof binding.get === 'function' && typeof binding.subscribe === 'function') {
      objects.push({ catalogReader: binding });
    }
  }
  return objects;
}

// 同名函数也可能是普通方法。优先匹配已知代理，再从数据属性查找同类型服务。
function serviceProxy(services, objects) {
  const proto = objects.find(x => Object.hasOwn(x, 'onRpcBroken') && Object.hasOwn(x, 'dup') &&
    Object.hasOwn(x, 'map'));
  if (!proto) return;
  const matches = value => typeof value === 'function' && Object.getPrototypeOf(value) === proto;
  for (const service of services) {
    if (matches(service.appServerManagers)) return service.appServerManagers;
  }
  for (const service of services) {
    const stub = Object.values(Object.getOwnPropertyDescriptors(service))
      .map(field => field.value).find(matches);
    if (stub) return stub;
  }
}

// 模块发现和客户端插件共用同一个应用作用域定位方式。
export function currentDesktopStore() {
  return desktopStore(orderKey);
}

export async function findDesktop() {
  const store = currentDesktopStore();
  if (!store) return null;
  const objects = [];
  const exports = await loadedExports();
  const services = [];
  for (const item of exports) {
    if (typeof item === 'function') {
      const proto = Object.getOwnPropertyDescriptor(item, 'prototype')?.value;
      // 仅传递已加载的服务原型，由客户端插件识别所需能力。
      if (proto && (Object.hasOwn(proto, 'getRemoteMain') || Object.hasOwn(proto, 'onRpcBroken') ||
          Object.hasOwn(proto, 'sendRequest')))
        objects.push(proto);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    if (Object.hasOwn(item, 'desktopRpc') || Object.hasOwn(item, 'appServerManagers') ||
        (Object.hasOwn(item, 'desktopWindow') && Object.hasOwn(item, 'desktopApplication'))) {
      services.push(item);
    }
    if (Object.hasOwn(item, 'CodexRequest') || Object.hasOwn(item, 'postMessage') ||
        typeof item.interceptHostMessages === 'function') objects.push(item);
  }
  const stub = serviceProxy(services, objects);
  if (!stub) return null;
  // 直接用导出引用查已有绑定，省去对状态定义字段名的依赖。
  objects.push(...desktopBindings(store, exports));
  // 相同管理器可通过多条绑定到达，只安装一次代理。
  return { stub, objects: [...new Set(objects)], resolve: resolveDesktop };
}

// 从桌面服务引用取得同一条 RPC 会话。用普通导入引用，避免网页退出时释放主引用并关闭宿主会话。
function resolveDesktop(target) {
  const core = rpcSession(target);
  if (!core) return null;
  const objects = this.objects;
  if (!objects.some(x => Object.hasOwn(x, 'getRemoteMain') && Object.hasOwn(x, 'drain')) ||
      !objects.some(x => Object.hasOwn(x, 'onRpcBroken') && Object.hasOwn(x, 'dup')) ||
      !objects.some(x => typeof x.forHost === 'function' && typeof x.collectAppStateSnapshot === 'function') ||
      !objects.some(x => x.key === orderKey) ||
      !objects.some(x => Object.hasOwn(x, 'CodexRequest') &&
        typeof x.CodexRequest?.safeGet === 'function' && typeof x.CodexRequest.safePost === 'function') ||
      !objects.some(x => typeof x.interceptHostMessages === 'function' &&
        typeof x.dispatchHostMessage === 'function' && typeof x.subscribe === 'function') ||
      !objects.some(x => Object.hasOwn(x, 'postMessage') && typeof x.postMessage === 'function' &&
        typeof x.getState === 'function' && typeof x.setState === 'function'))
    return null;
  return [...objects, core, { entry: core.imports[0], dup: () => core.importStub(0) }];
}
