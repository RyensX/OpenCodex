import { agentBreakdown } from '../shared/agent-usage.mjs';
import { costBreakdown } from '../shared/token-pricing.mjs';
import { observeContext } from './events.mjs';

const REFRESH_DELAY = 650;

// 只查询当前浮层关联的线程，合并连续刷新请求。
export function contextController({ initial, readTokenUsage, schedule, view }) {
  let includeSubagents = initial.contextDetailsIncludeSubagents ?? true;
  let enabled = initial.enhancements.contextDetails === true;
  const activePrices = settings => settings.enhancements.tokenUsage === true ? settings.tokenPrices : undefined;
  let prices = activePrices(initial);
  let started = false, active, timer;
  const liveCache = new Map();

  // 仅在日志或价格变化时重新计费，避免将逐次请求放入视图的渲染键。
  function updateCost(entry) {
    if (!entry?.history) return;
    if (entry.agentCalls?.length) {
      entry.history.agents = agentBreakdown(entry.main, entry.agentCalls, prices?.rates);
    }
    entry.history.cost = prices && entry.calls?.length ? costBreakdown(entry.calls, prices.rates) : undefined;
  }

  async function refresh(entry) {
    if (entry !== active || !entry.threadId || !readTokenUsage) return;
    if (entry.pending) {
      entry.refresh = true;
      return;
    }
    const wasRunning = entry.history?.runningAgents;
    entry.pending = true;
    if (includeSubagents) entry.changed = new Set();
    try {
      const value = await readTokenUsage({ threadId: entry.threadId, contextDetails: true, includeSubagents });
      if (Number.isInteger(value?.compactions)) {
        const { calls, agentCalls, ...history } = value;
        entry.main = calls;
        entry.agentCalls = agentCalls;
        entry.calls = agentCalls?.length ? calls.concat(agentCalls) : calls;
        entry.history = history;
        updateCost(entry);
      }
    } catch {
      // 日志读取暂不可用时，浮层仍然显示原生窗口用量和实时缓存。
    } finally {
      entry.pending = false;
      // 子线程可能在首次回包前完成，按新映射核对查询期间的通知。
      const changed = entry.history?.agentThreads?.some(id => entry.changed?.has(id));
      entry.changed = undefined;
      if (entry === active) {
        schedule();
        // 主线程等待期间可能没有通知，浮层打开时继续读取子线程进度。
        if (entry.history?.missingAgents) entry.retries = (entry.retries ?? 0) + 1;
        else entry.retries = 0;
        if (entry.refresh) {
          entry.refresh = false;
          void refresh(entry);
        } else if (changed || wasRunning || entry.history?.runningAgents || entry.retries > 0) {
          clearTimeout(timer);
          const polling = entry.retries > 3 && !entry.history?.runningAgents ? 30000 : 2500;
          timer = setTimeout(() => void refresh(entry), changed ? REFRESH_DELAY : polling);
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
      if (includeSubagents !== (settings.contextDetailsIncludeSubagents ?? true)) {
        includeSubagents = settings.contextDetailsIncludeSubagents ?? true;
        clear();
        schedule();
      }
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
        active?.changed?.add(threadId);
        if (active?.threadId === threadId || active?.history?.agentThreads?.includes(threadId)) {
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
      // 实时通知只含主线程累计值，合并时用同一批请求计算命中率。
      const cache = active.history?.agents?.cache ?? liveCache.get(target.threadId) ?? active.history?.cache;
      view.render(target, active.history, cache, loading, includeSubagents);
    },
    dispose() {
      clear();
      liveCache.clear();
      view.dispose();
    }
  };
}
