import { connect, hostModules } from './adapter.mjs';

// 网页启动时宿主模块还在加载，等侧栏项目挂载后再查找菜单运行时。
export default function create({ settings, id, copyProjectPath, schedule }) {
  let enabled = settings.enhancements[id], connection, loading;
  function dispose() {
    enabled = false;
    connection?.dispose();
    connection = undefined;
  }
  return {
    render() {
      if (connection) return connection.sync();
      if (!enabled || loading || !document.querySelector('[data-app-action-sidebar-project-row]')) return;
      loading = hostModules().then(host => {
        if (enabled && host) connection = connect(host, copyProjectPath);
        loading = undefined;
      });
    },
    update(next) {
      enabled = next.enhancements[id];
      if (enabled) schedule();
      else dispose();
    },
    dispose
  };
}
