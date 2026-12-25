import { t } from '../i18n.mjs';
import { imageType, downloadImage } from './image-download.mjs';
import { callAt, forwardingTarget } from './runtime.mjs';

// 只有明确的长期注册才能跨会话重建。普通调用即使带回调也只执行一次。
const registrations = new Set(['contentTabs.registerOwner', 'browserHost.registerSessionTabOpener']);

function bindingKind(path) {
  const key = path.join('.');
  if (registrations.has(key)) return 'owner';
  if (key === 'threadReadState.open') return 'readState';
  if (path.at(-1).startsWith('subscribe')) return 'subscription';
}

export function createBindings({ Stub, Target }, current) {
  const active = new Set();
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
    const wrapped = args.map(arg => {
      if (!isStub(arg) && !(kind === 'local' && typeof arg === 'function')) return arg;
      // 标签页注册传递带方法的对象，普通订阅传递可调用的回调。
      if (kind === 'owner') return arg;
      return (...values) => {
        if (active.has(record) && record.services === services) return arg(...values);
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
    // 图片查看器与其他导出功能共用 saveStream，仅在网页端接管图片。
    if (path.join('.') === 'workspaceFiles.saveStream') {
      const type = imageType(args[0].fileName);
      if (type) return downloadImage(args[0], type);
    }
    const services = await current();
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
      const session = forwardingTarget(Target, async (method, params) => {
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

  return {
    invoke,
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
        }).catch(() => release(record));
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
        record.restoring = bind(record, services);
        return record.restoring;
      }));
    },
    dispose() {
      for (const record of active) release(record);
    }
  };
}
