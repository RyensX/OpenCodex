// 常规周期提供筛选基准，临时补查只提前执行，不改变计划时间。
const minute = 60_000;
export const interval = 30 * minute;
export const margin = 5 * minute;
export const timeout = 30_000;

export function resetPlan() {
  // 只保存本机重试信息，成功去重由启动器负责。
  const retries = new Map();

  function candidates(round, cards) {
    const now = Date.now();
    const ids = [];
    for (const id of retries.keys()) {
      if (!cards.has(id)) retries.delete(id);
    }
    for (const id of cards.keys()) {
      const at = retries.get(id)?.at;
      if (at > now) round.wakeAt = Math.min(round.wakeAt, at);
      else ids.push(id);
    }
    return ids;
  }

  function select(round, cards, ids, { id, busy, remaining }) {
    const candidates = new Set(remaining);
    for (const key of ids) {
      if (key !== id && !candidates.has(key)) retries.delete(key);
    }
    round.remaining = remaining.map(key => cards.get(key));
    round.card = cards.get(id);
    round.requestId = retries.get(id)?.requestId;
    if (busy) round.wakeAt = Math.min(round.wakeAt, Date.now() + minute);
  }

  function nextDelay(round, outcome, now) {
    const { card, remaining, requestId } = round;
    let delay = Math.min(interval, round.wakeAt - now);
    if (card) retries.delete(card.id);
    if (outcome === 'retry') {
      if (card) retries.set(card.id, { at: now + minute, requestId });
      delay = Math.min(delay, remaining.length ? minute / 2 : minute);
    }
    // 每轮只用一张，为其余卡分配检查时间并预留重试机会。
    remaining.forEach((item, index) => {
      delay = Math.min(delay, (item.expires - now - minute) / (index + 1));
    });
    return round.pending || outcome === 'expired' ? 0 : Math.max(0, delay);
  }

  return { candidates, select, nextDelay, clear: () => retries.clear() };
}
