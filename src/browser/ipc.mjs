// Electron 事件接口只维护监听器，发送流程由调用方注入。
export function createIpc(request, fault) {
  const handlers = new Map();
  const ipc = {
    on(channel, listener) {
      if (!handlers.has(channel)) handlers.set(channel, new Set());
      handlers.get(channel).add(listener);
      return ipc;
    },
    once(channel, listener) {
      const wrapped = (...args) => {
        ipc.removeListener(channel, wrapped);
        listener(...args);
      };
      return ipc.on(channel, wrapped);
    },
    removeListener(channel, listener) {
      handlers.get(channel)?.delete(listener);
      return ipc;
    },
    removeAllListeners(channel) {
      if (channel) handlers.delete(channel);
      else handlers.clear();
      return ipc;
    },
    invoke: (channel, ...args) => request('invoke', channel, args, false),
    send: (channel, ...args) => {
      void request('send', channel, args, false).catch((error) => fault(error.message));
    },
    sendSync: (channel, ...args) => request('sendSync', channel, args, true),
    postMessage: (channel, ...args) => {
      void request('postMessage', channel, args, false).catch((error) => fault(error.message));
    }
  };
  ipc.off = ipc.removeListener;
  return {
    ipc,
    emit(message) {
      for (const callback of handlers.get('codex_desktop:message-for-view') || [])
        callback({ ports: [] }, message);
    },
    dispatch(channel, event, args) {
      for (const callback of [...(handlers.get(channel) || [])]) callback(event, ...args);
    }
  };
}
