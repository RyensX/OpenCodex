import './compatibility.mjs';
import { syncSharedDrafts } from '../bridge/shared-drafts.mjs';
import { t } from './i18n.mjs';
import { webFeatures } from '../enhancements/web.mjs';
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
  const prefix = 'OpenCodex | ';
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
  context => webFeatures(context, {
    downloadFile: options => windows.downloadFile(options),
    transmit: frame => transport.send(frame)
  })
);
const transport = createSession(id, next, {
  connected(rebuild) {
    session.connected(rebuild);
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
// 草稿跟随页面生命周期，短暂断线后继续复用原有订阅。
const stopDraftSync = syncSharedDrafts();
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
    session.restoreFailed(t('browser.connection.cannotRestoreHost'));
    return;
  }
  // 宿主重新附着时，由官方初始化入口在原页面建立新的 RPC 和服务引用。
  const generation = transport.generation;
  session.restoring();
  try {
    ports.reset();
    await globalThis.__ocConnectAppHost();
    // 连续换代时，旧宿主的初始化结果不能覆盖当前会话的提示。
    if (transport.generation === generation) session.restored();
  } catch (error) {
    if (transport.generation === generation) session.restoreFailed(error.message, restoreHost);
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
  stopDraftSync();
  removeAuthMenu();
  window.removeEventListener('offline', transport.interrupt);
  session.dispose();
  ports.dispose();
  effects.dispose();
  windows.dispose();
  transport.close();
});
