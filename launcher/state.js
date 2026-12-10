// 后端快照和响应版本由此模块维护，视图通过实时绑定读取。
export let state,
  busy = false,
  pending = null,
  summaryAnchor = null;
export const dirty = new Set(),
  timeAnchors = new Map();
let actionRevision = 0,
  enhancementRevision = 0;
export function beginAction(action, id) {
  busy = true;
  actionRevision++;
  pending = { action, id };
}
export function endAction() {
  busy = false;
  pending = null;
}
export function savedEnhancements() {
  enhancementRevision++;
}
export function applySnapshot(value) {
  // 状态轮询不重置计时起点，避免 2 秒轮询打断每秒跳动。
  const now = performance.now();
  for (const [id, runtime] of Object.entries(value.runtimes)) {
    const anchor = timeAnchors.get(id);
    if (!runtime.running) timeAnchors.delete(id);
    else if (!anchor || anchor.startedAt !== runtime.startedAt)
      timeAnchors.set(id, {
        startedAt: runtime.startedAt,
        origin: now - runtime.uptimeSeconds * 1000
      });
  }
  if (!value.summary.runningInstances) summaryAnchor = null;
  else if (summaryAnchor === null) summaryAnchor = now - value.summary.uptimeSeconds * 1000;
  state = value;
}

// 轮询继续使用操作和设置两个版本号，忽略已经过期的状态响应。
export function createPolling({ invoke, render, notice, tickTimes }) {
  // 前台按秒刷新时间文字；后台撤销定时器，恢复时先向 Rust 校准。
  let clockTimer,
    pollTimer,
    refreshing = false;
  const foreground = () => document.visibilityState === 'visible' && document.hasFocus();
  async function refreshStatus() {
    if (busy || refreshing || !foreground()) return;
    refreshing = true;
    const revision = enhancementRevision,
      operation = actionRevision;
    try {
      const status = await invoke('status');
      if (!busy && operation === actionRevision && revision === enhancementRevision) render(status);
    } catch (error) {
      notice(String(error), true);
    } finally {
      refreshing = false;
    }
  }
  function syncForeground() {
    clearInterval(clockTimer);
    clearInterval(pollTimer);
    if (!foreground()) return;
    timeAnchors.clear();
    summaryAnchor = null;
    void refreshStatus();
    clockTimer = setInterval(tickTimes, 1000);
    pollTimer = setInterval(refreshStatus, 2000);
  }
  document.addEventListener('visibilitychange', syncForeground);
  window.addEventListener('focus', syncForeground);
  window.addEventListener('blur', syncForeground);
  return syncForeground;
}
