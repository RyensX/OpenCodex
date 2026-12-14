import { interval, margin, timeout } from './plan.mjs';

// 每个客户端独立管理当前轮次、异步检查及重试任务。
export function resetController({ credits, plan, scheduler, report, launcher }) {
  let periodic, retry, current;

  function end(round, outcome) {
    if (current !== round) return;
    current = undefined;
    scheduler.clear(round.timer);
    if (round.token) launcher.notify('finish', { token: round.token, success: outcome === 'reset' });
    if (periodic === undefined) return;
    const now = Date.now();
    const delay = plan.nextDelay(round, outcome, now);
    if (now + delay < scheduler.nextDue(periodic)) retry = scheduler.setTimeout(check, delay);
  }

  function fail(round, zh, en) {
    if (current !== round) return;
    end(round, 'retry');
    report('自动重置 · ' + zh, 'Auto reset · ' + en);
  }

  function check() {
    if (periodic === undefined) return;
    const now = Date.now();
    const due = scheduler.nextDue(periodic);
    if (due <= now) return;
    const cutoff = due + margin;
    if (current) {
      if (cutoff > current.cutoff) current.pending = true;
      return;
    }
    scheduler.clear(retry);
    const round = { cutoff, deadline: now + timeout, remaining: [], wakeAt: Infinity };
    current = round;
    round.timer = scheduler.setTimeout(() => fail(round, '检查超时', 'Check timed out'), timeout);
    void run(round).catch(() => fail(round, '请求失败', 'Request failed'));
  }

  async function run(round) {
    const cards = await credits.list(round.cutoff);
    if (current !== round || Date.now() >= round.deadline) return;
    // 重试先查询最新状态，卡消失、过期或不可用时结束对应重试。
    const available = new Map(cards.map(card => [card.id, card]));
    const ids = plan.candidates(round, available);
    if (!ids.length) return end(round);

    // 一次请求完成跨实例选卡和占用，取消或超时也可凭 token 清理。
    round.token = crypto.randomUUID();
    const selection = await launcher.invoke('take', { ids, token: round.token });
    if (current !== round || Date.now() >= round.deadline) return;
    plan.select(round, available, ids, selection);
    if (!round.card) return end(round, 'skip');

    round.requestId ??= crypto.randomUUID();
    const response = credits.consume(round.card, round.cutoff, round.requestId);
    if (!response) return end(round, 'expired');
    const { code } = await response;
    if (current !== round) return;
    if (code === 'reset' || code === 'already_redeemed') {
      end(round, code);
      if (code === 'reset') report('自动重置 · 重置成功', 'Auto reset · Reset successful');
      else report('自动重置 · 卡已使用', 'Auto reset · Already redeemed');
    } else {
      round.requestId = undefined;
      fail(round, '使用失败', 'Redemption failed');
    }
  }

  return {
    start() {
      periodic ??= scheduler.setInterval(check, interval, { immediate: true });
    },
    stop() {
      scheduler.clear(periodic);
      scheduler.clear(retry);
      periodic = retry = undefined;
      if (current) end(current, 'cancel');
      plan.clear();
    }
  };
}
