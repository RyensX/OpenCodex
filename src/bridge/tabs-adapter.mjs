import { currentDesktopStore, loadedExports } from './desktop.mjs';
import { mergePanel, routeChanged, sharedPanel, sharedRoute } from './tab-state.mjs';

// 从原生内容标签注册表取得当前路由，避开后台保留的页面和已分离的窗口。
function routeRegistry(store) {
  for (const family of store.familyBindings.values()) {
    if (!(family instanceof Map)) continue;
    const value = family.get(null)?.value;
    if (typeof value?.getCurrentRoute === 'function' &&
        typeof value.getRouteForClientThreadId === 'function') return value;
  }
}

async function tabApi() {
  let controller, capture, restore, browserId, host, account;
  for (const item of await loadedExports()) {
    if (typeof item === 'function' && Object.getOwnPropertyDescriptor(item, 'length')?.value === 3) {
      // 恢复函数没有具名导出，按原生选项识别，避免绑定压缩后的模块和变量名。
      const source = Function.prototype.toString.call(item);
      if (source.includes('onlyMissingTabs') && source.includes('excludedBrowserTabIds') &&
          source.includes('.activateTab(')) restore = item;
    }
    if (!item || typeof item !== 'object') continue;
    if (Object.hasOwn(item, 'panelId') && item.panelId === 'right' && item.storedTabs$ &&
        typeof item.closeTab === 'function') controller = item;
    if (Object.hasOwn(item, 'captureThreadTabRouteCheckpoint')) capture = item.captureThreadTabRouteCheckpoint;
    if (Object.hasOwn(item, 'getThreadBrowserConversationId')) browserId = item.getThreadBrowserConversationId;
    if (Object.hasOwn(item, 'threadHostId$')) host = item.threadHostId$;
    if (Object.hasOwn(item, 'chatGptAuthenticatedAccountId$')) account = item.chatGptAuthenticatedAccountId$;
  }
  if (controller && capture && restore && browserId && host && account)
    return { controller, capture, restore, browserId, host, account };
}

function panelKey(scope, api) {
  return JSON.stringify([scope.get(api.account), scope.get(api.host), scope.value.conversationId]);
}

function panelView(scope, api, key, current) {
  const { controller, capture, restore, browserId } = api;
  function snapshot(view) {
    // 官方默认跳过单击预览。通过原生快照的路由覆盖参数补入，沿用实际顺序和面板开合状态。
    const preview = view.get(controller.storedTabs$).find(tab => tab.isPreview && sharedRoute(tab.durableRoute) &&
      tab.tabType.durableRoute?.shouldPersist?.(view, tab.durableRoute, tab.props) !== false);
    const overrides = preview && new Map([[preview.tabId, { ...preview.durableRoute, tabId: preview.tabId }]]);
    return { preview, checkpoint: capture(view, browserId(view), overrides) };
  }
  function read(view) {
    const { preview, checkpoint } = snapshot(view);
    const panel = sharedPanel(checkpoint);
    if (preview) panel.preview = preview.tabId;
    return panel;
  }
  async function apply(panel, disconnected) {
    const keep = new Set(panel.routes.map(route => route.tabId));
    const before = read(scope);
    for (const { tabId } of before.routes) {
      if (keep.has(tabId)) continue;
      const tab = scope.get(controller.tabById$, tabId);
      if (tab?.isClosable && !tab.hasUnsavedChanges)
        controller.closeTab(scope, tabId, { recordCloseUndo: false, skipPinned: true });
    }
    // 计划、Diff 等复用同一标签 ID，参数变化时交给原生恢复，保留本端未保存的编辑。
    const { checkpoint: local } = snapshot(scope);
    const right = local.topology.right;
    right.tabIds = scope.get(controller.tabIds$);
    const existing = new Set(right.tabIds);
    const previous = new Map(before.routes.map(route => [route.tabId, route]));
    const next = mergePanel(local, panel);
    const routes = panel.routes.filter(route => {
      if (!existing.has(route.tabId)) return true;
      const old = previous.get(route.tabId);
      // 同一侧栏聊天的改名由官方订阅更新，重新打开会重复绑定会话监听。
      if (!old || (old.kind === 'local-side-chat' && old.kind === route.kind)) return false;
      return routeChanged(old, route) && !scope.get(controller.tabById$, route.tabId)?.hasUnsavedChanges;
    });
    if (next.topology.right.open) next.topology.tabsHidden = false;
    const load = group => restore(scope, { ...next, routes: group }, disconnected, {
      onlyMissingTabs: !group.some(route => existing.has(route.tabId))
    });
    // PR 可能长期等待仓库授权。原生会同步插入占位并在完成时校验实例，其他操作无需等待授权。
    const requests = routes.filter(route => route.kind === 'pull-request');
    if (requests.length) void load(requests);
    const remaining = requests.length ? routes.filter(route => route.kind !== 'pull-request') : routes;
    if (!requests.length || remaining.length) await load(remaining);
    if (disconnected()) return;
    // 存档恢复会将子智能体选择重置为总览。跨窗口恢复沿用官方的父子会话校验和选中逻辑。
    const selected = routes.find(route => route.kind === 'subagents' && route.params?.selectedConversationId);
    if (selected) {
      const tab = scope.get(controller.tabById$, selected.tabId);
      // 批量恢复期间本端可能已经选中其他子会话，仅在仍为总览时补选。
      if (tab?.tabType.kind === selected.kind && tab.durableRoute.params.selectedConversationId == null)
        await tab.tabType.durableRoute.restore({
          scope, descriptor: selected, revealAndFocus: false, isDisconnected: disconnected, reason: 'conversation-transfer'
        });
      if (disconnected()) return;
    }
    if (before.preview && keep.has(before.preview) && panel.preview !== before.preview)
      controller.pinTab(scope, before.preview);
    // 每个面板只有一个临时预览位置，保留本端正在使用的预览。
    if (panel.preview && !existing.has(panel.preview) &&
        !scope.get(controller.storedTabs$).some(tab => tab.isPreview)) {
      const tab = scope.get(controller.tabById$, panel.preview);
      if (sharedRoute(tab?.durableRoute) && !tab.hasUnsavedChanges)
        scope.set(controller.tabById$, panel.preview, { ...tab, isPreview: true });
    }
  }
  return {
    key, current, apply, identity: scope.node.signalBindings,
    atom: 'thread-tab-routes-v1:' + encodeURIComponent(scope.value.conversationId),
    read: () => read(scope),
    activeId: () => scope.get(controller.activeTab$)?.tabId,
    hasTab: id => scope.get(controller.tabIds$).includes(id),
    watch: notify => scope.watch(view => {
      snapshot(view);
      notify();
    })
  };
}

// 路由注册表按页面挂载更新，只有切换会话时才重新绑定。标签变化走官方信号订阅。
export function followPanel(connect) {
  let store, registry, api, view, release, timer, stopped = false;
  let delay = 250;
  async function refresh() {
    let waiting = false;
    try {
      if (view?.current()) return;
      if (view) {
        release();
        view = release = registry = store = undefined;
      }
      store ??= currentDesktopStore();
      if (store) registry ??= routeRegistry(store);
      const scope = registry?.getCurrentRoute();
      if (scope?.value.routeKind !== 'local-thread') return;
      // 路由可能先于恢复模块挂载。能力齐全后才建立绑定，账号和宿主变化时重绑。
      waiting = !api;
      api ??= await tabApi();
      if (!api || stopped || registry.getCurrentRoute() !== scope) return;
      const key = panelKey(scope, api);
      const current = () => !stopped && registry?.getCurrentRoute() === scope && panelKey(scope, api) === key;
      const next = panelView(scope, api, key, current);
      release = connect(next);
      view = next;
    } finally {
      delay = !store || (waiting && !api) ? Math.min(8000, delay * 2) : 500;
      if (!stopped) timer = setTimeout(refresh, delay);
    }
  }
  void refresh();
  return () => {
    stopped = true;
    clearTimeout(timer);
    release?.();
  };
}
