// 实时同步与存档共用排除规则。交互式终端、浏览器和新建页草稿属于窗口，后台终端由宿主按 ID 恢复。
const privateKinds = new Set(['terminal', 'browser', 'workspace-new-tab']);
const privateRoute = route => privateKinds.has(route.kind);
export const sharedRoute = route => typeof route?.kind === 'string' && !privateRoute(route);
export const routeChanged = (before, after) => before.kind !== after.kind ||
  before.payloadVersion !== after.payloadVersion || JSON.stringify(before.params) !== JSON.stringify(after.params);
const threadKey = /^thread-tab-routes-v1:[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const empty = {
  version: 1,
  routes: [],
  topology: {
    focusArea: 'main', rightPanelFullWidth: false,
    right: { tabIds: [], open: false, activeTabId: null }
  }
};

// 切换到窗口私有标签不会改变另一端的选中项，也无需回写宿主存档。
export function panelChanged(previous, panel) {
  return previous.preview !== panel.preview ||
    (panel.active != null && previous.active !== panel.active) ||
    (panel.routes.length > 0 && previous.open !== panel.open) ||
    JSON.stringify(previous.routes) !== JSON.stringify(panel.routes);
}

export function sharedPanel(checkpoint) {
  const right = checkpoint.topology.right;
  const routes = new Map(checkpoint.routes.filter(sharedRoute)
    .map(route => [route.tabId, route]));
  return {
    routes: right.tabIds.filter(id => routes.has(id)).map(id => routes.get(id)),
    active: routes.has(right.activeTabId) ? right.activeTabId : null,
    open: right.open && routes.size > 0
  };
}

// 仅替换共享标签占用的位置，本地其他标签保持相对顺序与内容。
export function mergePanel(local, panel) {
  const topology = local.topology, right = topology.right;
  const shared = new Set(sharedPanel(local).routes.map(route => route.tabId));
  const own = local.routes.filter(route => !shared.has(route.tabId));
  const ids = panel.routes.map(route => route.tabId);
  let index = 0;
  const tabIds = [];
  for (const id of right.tabIds) {
    if (!shared.has(id)) tabIds.push(id);
    else if (index < ids.length) tabIds.push(ids[index++]);
  }
  tabIds.push(...ids.slice(index));
  const activeTabId = panel.active ?? (tabIds.includes(right.activeTabId) ? right.activeTabId : tabIds[0] ?? null);
  const open = ids.length > 0 ? panel.open : right.open && tabIds.length > 0;
  return {
    ...local,
    routes: [...own, ...panel.routes],
    topology: { ...topology, right: { tabIds, activeTabId, open } }
  };
}

// 只处理已知的单右栏协议。旧版底栏迁移、记录补丁和其他调用形状交回原生服务。
function checkpoint(value) {
  const right = value?.topology?.right;
  return value?.version === 1 && value.topology?.bottom == null &&
    Array.isArray(right?.tabIds) && typeof right.open === 'boolean' &&
    Array.isArray(value.routes) && value.routes.every(route =>
      typeof route?.kind === 'string' && typeof route.tabId === 'string');
}
function accepts(args) {
  const [key, value, patch] = args;
  return args.length >= 2 && args.length <= 3 && patch == null &&
    typeof key === 'string' && threadKey.test(key) && (value == null || checkpoint(value));
}

// 仅替换当前窗口的私有标签，其余路由、布局、标题和扩展字段保持原样。
function withPrivateTabs(value, local) {
  const source = value ?? empty;
  const hidden = new Set(source.routes.filter(privateRoute).map(r => r.tabId));
  const own = local?.routes.filter(privateRoute) ?? [];
  if (!hidden.size && !own.length) return value;
  const topology = { ...source.topology };
  const right = topology.right;
  const tabIds = right.tabIds.filter(id => !hidden.has(id));
  const ownIds = new Set(own.map(r => r.tabId));
  const titles = { ...topology.tabTitles };
  for (const id of hidden) delete titles[id];
  if (own.length) {
    local.topology.right.tabIds.forEach((id, index) => {
      if (!ownIds.has(id)) return;
      tabIds.splice(index, 0, id);
      if (local.topology.tabTitles?.[id]) titles[id] = local.topology.tabTitles[id];
    });
  }
  if (topology.tabTitles || Object.keys(titles).length) topology.tabTitles = titles;
  if (hidden.has(topology.sidePanelContentTabId)) topology.sidePanelContentTabId = null;
  const activeTabId = [right.activeTabId, local?.topology.right.activeTabId].find(id => tabIds.includes(id));
  const open = tabIds.some(id => !ownIds.has(id)) ? right.open : !!own.length && local.topology.right.open;
  topology.right = { ...right, tabIds, activeTabId: activeTabId ?? null, open };
  return { ...source, routes: [...source.routes.filter(r => !hidden.has(r.tabId)), ...own], topology };
}

export function desktopTabState() {
  const local = new Map(), updated = new Map(), saving = new Map();
  let hydrated;
  const ready = new Promise(resolve => { hydrated = resolve; });
  function observe(key, value) {
    if (!threadKey.test(key)) return;
    if (checkpoint(value)) local.set(key, value);
    else {
      local.delete(key);
      updated.delete(key);
    }
  }
  return {
    ready, accepts,
    read: key => updated.get(key) ?? sharedPanel(local.get(key) ?? empty),
    get pending() { return updated.size > 0 || saving.size > 0; },
    updated: key => updated.get(key),
    applied(key, panel) {
      if (updated.get(key) === panel) updated.delete(key);
    },
    observe(message) {
      if (message?.state) {
        local.clear();
        if (message.canWritePrimaryWindowTabPersistence === false) saving.clear();
        for (const key of updated.keys())
          if (!Object.hasOwn(message.state, key) || message.canWritePrimaryWindowTabPersistence === false)
            updated.delete(key);
        for (const key of Object.keys(message.state)) observe(key, message.state[key]);
        hydrated();
      } else if (typeof message?.key === 'string') observe(message.key, message.value);
    },
    // 打开文件会连续写入标签和选中项，较早的回执不能覆盖较新的页面状态。
    async save(key, value, changed, write) {
      const next = withPrivateTabs(value, local.get(key));
      if (!changed && value != null) return write(next);
      const request = Symbol();
      saving.set(key, request);
      try {
        const result = await write(next);
        if (saving.get(key) === request) {
          observe(key, next);
          updated.set(key, sharedPanel(value ?? empty));
        }
        return result;
      } finally {
        if (saving.get(key) === request) saving.delete(key);
      }
    }
  };
}

export function webTabState() {
  const web = new Map();
  const privateDesktop = new Set();
  function receive(key, value) {
    privateDesktop.delete(key);
    if (value != null && !checkpoint(value)) {
      web.delete(key);
      return value;
    }
    if (value?.routes.some(privateRoute)) privateDesktop.add(key);
    const next = withPrivateTabs(value, web.get(key));
    if (next == null) web.delete(key);
    else web.set(key, next);
    return next;
  }
  return {
    incoming(message) {
      if (message?.state) {
        const original = message.state;
        let state = original;
        for (const key of new Set([...web.keys(), ...Object.keys(original)])) {
          if (!threadKey.test(key)) continue;
          const next = receive(key, original[key]);
          if (next === original[key]) continue;
          if (state === original) state = { ...original };
          state[key] = next;
        }
        return state === original ? message : { ...message, state };
      }
      if (typeof message?.key !== 'string' || !threadKey.test(message.key) ||
          !Object.hasOwn(message, 'value')) return message;
      const value = receive(message.key, message.value);
      return value === message.value ? message : { ...message, value };
    },
    outgoing(args) {
      if (!accepts(args)) return;
      const [key, value] = args;
      const previous = web.get(key);
      if (value == null) web.delete(key);
      else web.set(key, value);
      const changed = panelChanged(sharedPanel(previous ?? empty), sharedPanel(value ?? empty));
      const privateTabs = value?.routes.some(privateRoute) || previous?.routes.some(privateRoute);
      if (!changed && !privateTabs && !privateDesktop.has(key)) return;
      const projected = withPrivateTabs(value);
      // 只有剔除私有标签后完全相同才省略写入，布局、标题等独立更新仍交给宿主。
      if (!changed && privateTabs && JSON.stringify(projected) === JSON.stringify(withPrivateTabs(previous)))
        return { localOnly: true };
      return { changed, args: [key, projected, ...args.slice(2)] };
    }
  };
}
