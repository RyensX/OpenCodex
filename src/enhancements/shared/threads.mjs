export const isUsageId = (value) => /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);

// 本机会话由路由标识，旧版界面也可以从侧栏当前项取得同一标识。
export function currentThreadId() {
  const path = location.pathname.match(/\/(?:local|thread|conversation)\/([^/]+)/)?.[1];
  if (isUsageId(path)) return path.toLowerCase();
  const selected = document.querySelector('[data-app-action-sidebar-thread-active="true"]');
  const id = selected?.dataset.appActionSidebarThreadId?.replace(/^local:/, '');
  const host = selected?.dataset.appActionSidebarThreadHostId;
  return (!host || host === 'local') && isUsageId(id) ? id.toLowerCase() : null;
}
