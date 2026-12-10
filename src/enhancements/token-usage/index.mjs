import {
  collectUsage, estimateCosts, formatCacheHitRate, formatCost, formatTokens, formatTokenSpeed, totals, usageDetailRows
} from './logic.mjs';
import { isUsageId, USAGE_LOADING, usageView } from './view.mjs';
import { locale } from '../../i18n.mjs';
import { t } from './i18n.mjs';

const RETRY_DELAYS = [1200, 3000, 8000];
const UPDATE_DELAY = 500;
const EMPTY_RATES = {};

export function tokenUsage(initial, { readTokenUsage, schedule }) {
  const view = usageView(schedule);
  const usage = new Map(), costs = new Map();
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
      entry.attempts++;
    }
    let readings;
    try {
      readings = await readTokenUsage({ threadId, turnIds: batch.map(entry => entry.id) });
    } catch {
      readings = {};
    }
    if (disposed) return;
    for (const { entry, version } of requested) {
      entry.pending = false;
      const calls = readings[entry.id];
      if (calls?.length) {
        entry.calls = calls;
        entry.durationMsWithoutTools = readings.durationsMsWithoutTools?.[entry.id];
        costs.delete(entry.id);
      }
      if (entry.version === version) {
        const retry = RETRY_DELAYS[entry.attempts - 1];
        entry.next = calls?.length || retry == null ? Infinity : Date.now() + retry;
      }
    }
    schedule();
  }

  return {
    start: view.start,
    update(value) {
      if (enabled && !value.enhancements.tokenUsage) {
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
      const updates = collectUsage(value, params => {
        const entry = usage.get(params?.turn?.id ?? params?.turnId);
        if (entry) refresh(entry, at);
      });
      for (const item of updates) {
        const entry = usage.get(item.turnId);
        if (!entry) continue;
        entry.live = item;
        refresh(entry, at);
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
          entry = { id, version: 0, attempts: 0, next: now };
          usage.set(id, entry);
        } else if (first && !visible.has(id) && !entry.calls && !entry.pending) {
          entry.attempts = 0;
          entry.next = now;
        }
        const canQuery = readTokenUsage && isUsageId(id);
        if (first && canQuery && !entry.pending) {
          if (entry.next <= now) {
            if (!batches.has(threadId)) batches.set(threadId, []);
            batches.get(threadId).push(entry);
          } else {
            next = Math.min(next, entry.next);
          }
        }
        const value = entry.calls ? totals(entry.calls) : entry.live;
        if (entry.calls && !costs.has(id)) {
          costs.set(id, estimateCosts(entry.calls, prices?.rates ?? EMPTY_RATES));
        }
        const cost = costs.get(id);
        const speed = value && formatTokenSpeed(value.output, entry.durationMsWithoutTools);
        const text = value
          ? [
            t('enhancements.tokenUsage.badge.input', { count: formatTokens(value.input) }),
            t('enhancements.tokenUsage.badge.output', { count: formatTokens(value.output) }),
            t('enhancements.tokenUsage.badge.cache', { rate: formatCacheHitRate(value) }),
            formatCost(cost?.total)
          ].join('  ')
          : t(canQuery && (entry.next < Infinity || entry.pending) ? USAGE_LOADING : 'enhancements.tokenUsage.badge.empty');
        const display = '  ' + text + (speed ? '  ' + speed : '');
        if (badge.textContent !== display) badge.textContent = display;
        badge.lang = locale();
        if (value && view.isHovered(badge)) {
          tooltipTarget = badge;
          tooltipRows = usageDetailRows(value, cost, speed);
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
