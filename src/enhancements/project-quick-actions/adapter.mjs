import { desktopStore, moduleCache } from '../../bridge/desktop-adapter.mjs';
import { projectItems } from './menu.mjs';

// 关联项目只提供本地 ID。沿用侧栏查询缓存，优先使用最近更新的目录表。
function localProjects(cache) {
  let projects, updated = -1;
  for (const query of cache.getAll()) {
    const [, operation, params] = query.queryKey;
    const { data, dataUpdatedAt } = query.state;
    const direct = operation === 'get-global-state' &&
      (params?.key === 'local-projects' || params === JSON.stringify({ key: 'local-projects' }));
    const value = direct ? data?.value :
      data?.globalStateEntries?.find(entry => entry.key === 'local-projects')?.value;
    if (value && dataUpdatedAt >= updated) {
      projects = value;
      updated = dataUpdatedAt;
    }
  }
  return projects;
}

// 两种侧栏项目都在菜单组件暴露 ref，项目数据则由不同的上层组件提供。
function projectMenu(row, cache) {
  const button = row.querySelector('[aria-haspopup="menu"]');
  if (!button) return;
  const keys = Object.keys(button);
  let fiber = button[keys.find(key => key.startsWith('__reactFiber$'))];
  if (fiber?.memoizedProps !== button[keys.find(key => key.startsWith('__reactProps$'))])
    fiber = fiber?.alternate;
  let ref;
  for (; fiber; fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (props?.getContextMenuItems) ref = props.ref;
    if (!ref?.current) continue;
    const group = props?.project ?? props?.group;
    const project = props?.linkedLocalProjectId
      ? localProjects(cache)?.[props.linkedLocalProjectId]
      : group?.projectKind && group;
    if (project) {
      const paths = project.rootPaths?.length ? project.rootPaths : [project.path].filter(Boolean);
      return { button, ref, paths, hostId: project.hostId };
    }
  }
}

export async function hostModules() {
  for (const script of document.scripts) {
    if (script.type !== 'module' || !script.src || new URL(script.src).host !== location.host) continue;
    const cache = moduleCache(await import(script.src));
    if (!cache) continue;
    let runtime, workspace;
    for (const record of Object.values(cache)) {
      const api = record?.exports;
      if (typeof api?.jsx === 'function' && api.jsxs && api.Fragment) runtime = api;
      if (typeof api?.openWorkspaceFile === 'function') workspace = api;
    }
    if (runtime) return { runtime, workspace };
  }
}

export function connect({ runtime, workspace }, copyPath) {
  const cache = desktopStore('unified-sidebar-project-order-v1').queryClient.getQueryCache();
  let activeButton, restore;
  function release() {
    restore?.();
    restore = undefined;
    activeButton = undefined;
  }
  function capture(event) {
    const row = event.target.closest?.('[data-app-action-sidebar-project-row]');
    if (!row) return;
    const menu = projectMenu(row, cache);
    if (!menu) return;
    const { button, ref, paths, hostId } = menu;
    const context = event.type === 'contextmenu';
    if (!context && !button.contains(event.target)) return;
    if (event.type === 'keydown' && !['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    release();
    const select = copyPath ?? (path => workspace.openWorkspaceFile({
      path, cwd: path, hostId, target: 'systemDefault'
    }));
    const extend = items => projectItems(items, paths, select);

    if (context) {
      // 右键菜单在打开前通过 actionsRef 读取描述符，选择回调交给宿主执行。
      const actions = ref.current;
      const original = actions.getContextMenuItems;
      const getItems = () => extend(original.call(actions));
      actions.getContextMenuItems = getItems;
      restore = () => {
        if (actions.getContextMenuItems === getItems) actions.getContextMenuItems = original;
      };
      return;
    }

    // “…”重新渲染时包装本项目的菜单工厂，同时处理打开前排队的异步列表。
    const original = runtime.jsx;
    function render(type, props, key) {
      if (props?.ref === ref && props.open && props.getContextMenuItems) {
        const getItems = props.getContextMenuItems;
        props = { ...props, getContextMenuItems: () => extend(getItems()) };
      } else if (Array.isArray(props?.items)) {
        const items = extend(props.items);
        if (items !== props.items) props = { ...props, items };
      }
      return original(type, props, key);
    }
    runtime.jsx = render;
    activeButton = button;
    restore = () => {
      if (runtime.jsx === render) runtime.jsx = original;
    };
  }
  const events = ['pointerdown', 'click', 'keydown', 'contextmenu'];
  for (const event of events) document.addEventListener(event, capture, true);
  return {
    sync() {
      if (activeButton && (!activeButton.isConnected || activeButton.getAttribute('aria-expanded') === 'false'))
        release();
    },
    dispose() {
      release();
      for (const event of events) document.removeEventListener(event, capture, true);
    }
  };
}
