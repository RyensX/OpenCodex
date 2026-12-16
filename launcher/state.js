// 后端快照和响应版本由此模块维护，视图通过实时绑定读取。
export let state,
  busy = false,
  summaryAnchor = null;
export const pending = new Map(),
  dirty = new Set(),
  timeAnchors = new Map();
let actionRevision = 0,
  enhancementRevision = 0;
export function beginAction(action, id) {
  if (id) pending.set(id, action);
  else busy = true;
  actionRevision++;
}
export function endAction(id) {
  if (id) pending.delete(id);
  else busy = false;
  actionRevision++;
}
export function savedEnhancements() {
  enhancementRevision++;
}
// 保留比最近完整快照更新的增量，避免操作响应或轮询晚到时回退状态。
const updates = new Map();
function updateClock(id, runtime, now) {
  const anchor = timeAnchors.get(id);
  if (!runtime.running) timeAnchors.delete(id);
  else if (!anchor || anchor.startedAt !== runtime.startedAt)
    timeAnchors.set(id, {
      startedAt: runtime.startedAt,
      origin: now - runtime.uptimeSeconds * 1000
    });
}
function mergeRuntime(value, id, update) {
  const previous = value.runtimes[id];
  if (!previous) return;
  const { runtime, received } = update;
  const next = { ...previous, ...runtime };
  if (next.running) next.uptimeSeconds += (performance.now() - received) / 1000;
  value.runtimes[id] = next;
  const summary = value.summary;
  summary.runningInstances += Number(next.running) - Number(previous.running);
  summary.connectedInstances += Number(next.connection.phase === 'attached') -
    Number(previous.connection.phase === 'attached');
  summary.connections += next.clients - previous.clients;
  if (!summary.runningInstances) summary.uptimeSeconds = 0;
  else if (!summary.uptimeSeconds) summary.uptimeSeconds = next.uptimeSeconds;
}
function updateSummaryClock(value, now) {
  if (!value.summary.runningInstances) summaryAnchor = null;
  else if (summaryAnchor === null) summaryAnchor = now - value.summary.uptimeSeconds * 1000;
}
export function applySnapshot(value) {
  if (value === state) return true;
  if (value.revision < state?.revision) return false;
  for (const [id, update] of updates) {
    if (update.revision <= value.revision) updates.delete(id);
    else mergeRuntime(value, id, update);
  }
  const now = performance.now();
  for (const [id, runtime] of Object.entries(value.runtimes)) updateClock(id, runtime, now);
  updateSummaryClock(value, now);
  state = value;
  return true;
}

export function createPolling({ invoke, render, renderInstances, notice, tickTimes }) {
  let clockTimer, pollTimer, refreshing = false, queued = false, generation = 0;
  const visible = () => document.visibilityState === 'visible';
  const foreground = () => visible() && document.hasFocus();
  const changed = new Set();

  // 隐藏时每个实例只暂存最后一次变化，恢复可见时一次性应用。
  function flushChanges() {
    if (!visible() || !state || !changed.size) return;
    const now = performance.now();
    for (const id of changed) {
      const update = updates.get(id);
      if (!update || !state.runtimes[id]) continue;
      mergeRuntime(state, id, update);
      updateClock(id, state.runtimes[id], now);
    }
    updateSummaryClock(state, now);
    renderInstances(state, changed);
    changed.clear();
  }
  function onChange({ payload: { revision, runtimes } }) {
    for (const [id, runtime] of Object.entries(runtimes)) {
      if (revision <= state?.revision || revision <= updates.get(id)?.revision) continue;
      updates.set(id, { revision, runtime, received: performance.now() });
      changed.add(id);
    }
    flushChanges();
  }

  async function refreshStatus() {
    if (!foreground()) return;
    if (refreshing) {
      queued = true;
      return;
    }
    refreshing = true;
    const revision = enhancementRevision, operation = actionRevision, current = generation;
    try {
      const status = await invoke('status');
      if (current === generation && foreground() && operation === actionRevision && revision === enhancementRevision)
        render(status);
    } catch (error) {
      notice(String(error), true);
    } finally {
      refreshing = false;
      if (queued) {
        queued = false;
        void refreshStatus();
      }
    }
  }
  function syncForeground(initial = false) {
    flushChanges();
    if (!foreground()) {
      generation++;
      clearInterval(clockTimer);
      clearInterval(pollTimer);
      clockTimer = pollTimer = undefined;
      queued = false;
      return;
    }
    // visibilitychange 和 focus 可能连续触发，同一次恢复只请求一次。
    if (pollTimer !== undefined && (initial || refreshing)) return;
    if (!initial) {
      timeAnchors.clear();
      summaryAnchor = null;
      void refreshStatus();
    }
    clockTimer ??= setInterval(tickTimes, 1000);
    pollTimer ??= setInterval(refreshStatus, 2000);
  }
  document.addEventListener('visibilitychange', () => syncForeground());
  window.addEventListener('focus', () => syncForeground());
  window.addEventListener('blur', () => syncForeground());
  void window.__TAURI__?.event.listen('instances-changed', onChange);
  return syncForeground;
}
