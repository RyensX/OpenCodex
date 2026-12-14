import { projectOrdering } from './ordering.mjs';
import { reorderProjects } from './snapshots.mjs';

// 新版使用目录订阅，旧版等挂载完成后补读快照并请求同步。
export function connectProjects(projects, sidebar, send) {
  if (sidebar?.connect) return sidebar.connect(projects);
  let disposed = false;
  queueMicrotask(() => {
    if (disposed) return;
    const snapshot = sidebar?.read?.();
    if (snapshot) projects.observe(snapshot);
    Promise.resolve(
      send({ type: 'persisted-atom-sync-request', responsePriority: 'background' })
    ).catch(() => {});
  });
  return () => { disposed = true; };
}

// 订阅与旧版 IPC 共用同一个排序对象，只有旧版需要改写同步快照。
export function projectSession(enabled, sidebar, send) {
  const projects = projectOrdering(
    enabled,
    sidebar?.publish ?? ((message) => window.postMessage(message, location.origin))
  );
  const disconnect = connectProjects(projects, sidebar, send);
  return {
    update(next) {
      enabled = next;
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
      disconnect?.();
      projects.dispose();
    }
  };
}
