import { walkValues } from '../shared/messages.mjs';
import { isUsageId } from '../shared/threads.mjs';
import { contextDetailsView } from './view.mjs';

const REFRESH_DELAY = 650;

export function contextDetails(initial, { readTokenUsage, schedule }) {
  let enabled = initial.enhancements.contextDetails === true;
  let started = false, active, timer;
  const liveCache = new Map();
  const view = contextDetailsView(schedule);

  async function refresh(entry) {
    if (entry !== active || !entry.threadId || !readTokenUsage) return;
    if (entry.pending) {
      entry.refresh = true;
      return;
    }
    entry.pending = true;
    try {
      const value = await readTokenUsage({ threadId: entry.threadId, contextDetails: true });
      if (Number.isInteger(value?.compactions)) entry.history = value;
    } catch {
      // 日志读取暂不可用时，浮层仍然显示原生窗口用量和实时缓存。
    } finally {
      entry.pending = false;
      if (entry === active) {
        schedule();
        if (entry.refresh) {
          entry.refresh = false;
          void refresh(entry);
        }
      }
    }
  }

  function clear() {
    clearTimeout(timer);
    active = undefined;
  }

  return {
    start() {
      started = true;
      if (enabled) view.start();
    },
    update(settings) {
      const next = settings.enhancements.contextDetails === true;
      if (enabled === next) return;
      enabled = next;
      if (enabled && started) view.start();
      if (!enabled) {
        clear();
        liveCache.clear();
        view.dispose();
      }
    },
    observe(value) {
      if (!enabled) return;
      walkValues(value, (item) => {
        const refreshEvent = item.method === 'thread/tokenUsage/updated' || item.method === 'turn/completed'
          || item.method === 'thread/compacted'
          || (item.method === 'item/completed' && item.params?.item?.type === 'contextCompaction');
        if (!refreshEvent || !isUsageId(item.params?.threadId)) return;
        const threadId = item.params.threadId.toLowerCase();
        const last = item.params.tokenUsage?.last;
        if (last?.inputTokens > 0 && Number.isFinite(last.cachedInputTokens)) {
          liveCache.set(threadId, { input: last.inputTokens, cached: last.cachedInputTokens });
        }
        if (active?.threadId === threadId) {
          schedule();
          clearTimeout(timer);
          // 日志落盘可能晚于通知，在短暂静默后合并刷新。
          const entry = active;
          timer = setTimeout(() => void refresh(entry), REFRESH_DELAY);
        }
      });
    },
    render() {
      if (!enabled) return;
      const target = view.target();
      if (!target) {
        clear();
        view.hide();
        return;
      }
      if (target.anchor !== active?.anchor || target.threadId !== active?.threadId) {
        clear();
        active = target;
        void refresh(active);
      }
      // 后台刷新时保留已有分类，只在首次读取期间显示加载提示。
      const loading = active.pending === true && !active.history?.breakdown;
      view.render(target, active.history, liveCache.get(target.threadId) ?? active.history?.cache, loading);
    },
    dispose() {
      clear();
      liveCache.clear();
      view.dispose();
    }
  };
}
