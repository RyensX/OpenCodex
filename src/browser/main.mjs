import './compatibility.mjs';
import { t as usageText } from '../enhancements/token-usage/i18n.mjs';
import { t } from './i18n.mjs';
import { enhancements } from '../enhancements/runtime.mjs';
import { recovery } from './recovery.mjs';
import { windowActions } from './windows.mjs';
import { installAuthMenu } from './auth-menu.mjs';
import { createSession } from './session.mjs';
import { createPorts } from './ports.mjs';
import { createIpc } from './ipc.mjs';
import { createMessages } from './messages.mjs';

function installTabBranding() {
  const icon = document.createElement('link');
  icon.rel = 'icon';
  icon.href = '/oc/brand.png';
  document.head.append(icon);

  // 网关在原始标题之前加载脚本，监听首次解析和后续会话切换时的标题变化。
  const prefix = 'OpenCodex: ';
  const syncTitle = () => {
    const title = document.title;
    if (title && !title.startsWith(prefix)) document.title = prefix + title;
  };
  new MutationObserver(syncTitle).observe(document.head, {
    childList: true, characterData: true, subtree: true
  });
  syncTitle();
}

installTabBranding();

// 局域网 HTTP 不提供 randomUUID；使用安全随机字节补齐，供桥接与本机前端共用。
if (typeof crypto.randomUUID !== 'function') {
  Object.defineProperty(crypto, 'randomUUID', {
    configurable: true,
    value() {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  });
}

// 共享编号保持 IPC 请求与网页端口原有的命名顺序。
const id = crypto.randomUUID();
let number = 0;
const next = () => ++number;
const effects = enhancements(
  globalThis.__ocSettings,
  (message) =>
    messages.request('invoke', 'codex_desktop:message-from-view', [message], false, true),
  (record) => transport.send({ op: 'route', value: record }),
  undefined,
  { downloadFile: (options) => windows.downloadFile(options) },
  async (query) => {
    // 用量查询与官方 IPC 独立，复用网关的同源会话认证。
    const reply = await fetch('/oc/token-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
      signal: AbortSignal.timeout(10000)
    });
    if (!reply.ok) throw Error(usageText('enhancements.tokenUsage.errors.readFailed'));
    return reply.json();
  },
  (url, version) => {
    // 在点击事件内直接打开新标签页，保留当前会话。
    window.open(url, '_blank', 'noopener,noreferrer');
    transport.send({ op: 'release-opened', version });
  },
  {
    // 通过当前实例已附着的管理器选路，避免向 Electron 发送旧协议请求。
    async selectRoute(query) {
      const reply = await fetch('/oc/select-route', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query), signal: AbortSignal.timeout(29000)
      });
      return reply.ok ? reply.json() : null;
    }
  }
);
const transport = createSession(id, next, {
  connected(rebuild) {
    session.connected();
    if (rebuild) void restoreHost();
  }
});
const events = createIpc(
  (...args) => messages.request(...args),
  (message) => session.fault(message)
);
const { ipc, emit, dispatch } = events;
const session = recovery(emit, transport.connect),
  windows = windowActions(() => transport.id, emit);
const removeAuthMenu = installAuthMenu();
const ports = createPorts({
  next,
  effects,
  send: transport.send,
  fault: (message) => session.fault(message)
});
const messages = createMessages({
  effects,
  session,
  windows,
  transport,
  ports,
  emit,
  dispatch
});
window.addEventListener('offline', transport.interrupt);
transport.listen(
  messages.receive,
  (message) => session.fault(message),
  () => session.disconnected()
);

async function restoreHost() {
  if (!globalThis.__ocConnectAppHost) {
    session.fault(t('browser.connection.cannotRestoreHost'));
    return;
  }
  // 宿主重新附着时，由官方初始化入口在原页面建立新的 RPC 和服务引用。
  session.restoring();
  ports.reset();
  try {
    await globalThis.__ocConnectAppHost();
    if (transport.readyState === 1) session.connected();
  } catch (error) {
    if (transport.readyState === 1) session.fault(error.message, restoreHost);
  }
}
globalThis.__ocRequire = (name) => {
  if (name !== 'electron') throw Error(t('browser.connection.unsupportedPreloadModule', { name }));
  return {
    ipcRenderer: ipc,
    contextBridge: {
      exposeInMainWorld: (key, value) => {
        globalThis[key] = effects.expose(key, value);
      }
    },
    webUtils: { getPathForFile: () => '' }
  };
};
window.addEventListener('beforeunload', () => {
  removeAuthMenu();
  window.removeEventListener('offline', transport.interrupt);
  session.dispose();
  ports.dispose();
  effects.dispose();
  windows.dispose();
  transport.close();
});
