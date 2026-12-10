import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

test('网页 App View 动作、内容标签和文件回调独立，本地注册保持原样', async () => {
  const sessions = [],
    calls = [],
    messages = [],
    listeners = new Map();
  class Target {}
  class Stub extends Target {
    constructor(ref) {
      super();
      this.services = ref.services;
    }
    dup() {
      return new Stub(this);
    }
    onRpcBroken() {}
    map() {}
    [Symbol.dispose]() {}
  }
  class Transport {
    constructor(port) {
      this.port = port;
    }
    abort() {
      this.port.aborted = true;
    }
  }
  class Session {
    constructor(transport, root) {
      this.transport = transport;
      this.root = root;
      sessions.push(this);
    }
    getRemoteMain() {
      return this.transport.port.remote;
    }
    getStats() {}
    drain() {}
  }
  class NativeNotifications {
    stateChanged(value) {
      calls.push(['local-notify', value]);
    }
  }
  const originalNotification = NativeNotifications.prototype.stateChanged;
  const backend = {
    startup: {},
    windowTitle: {},
    windowNavigation: {},
    appActions: { runInPrimaryWindow: () => calls.push('local-action') },
    contentTabs: {},
    fileAttachments: {},
    workspaceFiles: {}
  };
  class NativeView {
    ping() {}
    get services() {
      return { appUpdates: new NativeNotifications() };
    }
  }
  const local = new NativeView(),
    nativeServices = local.services;
  Object.defineProperty(local, 'services', { get: () => nativeServices });
  const entry = {},
    core = {
      exports: [{ hook: { payload: { value: local } } }],
      imports: [entry],
      transport: new Transport(null),
      getMainImport() {},
      getStats() {},
      drain() {}
    };
  const objects = [
    core,
    Session.prototype,
    Stub.prototype,
    { entry, dup: () => ({ services: backend }) }
  ];
  const window = {
    addEventListener: (key, fn) => listeners.set(key, fn),
    removeEventListener: (key) => listeners.delete(key)
  };
  const context = vm.createContext({
    window,
    objects,
    Object,
    setInterval,
    clearInterval,
    __ocUi: (raw) => messages.push(JSON.parse(raw))
  });
  // 使用正式注入入口打包，覆盖服务适配模块的实际依赖。
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/bridge/entries/rpc.mjs', import.meta.url))],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'OpenCodexRpc'
  });
  vm.runInContext(outputFiles[0].text + `;OpenCodexRpc.mountRpc(objects,'fixture')`, context);
  const send = (action, client, ports = []) =>
    listeners.get('message')({
      source: window,
      data: { marker: 'fixture', action, client },
      ports
    });
  const makePort = (name) => ({
    close() {
      this.closed = true;
    },
    remote: {
      services: {
        appActions: {
          run: (request) => {
            calls.push([name, request]);
            return { window: {} };
          },
          enqueueForThread: (request) => calls.push([name, 'queue', request])
        },
        appUpdates: { stateChanged: (value) => calls.push([name, 'notify', value]) }
      },
      [Symbol.dispose]() {}
    }
  });
  const a = makePort('a'),
    b = makePort('b');
  try {
    send('attach', 'a', [a]);
    send('attach', 'b', [b]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(context.__ocRpc.inspect().clients, 2);
    const first = sessions[0].root.services,
      second = sessions[1].root.services;
    await first.appActions.runInPrimaryWindow({ action: 'a' });
    await second.appActions.enqueueForThreadInPrimaryWindow({ action: 'b' });
    assert.deepEqual(calls.slice(0, 2), [
      ['a', { action: 'a' }],
      ['b', 'queue', { action: 'b' }]
    ]);
    assert.ok(!calls.includes('local-action'));
    // 相同 owner 标识也只会命中所属网页的注册表。
    const handler = (name) => ({
        dup() {
          return this;
        },
        onRpcBroken() {},
        reveal: () => name,
        [Symbol.dispose]() {}
      }),
      owner = { threadId: 'same' };
    first.contentTabs.registerOwner(owner, handler('a'));
    second.contentTabs.registerOwner(owner, handler('b'));
    assert.equal(await first.contentTabs.reveal(owner), 'a');
    assert.equal(await second.contentTabs.reveal(owner), 'b');
    const pick = first.fileAttachments.pickFiles({ multiple: true }),
      request = messages.at(-1);
    context.__ocRpc.answer({ id: request.id, client: 'b', value: 'wrong' });
    assert.equal(context.__ocRpc.inspect().waiting, 1);
    context.__ocRpc.answer({ id: request.id, client: 'a', value: ['file'] });
    assert.deepEqual(await pick, ['file']);
    nativeServices.appUpdates.stateChanged('changed');
    assert.ok(calls.some((item) => item[0] === 'local-notify'));
    assert.ok(calls.some((item) => item[0] === 'a' && item[1] === 'notify'));
    const pending = second.workspaceFiles.selectSavePath('file');
    send('release', 'b');
    await assert.rejects(pending, /断开/);
    assert.equal(b.aborted, true);
    assert.equal(context.__ocRpc.inspect().clients, 1);
    context.__ocRpc.dispose();
    assert.equal(a.aborted, true);
    assert.equal(listeners.size, 0);
    assert.equal(NativeNotifications.prototype.stateChanged, originalNotification);
    assert.equal(core.abortReason, undefined);
  } finally {
    context.__ocRpc.dispose();
  }
});

test('网页状态完整同步后重发项目顺序，断开时释放两条订阅', async () => {
  const { adaptServices } = await import('../src/bridge/services.mjs');
  const orders = new Set(), received = [];
  let sync, disconnected, released = false;
  const services = { applicationState: {
    subscribePersistedAtoms(listener) {
      sync = listener;
      sync({ state: {} });
      return { [Symbol.dispose]() { released = true; } };
    }
  }};
  class Ticket {
    constructor(unsubscribe) { this.unsubscribe = unsubscribe; }
  }
  adaptServices(services, {
    Target: class {}, Ticket, peer: {cleanup: []},
    subscribeOrder(listener) {
      orders.add(listener);
      listener({key:'unified-sidebar-project-order-v1', value:['b','a']});
      return () => orders.delete(listener);
    }
  });
  // RPC 回调会在订阅结束时释放，完整同步不得累积重复监听。
  const callback = value => received.push(value);
  callback.onRpcBroken = fn => { disconnected = fn; };
  callback[Symbol.dispose] = () => {};
  await services.applicationState.subscribePersistedAtoms({dup: () => callback});
  sync({key:'other',value:true});
  sync({state:{other:true}});
  assert.deepEqual(received.map(event=>event.value), [undefined,['b','a'],true,undefined,['b','a']]);
  assert.equal(orders.size, 1);
  disconnected();
  assert.equal(orders.size, 0);
  assert.equal(released, true);
});
