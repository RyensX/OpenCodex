const cancelled = () => new DOMException('Copy cancelled', 'AbortError');

// 同一设备只保留最新复制操作；富文本读取与文本回退共享同一个令牌。
export function createCopyOperations(active = () => true) {
  let revision = 0, latest, disposed = false;
  return {
    begin() {
      if (disposed || !active()) throw cancelled();
      latest?.cancel();
      const version = ++revision, listeners = new Set();
      const operation = {
        current: () => !disposed && active() && revision === version,
        cancel() {
          if (revision !== version) return;
          revision++;
          const callbacks = [...listeners];
          listeners.clear();
          for (const callback of callbacks) callback();
        },
        onCancel(callback) {
          if (!operation.current()) { callback(); return () => {}; }
          listeners.add(callback);
          return () => listeners.delete(callback);
        }
      };
      latest = operation;
      return operation;
    },
    dispose() { disposed = true; latest?.cancel(); latest = undefined; }
  };
}
