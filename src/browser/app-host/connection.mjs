import { SessionReplacedError } from '../session.mjs';
import { t } from '../i18n.mjs';
import { createBindings } from './bindings.mjs';
import { callAt, discoverRuntime, forwardingTarget } from './runtime.mjs';

export const appHostChannel = 'codex_desktop:connect-app-host';

// 官方页面和桌面各自拥有独立的 RPC Session。网页端口始终留在本地，只有桌面端口经过网关。
export function createAppHost({ transport, ports, session, localHostCall }) {
  let runtime, bindings, page, pagePort, desktop, payload, attempt = 0;
  let paused, resume, failure;

  // 只暂停尚未交给 RPC 的新调用。旧会话的在途请求由原端口结束通知取消。
  function pause() {
    if (paused) return;
    paused = new Promise(resolve => { resume = resolve; });
    // 先暂停新调用，再替换临时订阅。新回调会等到网关握手完成才注册。
    bindings?.restartLocal();
  }
  function unblock() {
    resume?.();
    paused = resume = undefined;
  }
  async function current() {
    while (paused) await paused;
    if (failure) throw failure;
    return desktop.services;
  }

  function transfer(args) {
    return transport.request({
      op: 'ipc', method: 'postMessage', channel: appHostChannel, body: ports.codec.pack(args)
    });
  }

  async function attach(version) {
    const { Target, open } = runtime;
    const pair = new MessageChannel();
    const callbacks = forwardingTarget((path, args) => callAt(page.services, path, args));
    class Local extends Target {
      get services() { return callbacks; }
    }
    const remote = open(pair.port1, new Local());
    ports.appHost(pair.port2);
    await transfer([payload, [pair.port2]]);
    const services = await remote.services;
    if (version !== attempt) {
      services[Symbol.dispose]?.();
      throw new SessionReplacedError(t('browser.connection.sessionDisconnected'));
    }
    desktop = { remote, services };
    failure = undefined;
    if (transport.readyState === 1) unblock();
  }

  async function connect(args) {
    // preload 的早期端口先于页面模块创建，沿用原有 IPC 转交方式。
    if (document.readyState === 'loading' && !document.querySelector('script[type="module"]'))
      return transfer(args);
    runtime ??= await discoverRuntime();
    payload = args[0];
    pagePort = args[1][0];
    const version = ++attempt;
    await attach(version);
    if (version === attempt) startPage();
  }

  function startPage() {
    const { Target, Stub, open } = runtime;
    bindings = createBindings(runtime, current, session.track, localHostCall);
    // 内部标签通道只供桥接层使用，页面继续看到原来的服务集合。
    const entries = Object.entries(desktop.services).filter(([name]) => name !== 'openCodexPanels');
    const services = Object.fromEntries(entries.map(([name, value]) => [
      name, value instanceof Stub
        ? forwardingTarget((path, params) => bindings.invoke([name, ...path], params))
        : value
    ]));
    class Browser extends Target {
      get services() { return services; }
    }
    page = open(pagePort, new Browser());
  }

  async function restore() {
    const version = ++attempt;
    session.restoring();
    pause();
    ports.reset();
    desktop?.services[Symbol.dispose]?.();
    desktop = undefined;
    try {
      await attach(version);
      if (version !== attempt) return;
      // 端口就绪后，订阅重绑和随后的对话快照共用同一轮进度。
      session.syncing();
      if (page) await bindings.restore(desktop.services);
      else startPage();
    } catch (error) {
      if (version !== attempt || error instanceof SessionReplacedError) return;
      failure = error;
      unblock();
      session.restoreFailed(error.message, restore);
    }
  }

  return {
    connect,
    // 每次浏览都从当前连接取服务，旧版没有应用端口时仍可用手动路径。
    async browseDirectory(directoryPath) {
      if (!desktop && !paused) return null;
      const { workspaceFiles } = await current();
      return workspaceFiles?.browseDirectory({ hostId: 'local', directoryPath, directoriesOnly: true });
    },
    // 网页插件通过已有应用端口订阅同名客户端插件。
    subscribeClient(id, params, listener) {
      return bindings?.subscribeLocal(['openCodexEvents', 'subscribe'], [id, params, listener]);
    },
    disconnected: pause,
    connected(rebuild) {
      if (rebuild && pagePort) void restore();
      else if (desktop) unblock();
    },
    dispose() {
      attempt++;
      failure = new SessionReplacedError(t('browser.connection.sessionDisconnected'));
      unblock();
      bindings?.dispose();
      page?.[Symbol.dispose]();
      desktop?.remote[Symbol.dispose]();
    }
  };
}
