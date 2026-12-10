import { projectOrdering } from './ordering.mjs';
import { reorderProjects } from './snapshots.mjs';

// 新版桌面和网页共享宿主的侧栏订阅，旧版继续通过 IPC 接收快照。
export function recentProjects(initial, { send, sidebar }) {
  let enabled = initial.enhancements.recentProjects,
    disposed = false;
  const projects = projectOrdering(
    enabled,
    sidebar?.publish ?? ((message) => window.postMessage(message, location.origin))
  );
  const disconnect = sidebar?.connect?.(projects);
  if (!sidebar?.connect)
    queueMicrotask(() => {
      if (disposed) return;
      const snapshot = sidebar?.read?.();
      if (snapshot) projects.observe(snapshot);
      Promise.resolve(
        send({ type: 'persisted-atom-sync-request', responsePriority: 'background' })
      ).catch(() => {});
    });
  return {
    update(value) {
      enabled = value.enhancements.recentProjects;
      projects.update(enabled);
    },
    render: sidebar?.followCatalog,
    outgoing(value) {
      projects.observe(value);
    },
    observe(value) {
      projects.observe(value);
      if (enabled && !sidebar?.connect) reorderProjects(value);
    },
    dispose() {
      disposed = true;
      disconnect?.();
      projects.dispose();
    }
  };
}
