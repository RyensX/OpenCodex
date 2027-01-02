import { t } from '../i18n.mjs';
import { imageType, downloadImage } from './image-download.mjs';
import { callAt, forwardingTarget } from './runtime.mjs';
import { webTabState } from '../../bridge/tab-state.mjs';
import { followWebTabs } from '../../bridge/shared-tabs.mjs';

// 只有明确的长期注册才能跨会话重建。普通调用即使带回调也只执行一次。
const registrations = new Set(['contentTabs.registerOwner', 'browserHost.registerSessionTabOpener']);
// 页面收到新管理器后可能再次打开会话，再通过子服务请求对话快照。
const syncRequests = new Set([
  'appServerManagers.open', 'appServerManagers.subscribe',
  'threadReadState.open', 'applicationState.subscribePersistedAtoms'
]);

function bindingKind(path) {
  const key = path.join('.');
  if (registrations.has(key)) return 'owner';
  if (key === 'threadReadState.open') return 'readState';
  if (path.at(-1).startsWith('subscribe')) return 'subscription';
}

export function createBindings({ Stub, Target }, current, track, localHostCall) {
  const active = new Set();
  let tabs, stopPanels;
  const isStub = value => value instanceof Stub;

  function dispose(record) {
    record.handle?.[Symbol.dispose]?.();
    for (const arg of record.args) if (isStub(arg)) arg[Symbol.dispose]();
  }

  function release(record) {
    if (active.delete(record)) dispose(record);
  }

  // 先停止回调，再等宿主完成取消，最后释放双方的引用。
  class Subscription extends Target {
    #record;
    constructor(record) {
      super();
      this.#record = record;
    }
    async unsubscribe() {
      const record = this.#record;
      if (!active.delete(record)) return;
      try {
        await record.handle?.unsubscribe();
      } finally {
        dispose(record);
      }
    }
    [Symbol.dispose]() { release(this.#record); }
  }

  async function bind(record, services) {
    const { args, path, kind } = record;
    record.services = services;
    const stateSubscription = path.length === 2 && path[0] === 'applicationState' &&
      path[1] === 'subscribePersistedAtoms' && args.length === 1;
    const wrapped = args.map(arg => {
      if (!isStub(arg) && !(kind === 'local' && typeof arg === 'function')) return arg;
      // 标签页注册传递带方法的对象，普通订阅传递可调用的回调。
      if (kind === 'owner') return arg;
      return (...values) => {
        if (!active.has(record) || record.services !== services) return;
        if (stateSubscription && values.length) {
          const message = values[0];
          // 仅在当前宿主明确支持同步、原生首帧授予主窗口存档能力后接入。
          if (message?.state && services.openCodexPanels instanceof Stub &&
              message.canWritePrimaryWindowTabPersistence === true) {
            tabs ??= webTabState();
            stopPanels ??= followWebTabs(bindings.subscribeLocal, current);
          } else if (message?.state) {
            stopPanels?.();
            tabs = stopPanels = undefined;
          }
          if (tabs) values[0] = tabs.incoming(message);
        }
        return arg(...values);
      };
    });
    const handle = await callAt(services, path, wrapped);
    if (!active.has(record) || record.services !== services) {
      handle?.[Symbol.dispose]?.();
      return;
    }
    const previous = record.handle;
    if (kind === 'readState' && previous && (handle.status !== 'ready' ||
        JSON.stringify(previous.identity) !== JSON.stringify(handle.identity))) {
      handle[Symbol.dispose]?.();
      throw Error(t('browser.connection.readStateChanged'));
    }
    record.handle = handle;
    previous?.[Symbol.dispose]?.();
  }

  async function invoke(path, args) {
    // 复制等设备操作在等待远程连接之前执行，使用当前浏览器的权限与用户激活。
    const local = localHostCall?.(path, args);
    if (local) return local.result;
    // 图片查看器与其他导出功能共用 saveStream，仅在网页端接管图片。
    if (path.join('.') === 'workspaceFiles.saveStream') {
      const type = imageType(args[0].fileName);
      if (type) return downloadImage(args[0], type);
    }
    const services = await current();
    if (tabs && services.openCodexPanels instanceof Stub && path.length === 2 &&
        path[0] === 'applicationState' && path[1] === 'updatePersistedAtom') {
      const projected = tabs.outgoing(args);
      if (projected?.localOnly) return;
      if (projected) return services.openCodexPanels.save(projected.changed, ...projected.args);
    }
    const kind = bindingKind(path);
    if (!kind || !args.some(isStub)) return callAt(services, path, args);
    // RPC 默认在返回后释放入参。仅长期绑定持有独立副本。
    const record = { kind, path, args: args.map(arg => isStub(arg) ? arg.dup() : arg) };
    active.add(record);
    try {
      await bind(record, services);
      if (kind !== 'readState') return new Subscription(record);
      const result = record.handle;
      if (result.status !== 'ready') {
        record.handle = undefined;
        release(record);
        return result;
      }
      // 阅读状态同时返回快照和长期会话，页面持有的会话随下游重绑。
      const session = forwardingTarget(async (method, params) => {
        await current();
        await record.restoring;
        return callAt(record.handle.session, method, params);
      }, () => release(record));
      return { ...result, session };
    } catch (error) {
      release(record);
      throw error;
    }
  }

  const bindings = {
    invoke(path, args) {
      const done = syncRequests.has(path.join('.')) && track();
      const result = invoke(path, args);
      return done ? result.finally(done) : result;
    },
    // 网页本地回调没有 RPC 引用，仍随宿主端口重建一起恢复。
    subscribeLocal(path, args) {
      let latest;
      function restart() {
        if (latest) release(latest);
        const record = { kind: 'local', path, args, restart };
        latest = record;
        active.add(record);
        current().then(services => {
          if (active.has(record)) return bind(record, services);
        }).catch(() => {
          // 首次重连失败时仍有页面在查看标签，保留登记供下一次 restartLocal 重绑。
          if (path[0] !== 'openCodexPanels') release(record);
        });
      }
      restart();
      return () => release(latest);
    },
    // 即使复用原 RPC 端口，也要让断线前的回调失效，避免补发旧的输入状态。
    restartLocal() {
      for (const record of [...active]) record.restart?.();
    },
    restore(services) {
      return Promise.all([...active].filter(record => record.kind !== 'local').map(record => {
        const done = track();
        record.restoring = bind(record, services);
        return record.restoring.then(done);
      }));
    },
    dispose() {
      stopPanels?.();
      for (const record of active) release(record);
    }
  };
  return bindings;
}
