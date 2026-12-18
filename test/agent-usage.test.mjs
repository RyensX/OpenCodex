import test from 'node:test';
import assert from 'node:assert/strict';
import { usageController } from '../src/enhancements/token-usage/controller.mjs';
import { contextController } from '../src/enhancements/context-details/controller.mjs';

const root = '10000000-0000-4000-8000-000000000001';
const child = '10000000-0000-4000-8000-000000000002';
const turn = '10000000-0000-4000-8000-000000000003';
const initial = { enhancements: { tokenUsage: true, contextDetails: true } };
const call = input => ({ input_tokens: input, output_tokens: 1, cached_input_tokens: input / 2, cache_write_input_tokens: 0 });

// 完成后才落盘的请求应替换上一份快照，后续通知也不能导致重复累加。
for (const context of [false, true]) {
  test((context ? '上下文' : '逐轮') + '统计在子线程完成后复查并响应后续通知', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    let reads = 0, total;
    const badge = {};
    const view = {
      visible: () => [{ id: turn, threadId: root, badge }],
      isHovered: () => false, showTooltip() {}, dispose() {},
      target: () => ({ anchor: badge, threadId: root }),
      render(target, history) { total = history?.agents?.total; }
    };
    const controller = (context ? contextController : usageController)({
      initial, view, schedule() {},
      async readTokenUsage() {
        reads++;
        const agents = [call(reads < 3 ? 10 : 20)];
        return context
          ? { compactions: 0, calls: [call(100)], agentCalls: agents, agentThreads: [child], runningAgents: reads === 1 }
          : { [turn]: [call(100)], agentCalls: { [turn]: agents }, agentThreads: { [turn]: [child] }, runningAgents: reads === 1 ? [turn] : [] };
      }
    });
    t.after(() => controller.dispose());
    const advance = async ms => {
      t.mock.timers.tick(ms);
      controller.render();
      await Promise.resolve();
      controller.render();
    };
    await advance(0);
    await advance(2500);
    await advance(2500);
    await advance(2500);
    assert.equal(reads, 3);
    controller.observe({ method: 'turn/completed', params: { threadId: child, turn: { id: child } } });
    await advance(700);
    assert.equal(reads, 4);
    if (context) assert.equal(total, 122);
    else assert.match(badge.textContent, /120/);
  });
}

// 首次回包前和快速重试耗尽后都要保留刷新机会。
for (const context of [false, true]) {
  for (const mode of ['首次读取期间完成', '重试耗尽后完成', '无通知延迟落盘']) {
    test((context ? '上下文' : '逐轮') + mode, async t => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
      let reads = 0, total, ready = false, visible = true;
      const badge = {};
      const view = {
        visible: () => visible ? [{ id: turn, threadId: root, badge }] : [],
        isHovered: () => false, showTooltip() {}, dispose() {},
        target: () => ({ anchor: badge, threadId: root }),
        render(target, history) { total = history?.agents?.total; }
      };
      const early = mode === '首次读取期间完成';
      const controller = (context ? contextController : usageController)({
        initial, view, schedule() {},
        async readTokenUsage() {
          reads++;
          const agents = ready ? [call(50)] : early ? [call(10)] : [];
          const missing = !ready && !early;
          return context
            ? { compactions: 0, calls: [call(100)], agentCalls: agents, agentThreads: [child], missingAgents: missing }
            : { [turn]: [call(100)], agentCalls: { [turn]: agents }, agentThreads: { [turn]: [child] }, missingAgents: missing ? [turn] : [] };
        }
      });
      t.after(() => controller.dispose());
      const tick = async ms => {
        t.mock.timers.tick(ms);
        controller.render();
        await Promise.resolve();
        controller.render();
      };
      controller.render();
      if (!early) {
        await tick(0);
        for (const delay of [2500, 3000, 8000]) await tick(delay);
        assert.ok(reads >= 4);
      }
      ready = true;
      if (mode !== '无通知延迟落盘') {
        controller.observe({ method: 'turn/completed', params: { threadId: child, turn: { id: child } } });
      } else if (!context) {
        visible = false;
        await tick(0);
        visible = true;
      }
      await tick(0);
      await tick(mode === '无通知延迟落盘' ? 30000 : 800);
      if (context) assert.equal(total, 152);
      else assert.match(badge.textContent, /150/);
    });
  }
}
