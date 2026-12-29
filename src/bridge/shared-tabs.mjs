import { followPanel } from './tabs-adapter.mjs';
import { desktopTabState, panelChanged, routeChanged, sharedRoute } from './tab-state.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const ids = panel => panel.routes.map(route => route.tabId);
const byId = panel => new Map(panel.routes.map(route => [route.tabId, route]));

// 合并连续操作后再比较参数。跨端只附带变化的 ID，避免重复发送旧路由内容。
function baseline(previous, panel) {
  const old = byId(previous);
  const changed = panel.routes.filter(route => old.has(route.tabId) && routeChanged(old.get(route.tabId), route));
  return {
    ids: ids(previous), active: previous.active, open: previous.open, preview: previous.preview,
    changed: changed.map(route => route.tabId)
  };
}

// 等原生恢复完成后再读取最终状态，避免把加载占位、激活和排序过程回传。
function connectView(view, join) {
  let stopped = false, applying = false, pending, previous, activeId;
  function remember() {
    previous = view.read();
    activeId = view.activeId();
  }
  remember();
  const disconnected = () => stopped || !view.current();
  async function receive(panel) {
    pending = panel;
    if (applying) return;
    applying = true;
    try {
      while (pending && !disconnected()) {
        const next = pending;
        pending = undefined;
        if (!panelChanged(view.read(), next)) continue;
        // 官方同步插入占位标签，再异步加载内容。以插入后的列表为基线，保留等待期间的操作。
        const operation = view.apply(next, disconnected);
        const started = view.read();
        await operation;
        if (disconnected()) return;
        const actual = view.read();
        // 恢复期间用户也可能在同一标签内改选，跳过原生恢复到目标参数本身产生的变化。
        const initial = byId(started), target = byId(next);
        const edited = actual.routes.some(r => initial.has(r.tabId) && target.has(r.tabId) &&
          routeChanged(initial.get(r.tabId), r) && routeChanged(target.get(r.tabId), r));
        if (edited || !same(ids(started), ids(actual)) || started.active !== actual.active || started.open !== actual.open) {
          if (pending) pending = combine(pending, actual, baseline(started, actual));
          link.publish(actual, started);
        }
      }
    } finally {
      if (!disconnected()) remember();
      applying = false;
    }
  }
  const link = join(view.key, previous, receive);
  let scheduled = false;
  const unwatch = view.watch(() => {
    if (scheduled || applying) return;
    scheduled = true;
    // 等关闭、激活和排序在当前轮次内完成，合并同一次操作引发的连续通知。
    queueMicrotask(() => {
      scheduled = false;
      if (applying || disconnected()) return;
      let before = previous;
      const closedLocal = before.active == null && activeId != null && !view.hasTab(activeId);
      remember();
      // 私有标签关闭后原生自动选回相邻标签，不切走另一端的工作区。新打开的共享标签仍需激活。
      if (closedLocal && previous.active != null && same(ids(before), ids(previous)))
        before = { ...before, active: previous.active };
      if (panelChanged(before, previous)) link.publish(previous, before);
    });
  });
  return () => {
    stopped = true;
    unwatch();
    link.leave(previous);
  };
}

// 两端同时增删时，只关闭发送端曾看见的标签，保留另一端刚打开的文件。
function combine(current, panel, before) {
  const known = new Set(before.ids), changed = new Set(before.changed);
  const existing = byId(current);
  // 计划、Diff 等会复用标签 ID。离线期间仅调整顺序或选中项时，保留对端更新后的参数。
  const merged = panel.routes.map(route => known.has(route.tabId) && !changed.has(route.tabId)
    ? existing.get(route.tabId) ?? route : route);
  const incoming = new Map(merged.map(route => [route.tabId, route]));
  // 只关闭后台标签时，使用接收端的最新顺序，避免离线快照撤销另一端的拖动。
  const kept = before.ids.filter(id => incoming.has(id));
  const routes = same(kept, ids(panel))
    ? current.routes.filter(r => !known.has(r.tabId) || incoming.has(r.tabId))
        .map(r => incoming.get(r.tabId) ?? r)
    : [
        ...merged.filter(r => !known.has(r.tabId) || existing.has(r.tabId)),
        ...current.routes.filter(r => !known.has(r.tabId) && !incoming.has(r.tabId))
      ];
  // 离线期间另一端可能选中了新文件。只应用本次操作实际改变的选中项和开合状态。
  const selected = panel.active !== before.active;
  // 空选中项代表私有标签。回执也应保留本地终端焦点，不能用上次共享的文件覆盖。
  const active = panel.active == null || selected ? panel.active : current.active;
  const open = panel.open !== before.open || selected ? panel.open : current.open;
  const preview = panel.preview !== before.preview ? panel.preview : current.preview;
  const visible = new Set(routes.map(r => r.tabId));
  return {
    routes, active: visible.has(active) ? active : null,
    open: routes.length > 0 && (panel.routes.length ? open : current.open),
    ...(visible.has(preview) && { preview })
  };
}

// 网页只提供可共享的路由，禁止私有标签参与恢复、排序或选中。
function sharedOnly(panel) {
  const routes = panel.routes.filter(sharedRoute);
  const allowed = new Set(routes.map(route => route.tabId));
  const active = allowed.has(panel.active) ? panel.active : null;
  return { routes, active, open: panel.open, ...(allowed.has(panel.preview) && { preview: panel.preview }) };
}

// 仅在当前实例内维护正在查看的会话，最后一个视图退出后交回原生存档。
export function sharedTabs(releaseIdlePanels) {
  const sessions = new Map();
  const archive = desktopTabState();
  function join(key, initial, receive, web = false) {
    let session = sessions.get(key);
    if (!session) {
      session = { panel: initial, listeners: new Set() };
      sessions.set(key, session);
    }
    // 重新进入的原生页面会保留旧标签，首帧以在线视图或桌面存档为准。
    if (web || session.panel !== initial) receive(session.panel, 0);
    session.listeners.add(receive);
    return {
      publish(panel, previous, sequence) {
        const before = web ? previous : baseline(previous, panel);
        session.panel = combine(session.panel, panel, before);
        // 广播关闭后台标签或调整顺序时不抢走其他窗口的终端焦点。
        // 发送端仍需收到合并后的选中项，才能追上离线期间的切换。
        const update = panel.active === before.active ? { ...session.panel, active: null } : session.panel;
        for (const listener of session.listeners) {
          if (listener !== receive) listener(update);
          else if (web || !same(panel, session.panel)) listener(session.panel, sequence);
        }
      },
      leave() {
        session.listeners.delete(receive);
        if (!session.listeners.size) sessions.delete(key);
      }
    };
  }
  let desktop;
  const dispose = followPanel(view => {
    desktop = view;
    const stop = connectView(view, (key, initial, receive) => {
      // 桌面切走期间网页可能已改过存档并离开，旧页面重新挂载时补上这次变化。
      const saved = archive.updated(view.atom);
      if (saved && !sessions.has(key)) {
        // 异步恢复期间切走时保留存档，下一次挂载继续应用。
        receive(saved).then(() => {
          if (view.current()) archive.applied(view.atom, saved);
        }).finally(releaseIdlePanels);
      } else if (saved) archive.applied(view.atom, saved);
      return join(key, saved ?? initial, receive);
    });
    return () => {
      desktop = undefined;
      stop();
    };
  });
  return {
    join(key, initial, receive) {
      const link = join(key, initial, receive, true);
      return {
        leave: link.leave,
        publish: (panel, before, sequence) => link.publish(sharedOnly(panel), before, sequence)
      };
    },
    archive, dispose,
    owns: atom => desktop?.atom === atom && desktop.current()
  };
}

export function followWebTabs(subscribe, current) {
  const retained = new WeakMap();
  return followPanel(view => connectView(view, (key, initial, receive) => {
    let sequence = 0, sent, queued, stopped = false;
    let first = true;
    function flush() {
      if (sent || !queued || stopped) return;
      const change = sent = { ...queued, sequence: ++sequence };
      queued = undefined;
      current().then(services => {
        if (!stopped && view.current() && sent === change)
          return services.openCodexPanels.publish(key, change.panel, baseline(change.before, change.panel), change.sequence);
      }).catch(() => {
        if (sent === change) requeue();
      });
    }
    function requeue() {
      if (!sent) return;
      queued = { panel: queued?.panel ?? sent.panel, before: sent.before };
      sent = undefined;
    }
    // 0 是订阅首帧。等待本次提交的确认期间，较早的远端快照不能覆盖本地操作。
    const leave = subscribe(['openCodexPanels', 'subscribe'], [key, view.atom, (panel, ack) => {
      if (ack === 0) {
        requeue();
        // 首次绑定前用户可能已经打开文件。只补入新开的项，缓存页里曾有的项服从最新状态。
        if (first && !queued) {
          const known = new Set([...(retained.get(view.identity) ?? []), ...ids(panel)]);
          const added = initial.routes.filter(route => !known.has(route.tabId));
          if (added.length) {
            const latest = { ...panel, routes: [...panel.routes, ...added] };
            if (added.some(route => route.tabId === initial.active)) {
              latest.active = initial.active;
              latest.open = initial.open;
            }
            if (added.some(route => route.tabId === initial.preview)) latest.preview = initial.preview;
            queued = { panel: latest, before: panel };
          }
        }
        first = false;
      } else if (sent && ack !== sent.sequence) return;
      else sent = undefined;
      if (queued) flush();
      else return receive(panel);
    }]);
    return {
      publish(panel, before) {
        queued = { panel, before: queued?.before ?? before };
        flush();
      },
      leave(previous) {
        stopped = true;
        retained.set(view.identity, ids(previous));
        leave();
      }
    };
  }));
}
