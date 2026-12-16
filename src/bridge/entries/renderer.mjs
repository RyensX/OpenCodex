import { createGraphCodec } from '../graph.mjs';
import { mountRenderer } from '../renderer.mjs';

// 隔离世界入口显式绑定共享编解码器。
export function install(ipc, marker, session, metadata, wrappers) {
  const result = mountRenderer(ipc, createGraphCodec, marker);
  // 同一隔离上下文再次接入时只复用 IPC，端口和租约按新连接创建。
  const runtime = globalThis.__ocRenderer;
  runtime.session = session;
  runtime.metadata = metadata;
  // 预加载脚本与隔离上下文同寿命，页面刷新后自动重新发现。
  runtime.wrappers = wrappers;
  runtime.reconnect = next => {
    if (runtime !== globalThis.__ocRenderer || runtime.inspect().live) throw Error('窗口已接入');
    return install(ipc, next, session, metadata, wrappers);
  };
  return result;
}
