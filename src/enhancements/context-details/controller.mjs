import { costBreakdown } from '../shared/token-pricing.mjs';
import { observeContext } from './events.mjs';

const REFRESH_DELAY = 650;

// 只查询当前浮层关联的线程，合并连续刷新请求。
export function contextController({ initial, readTokenUsage, schedule, view }) {
  let enabled = initial.enhancements.contextDetails === true;
  const activePrices = settings => settings.enhancements.tokenUsage === true ? settings.tokenPrices : undefined;
  let prices = activePrices(initial);
  let started = false, active, timer;
  const liveCache = new Map();

  // 仅在日志或价格变化时重新计费，避免将逐次请求放入视图的渲染键。
  function updateCost(entry) {
    if (!entry?.history) return;
    entry.history.cost = prices && entry.calls?.length ? costBreakdown(entry.calls, prices.rates) : undefined;
  }

  async function refresh(entry) {
    if (entry !== active || !entry.threadId || !readTokenUsage) return;
    if (entry.pending) {
      entry.refresh = true;
      return;
    }
    entry.pending = true;
    try {
      const value = await readTokenUsage({ threadId: entry.threadId, contextDetails: true });
      if (Number.isInteger(value?.compactions)) {
        const { calls, ...history } = value;
        entry.calls = calls;
        entry.history = history;
        updateCost(entry);
      }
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
      const nextPrices = activePrices(settings);
      if (prices !== nextPrices) {
        prices = nextPrices;
        updateCost(active);
        if (active) schedule();
      }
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
      observeContext(value, (threadId, cache) => {
        if (cache) liveCache.set(threadId, cache);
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
