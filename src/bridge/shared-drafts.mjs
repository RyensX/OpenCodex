import { desktopStore, draftSignals } from './desktop-adapter.mjs';

const identitiesKey = 'draft-thread-identities-v1';
const bindingsKey = 'client-thread-bindings-v1';
const locations = ['new-conversation', 'panel-new-conversation'];
const isDraft = id => typeof id === 'string' && id.startsWith('client-new-thread:');

// 官方只在首次创建页面状态时读取共享 ID。另一端换稿后，同步已初始化的可写信号。
function followDrafts(store, identities, bindings, restore) {
  const recent = new Map();
  let disposed = false, scheduled = false;

  function sync() {
    scheduled = false;
    if (disposed) return;
    const shared = identities.get();
    const used = bindings.get();
    const entries = {};
    for (const location of locations) {
      const id = shared?.[location];
      if (!isDraft(id)) continue;
      const current = draftSignals(store, location).find(signal => isDraft(signal.get()));
      const local = current?.get();
      // 首次挂载也保留页面已有的草稿。绑定通知可能晚于 ID 回写，回退前重新检查候选。
      const candidates = [id, ...(recent.get(location) ?? []), local];
      const valid = [...new Set(candidates)].filter(value => isDraft(value) && !used?.[value]);
      recent.set(location, valid.slice(0, 2));
      const [next] = valid;
      if (!next) continue;
      if (next !== id) entries[location] = { expectedValue: id, value: next };
      if (current && local !== next) current.set(next);
    }
    // 只由桌面宿主纠正过期回写，按原值更新，保留期间其他页面写入的新 ID。
    if (restore && Object.keys(entries).length) restore(identitiesKey, entries);
  }

  function schedule() {
    // 等官方本次绑定和换稿结束后，再读取同一轮的最终状态。
    if (!scheduled) queueMicrotask(sync);
    scheduled = true;
  }
  const stopIdentities = identities.subscribe(schedule);
  const stopBindings = bindings.subscribe(schedule);
  schedule();
  return () => {
    disposed = true;
    stopIdentities();
    stopBindings();
  };
}

export function syncSharedDrafts(restore) {
  let stop, timer, store;
  // 网页启动早于宿主。逐步拉长查找间隔，避免流式输出时逐帧遍历 React 树。
  const delays = [100, 250, 500, 1000, 2000, 4000, 8000, 16000];
  function connect() {
    store ??= desktopStore(identitiesKey);
    const identities = store && draftSignals(store, identitiesKey)[0];
    const bindings = store && draftSignals(store, bindingsKey)[0];
    if (identities && bindings) {
      stop = followDrafts(store, identities, bindings, restore);
    } else if (delays.length) {
      timer = setTimeout(connect, delays.shift());
    } else {
      // 慢启动或登录后可能切换应用作用域，重新聚焦时再查找一次。
      store = undefined;
      window.addEventListener('focus', connect, { once: true });
    }
  }
  connect();
  return () => {
    clearTimeout(timer);
    window.removeEventListener('focus', connect);
    stop?.();
  };
}
