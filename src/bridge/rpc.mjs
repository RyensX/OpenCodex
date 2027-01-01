import { adaptServices } from './services.mjs';
import { projectRequests } from './project-requests.mjs';
import { syncSharedDrafts } from './shared-drafts.mjs';
import { sharedTabs } from './shared-tabs.mjs';

// 本函数在本机主世界执行，只复用官方 RPC 实现，不访问主进程私有闭包。
export function discoverRpc(objects) {
  const has = (object, keys) => keys.every((key) => typeof object?.[key] === 'function');
  const cores = objects.filter((object) => {
    try {
      const root = object.exports?.[0]?.hook?.payload?.value;
      return (
        !object.abortReason &&
        has(object, ['getMainImport', 'getStats', 'drain']) &&
        typeof root?.ping === 'function' &&
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(root), 'services')?.get
      );
    } catch {
      return false;
    }
  });
  // 两种类型都从原型对象中识别，共用一次候选筛选。
  const prototypes = objects.filter(object => Object.hasOwn(object, 'constructor'));
  const sessionTypes = prototypes.filter(
    (object) =>
      ['getRemoteMain', 'getStats', 'drain'].every(
        (key) => Object.hasOwn(object, key) && typeof object[key] === 'function'
      )
  );
  const stubTypes = prototypes.filter(
    (object) =>
      ['dup', 'onRpcBroken', 'map'].every(
        (key) => Object.hasOwn(object, key) && typeof object[key] === 'function'
      )
  );
  if (cores.length !== 1 || sessionTypes.length !== 1 || stubTypes.length !== 1)
    throw Error('无法唯一发现本机 RPC 接口');
  const core = cores[0],
    Session = sessionTypes[0].constructor,
    Stub = stubTypes[0].constructor,
    Target = Object.getPrototypeOf(Stub);
  const mainEntry = core.imports[0];
  // 只匹配有效的主引用，读取实例字段描述符以避开无关的 entry getter。
  const mainReference = mainEntry && objects.find(
    (object) =>
      Object.getOwnPropertyDescriptor(object, 'entry')?.value === mainEntry &&
      typeof object.dup === 'function'
  );
  if (!mainReference) throw Error('本机 RPC 主引用不可用');
  return { core, Session, Stub, Target, mainReference };
}

// 只复用本机服务引用，每次接入重新创建网页会话。
export function attachRpc({ core, Session, Stub, Target, mainReference }, marker) {
  const projects = projectRequests(core);
  const peers = new Map(),
    waiting = new Map(),
    restores = [];
  let panels;
  let running = true,
    sequence = 0;
  const ui = (client, kind, data) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      waiting.set(id, { client, resolve, reject });
      globalThis.__ocUi(JSON.stringify({ client, id, kind, data }));
    });
  const copy = (value) => {
    if (value instanceof Stub) return value.dup();
    if (Array.isArray(value)) return value.map(copy);
    if (value && Object.getPrototypeOf(value) === Object.prototype)
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
    return value;
  };
  // HTTP 的流对象经过调用边界重新导出，避免沿用另一 Session 的流所有权。
  const wrapValue = (value) => {
    if (value instanceof Stub) {
      const ref = value.dup(),
        target = new Target();
      Object.defineProperty(target, Symbol.dispose, { value: () => ref[Symbol.dispose]() });
      return new Proxy(target, {
        get: (object, key, receiver) =>
          key in object || typeof key === 'symbol'
            ? Reflect.get(object, key, receiver)
            : key === 'then'
              ? undefined
              : method(ref[key])
      });
    }
    if (Array.isArray(value)) return value.map(wrapValue);
    if (value && Object.getPrototypeOf(value) === Object.prototype)
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wrapValue(item)]));
    return value;
  };
  const method = (ref) =>
    new Proxy(async (...args) => wrapValue(await ref(...args)), {
      get: (object, key, receiver) =>
        typeof key === 'symbol'
          ? Reflect.get(object, key, receiver)
          : key === 'then'
            ? undefined
            : method(ref[key]),
      getOwnPropertyDescriptor: (object, key) =>
        Reflect.getOwnPropertyDescriptor(object, key) ||
        (typeof key === 'string' && key !== 'then'
          ? { configurable: true, enumerable: true, value: method(ref[key]) }
          : undefined)
    });
  class Ticket extends Target {
    constructor(release = () => {}) {
      super();
      this.release = release;
    }
    unsubscribe() {
      const release = this.release;
      this.release = () => {};
      release();
    }
    [Symbol.dispose]() {
      this.unsubscribe();
    }
  }
  // 最后一个网页离开和最后一份后台标签恢复完成，都可能结束观察。
  function releaseIdlePanels() {
    if (!peers.size && !panels?.archive.pending) {
      panels?.dispose();
      panels = undefined;
    }
  }
  function release(client) {
    const peer = peers.get(client);
    if (!peer) return;
    peers.delete(client);
    releaseIdlePanels();
    peer.ended = true;
    clearInterval(peer.timer);
    for (const [id, request] of waiting)
      if (request.client === client) {
        waiting.delete(id);
        request.reject(Error('网页连接已断开'));
      }
    for (const cleanup of peer.cleanup.reverse()) {
      try {
        cleanup();
      } catch {}
    }
    // 关闭独立传输并释放本网页持有的引用，不终止本机的 Session。
    try {
      peer.transport?.abort(Error('网页连接已断开'));
    } catch {}
    try {
      peer.port.close();
    } catch {}
    try {
      peer.remote?.[Symbol.dispose]();
    } catch {}
    try {
      peer.root?.[Symbol.dispose]();
    } catch {}
  }
  async function attach(client, port) {
    release(client);
    const peer = { ended: false, cleanup: [], port, root: new Stub(mainReference.dup()) };
    peers.set(client, peer);
    let original;
    try {
      original = await peer.root.services;
      if (!running || peer.ended) {
        original[Symbol.dispose]?.();
        return;
      }
      const services = copy(original);
      if (original.httpFetch) {
        services.httpFetch?.[Symbol.dispose]?.();
        services.httpFetch = wrapValue(original.httpFetch);
      }
      original[Symbol.dispose]?.();
      for (const backend of new Set(Object.values(services)))
        peer.cleanup.push(() => backend?.[Symbol.dispose]?.());
      // 网页全部退出后，仍需把后台会话的修改交给再次挂载的桌面页面。
      if (globalThis.document && services.contentTabs && services.applicationState)
        panels ??= sharedTabs(releaseIdlePanels);
      adaptServices(services, {
        Target, Ticket, ui, client, peer, panels, projects,
        subscribeWeb: globalThis.__ocEnhancements?.subscribeWeb,
        // 只向当前实例的网页转发视图顺序。
        subscribeOrder: globalThis.__ocEnhancements?.subscribeProjectOrder
      });
      class BrowserServices extends Target {
        get services() {
          return copy(services);
        }
      }
      const transport = (peer.transport = new core.transport.constructor(port));
      peer.session = new Session(transport, new BrowserServices(), {});
      peer.remote = peer.session.getRemoteMain();
      let busy = false,
        lastPath;
      peer.timer = setInterval(async () => {
        if (busy || peer.ended) return;
        busy = true;
        let operation;
        try {
          operation = peer.remote.services.appActions.run({ action: { type: 'app.get_summary' } });
          const result = await operation;
          const path = result.window?.route?.pathname;
          if (path && path !== lastPath && !peer.ended) {
            await ui(client, 'route', { path });
            lastPath = path;
          }
        } catch {
        } finally {
          operation?.[Symbol.dispose]?.();
          busy = false;
        }
      }, 2500);
    } catch (error) {
      release(client);
      try {
        port.close();
      } catch {}
      throw error;
    }
  }
  // 只镜像被动状态通知，动作与授权请求不广播给其他网页。
  const local = core.exports[0].hook.payload.value;
  const notifications = {
    desktopShell: ['workspaceRootsChanged', 'workspaceAdded'],
    appUpdates: ['stateChanged'],
    downloads: ['stateChanged', 'lifecycleChanged'],
    clientCoordination: [
      'clientStatusChanged',
      'ipcConnectionReset',
      'threadReadStateChanged',
      'threadArchived',
      'threadUnarchived',
      'threadQueuedFollowUpsChanged',
      'invalidateQueryCache'
    ]
  };
  const onMessage = (event) => {
    if (event.source !== window || event.data?.marker !== marker) return;
    const { action, client } = event.data;
    if (action === 'attach' && event.ports.length === 1)
      void attach(client, event.ports[0]).catch((error) =>
        globalThis.__ocUi(
          JSON.stringify({ client, kind: 'fault', data: { message: error.message } })
        )
      );
    if (action === 'release') release(client);
    if (action === 'shutdown') runtime.dispose();
  };
  const runtime = {
    owner: marker,
    answer(value) {
      const request = waiting.get(value.id);
      if (!request || request.client !== value.client) return;
      waiting.delete(value.id);
      value.error ? request.reject(Error(value.error)) : request.resolve(value.value);
    },
    dispose() {
      if (!running) return;
      running = false;
      for (const client of [...peers.keys()]) release(client);
      panels?.dispose();
      for (const restore of restores.reverse()) restore();
      window.removeEventListener('message', onMessage);
    },
    inspect: () => ({
      live: running,
      clients: peers.size,
      waiting: waiting.size,
      nativeBroken: !!core.abortReason
    })
  };
  // 先登记可卸载的运行时，挂载中途失败时可以恢复已经替换的方法。
  globalThis.__ocRpc = runtime;
  // 仅在旧草稿被重新写入时借用宿主服务，不持有任何网页的 RPC 引用。
  async function restoreDrafts(key, entries) {
    const root = new Stub(mainReference.dup());
    let services;
    try {
      services = await root.services;
      if (running) await services.applicationState.updatePersistedAtom(key, undefined, { entries });
    } catch (error) {
      console.warn('[OpenCodex] 同步共享草稿失败', error);
    } finally {
      services?.[Symbol.dispose]?.();
      root[Symbol.dispose]();
    }
  }
  if (globalThis.document) restores.push(syncSharedDrafts(restoreDrafts));
  for (const [name, methods] of Object.entries(notifications)) {
    const service = local.services[name];
    if (!service) continue;
    const prototype = Object.getPrototypeOf(service);
    for (const nameOfMethod of methods) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, nameOfMethod);
      if (typeof descriptor?.value !== 'function' || !descriptor.configurable) continue;
      const initial = descriptor.value;
      const wrapped = function (...args) {
        // 添加结果包含选中项目的动作，只交给发起页。其他目录变化照常同步。
        if (this === service && nameOfMethod === 'workspaceAdded') {
          if (projects.added(args[0])) return;
          return initial.apply(this, args);
        }
        const result = initial.apply(this, args);
        if (this === service)
          for (const peer of peers.values())
            if (peer.remote && !peer.ended) {
              const call = peer.remote.services[name][nameOfMethod](...args);
              Promise.resolve(call)
                .catch(() => {})
                .finally(() => call[Symbol.dispose]?.());
            }
        return result;
      };
      Object.defineProperty(prototype, nameOfMethod, { ...descriptor, value: wrapped });
      restores.push(() => {
        if (prototype[nameOfMethod] === wrapped)
          Object.defineProperty(prototype, nameOfMethod, descriptor);
      });
    }
  }
  window.addEventListener('message', onMessage);
  return { attached: true };
}
