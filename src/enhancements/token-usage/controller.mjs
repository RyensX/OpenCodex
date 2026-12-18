import { agentBreakdown } from '../shared/agent-usage.mjs';
import { estimateCosts } from '../shared/token-pricing.mjs';
import { collectUsage } from './logic.mjs';
import { isUsageId } from '../shared/threads.mjs';
import { renderBadge } from './badge.mjs';

const RETRY_DELAYS = [1200, 3000, 8000];
const UPDATE_DELAY = 500;
const EMPTY_RATES = {};

// 控制器按可见轮次合并查询，维护缓存并将结果交给标签视图。
export function usageController({ initial, readTokenUsage, schedule, view }) {
  const usage = new Map(), costs = new Map();
  let includeSubagents = initial.tokenUsageIncludeSubagents ?? true;
  let enabled = initial.enhancements.tokenUsage;
  let prices = initial.tokenPrices, visible = new Set();
  let timer, disposed = false;
  const refresh = (entry, at) => {
    entry.next = at;
    entry.version++;
    entry.attempts = 0;
    schedule();
  };

  async function query(threadId, batch) {
    const requested = batch.map(entry => ({ entry, version: entry.version }));
    for (const { entry } of requested) {
      entry.pending = true;
      if (includeSubagents) entry.changed = new Set();
      entry.attempts++;
    }
    let readings;
    try {
      readings = await readTokenUsage({ threadId, includeSubagents, turnIds: batch.map(entry => entry.id) });
    } catch {
      readings = {};
    }
    if (disposed) return;
    for (const { entry, version } of requested) {
      if (usage.get(entry.id) !== entry) continue;
      entry.pending = false;
      const calls = readings[entry.id] ?? [];
      const agents = readings.agentCalls?.[entry.id];
      const hasUsage = calls.length || agents?.length;
      if (hasUsage || readings.agentThreads?.[entry.id]) entry.threads = readings.agentThreads?.[entry.id];
      // 首次查询期间尚无子线程映射，收到回包后再匹配这段时间的通知。
      if (entry.threads?.some(id => entry.changed?.has(id))) refresh(entry, Date.now() + UPDATE_DELAY);
      entry.changed = undefined;
      if (hasUsage || readings.missingAgents) entry.missingAgents = readings.missingAgents?.includes(entry.id);
      if (hasUsage) {
        entry.main = calls;
        entry.agentCalls = agents;
        entry.calls = entry.agentCalls?.length ? calls.concat(entry.agentCalls) : calls;
        entry.durationMsWithoutTools = readings.durationsMsWithoutTools?.[entry.id];
        costs.delete(entry.id);
      }
      if (entry.version === version) {
        const retry = RETRY_DELAYS[entry.attempts - 1];
        // 子线程可在主回复完成后继续生成，只有可见轮次会触发下一次读取。
        const running = readings.runningAgents?.includes(entry.id) ?? false;
        // 完成事件可能早于最后一条请求落盘，结束后再核对一次。
        if (running || entry.running) {
          entry.next = Date.now() + 2500;
          entry.attempts = 0;
        } else {
          const complete = hasUsage && !entry.missingAgents;
          const delay = retry ?? (entry.missingAgents ? 30000 : Infinity);
          entry.next = complete ? Infinity : Date.now() + delay;
        }
        entry.running = running;
      }
    }
    schedule();
  }

  return {
    start: view.start,
    update(value) {
      const next = value.tokenUsageIncludeSubagents ?? true;
      if (includeSubagents !== next || (enabled && !value.enhancements.tokenUsage)) {
        includeSubagents = next;
        schedule();
        usage.clear();
        costs.clear();
      }
      enabled = value.enhancements.tokenUsage;
      // 价格刷新只淘汰派生的费用，内存里的原始用量可直接重算。
      if (prices?.updatedAt !== value.tokenPrices?.updatedAt) costs.clear();
      prices = value.tokenPrices;
    },
    observe(value) {
      if (!enabled || usage.size === 0) return;
      const at = Date.now() + UPDATE_DELAY;
      // 子线程事件使用自己的轮次 ID，只触发父轮次重读，不将子线程实时值写入父轮次。
      const changed = new Set();
      const updates = collectUsage(value, params => {
        if (params?.threadId) changed.add(params.threadId);
        const entry = usage.get(params?.turn?.id ?? params?.turnId);
        if (entry) refresh(entry, at);
      });
      for (const item of updates) {
        changed.add(item.threadId);
        const entry = usage.get(item.turnId);
        if (!entry) continue;
        entry.live = item;
        refresh(entry, at);
      }
      if (includeSubagents && changed.size) {
        for (const entry of usage.values()) {
          if (entry.changed) {
            for (const id of changed) entry.changed.add(id);
          } else if (entry.threads?.some(id => changed.has(id))) refresh(entry, at);
        }
      }
    },
    render() {
      clearTimeout(timer);
      const targets = view.visible(enabled);
      const showing = new Set(), batches = new Map();
      const now = Date.now();
      let next = Infinity, tooltipTarget, tooltipRows;
      for (const { id, threadId, badge } of targets) {
        const first = !showing.has(id);
        showing.add(id);
        let entry = usage.get(id);
        if (!entry) {
          entry = { id, includeSubagents, version: 0, attempts: 0, next: now };
          usage.set(id, entry);
        } else if (first && !visible.has(id) && (!entry.calls || entry.missingAgents) && !entry.pending) {
          entry.attempts = 0;
          entry.next = now;
        }
        const canQuery = readTokenUsage && isUsageId(id);
        if (first && canQuery && !entry.pending) {
          if (entry.next <= now) {
            // 实时用量事件直接标明了该轮所属的会话。
            const owner = isUsageId(entry.live?.threadId) ? entry.live.threadId : threadId;
            if (!batches.has(owner)) batches.set(owner, []);
            batches.get(owner).push(entry);
          } else {
            next = Math.min(next, entry.next);
          }
        }
        if (entry.calls && !costs.has(id)) {
          entry.agents = entry.agentCalls?.length ? agentBreakdown(entry.main, entry.agentCalls, prices?.rates) : undefined;
          costs.set(id, estimateCosts(entry.calls, prices?.rates ?? EMPTY_RATES));
        }
        const rows = renderBadge(view, badge, entry, costs.get(id), canQuery);
        if (rows) {
          tooltipTarget = badge;
          tooltipRows = rows;
        }
      }
      view.showTooltip(tooltipTarget, tooltipRows);
      visible = showing;
      for (const [threadId, batch] of batches) {
        for (let start = 0; start < batch.length; start += 64) {
          void query(threadId, batch.slice(start, start + 64));
        }
      }
      if (next < Infinity) timer = setTimeout(schedule, Math.max(0, next - Date.now()));
      // 长会话只保留最近使用的统计，当前可见项留在内存中。
      if (usage.size > 1000) {
        for (const id of usage.keys()) {
          if (showing.has(id) || usage.get(id).pending) continue;
          usage.delete(id);
          costs.delete(id);
          if (usage.size <= 1000) break;
        }
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      usage.clear();
      costs.clear();
      view.dispose();
    }
  };
}
