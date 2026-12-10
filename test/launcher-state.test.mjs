import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, settle } from './fixtures/module.mjs';

test('启动器忽略操作与设置保存之前发出的轮询结果，切回前台重新校时', async () => {
  const listeners = new Map(),
    timers = new Map(),
    pending = [],
    rendered = [];
  let timerId = 0,
    now = 10000;
  const { module } = await loadModule('../../launcher/state.js', {
    performance: { now: () => now },
    document: {
      visibilityState: 'visible',
      hasFocus: () => true,
      addEventListener: (key, fn) => listeners.set(key, fn)
    },
    window: { addEventListener: (key, fn) => listeners.set(key, fn) },
    setInterval: (fn, delay) => {
      timers.set(++timerId, { fn, delay });
      return timerId;
    },
    clearInterval: (id) => timers.delete(id)
  });
  const refresh = module.createPolling({
    invoke: () => new Promise((resolve) => pending.push(resolve)),
    render: (value) => rendered.push(value),
    notice: assert.fail,
    tickTimes() {}
  });
  refresh();
  module.beginAction('launch', 'a');
  module.endAction();
  pending.shift()('stale-action');
  await settle();
  assert.deepEqual(rendered, []);
  const poll = () => [...timers.values()].find((timer) => timer.delay === 2000).fn();
  poll();
  module.savedEnhancements();
  pending.shift()('stale-settings');
  await settle();
  assert.deepEqual(rendered, []);
  poll();
  pending.shift()('current');
  await settle();
  assert.deepEqual(rendered, ['current']);
  const snapshot = {
    runtimes: { a: { running: true, startedAt: 1, uptimeSeconds: 5 } },
    summary: { runningInstances: 1, uptimeSeconds: 5 }
  };
  module.applySnapshot(snapshot);
  const origin = module.timeAnchors.get('a').origin;
  now = 12000;
  module.applySnapshot(snapshot);
  assert.equal(module.timeAnchors.get('a').origin, origin);
  listeners.get('focus')();
  assert.equal(module.timeAnchors.size, 0);
  assert.equal(module.summaryAnchor, null);
  assert.equal(timers.size, 2);
  pending.shift()('foreground');
  await settle();
  assert.equal(rendered.at(-1), 'foreground');
});
