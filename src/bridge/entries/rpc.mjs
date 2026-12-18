import { attachRpc, discoverRpc } from '../rpc.mjs';

export { findDesktop } from '../desktop.mjs';

export function mountRpc(objects, marker) {
  return attachRpc(discoverRpc(objects), marker);
}

// 重连闭包单独创建，避免捕获首次发现时的整份堆对象数组。
function reconnectWith(interfaces, version, mountLocal, createLauncher) {
  return (settings, marker) => {
    const runtime = globalThis.__ocRpc;
    const { live, nativeBroken } = runtime.inspect();
    if (live || nativeBroken) return false;
    // 只有重新挂载完成才发布下一轮缓存，失效的接口交给原发现流程处理。
    delete runtime.version;
    return attach(interfaces, settings, marker, version, mountLocal, createLauncher);
  };
}

function attach({ objects, rpc }, settings, marker, version, mountLocal, createLauncher) {
  const selected = new Set();
  const remember = (...values) => {
    for (const value of values) selected.add(value);
  };
  mountLocal(objects, settings, marker,
    record => globalThis.__ocEnhancement(JSON.stringify(record)), createLauncher, remember);
  attachRpc(rpc, marker);
  const runtime = globalThis.__ocRpc;
  runtime.version = version;
  runtime.reconnect = reconnectWith({ objects: [...selected], rpc }, version, mountLocal, createLauncher);
  return true;
}

// 先完成主窗口接口查找，再安装增强和启动心跳租约。
export function install(objects, settings, marker, version, mountLocal, createLauncher) {
  try {
    return attach({ objects, rpc: discoverRpc(objects) }, settings, marker, version, mountLocal, createLauncher);
  } catch (error) {
    // 将等待状态和原始堆栈一起交给接入层，由重试循环决定何时记录。
    if (error.code === 'OC_CLIENT_NOT_READY') return { waitingForClient: error.stack };
    throw error;
  }
}
