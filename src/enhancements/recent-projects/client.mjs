import { desktopSidebar } from './desktop.mjs';

// 新版侧栏使用目录订阅，旧版从桌面桥补读初始快照。
export default function projectsClient({ objects, remember }) {
  const sidebar = desktopSidebar(objects, remember) ?? {
    read: () => globalThis.electronBridge?.getInitialSidebarBootstrap?.()
  };
  return {
    provides: { sidebar },
    host: { subscribeProjectOrder: sidebar.subscribe }
  };
}
