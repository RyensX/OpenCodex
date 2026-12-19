import assert from 'node:assert/strict';
import test from 'node:test';
import { loadModule } from './fixtures/module.mjs';

// 隔离宿主 Node 的原生实现，复现旧 WebKit 缺少资源管理接口的环境
async function browser(overrides = {}) {
  const { context } = await loadModule('../../src/browser/compatibility.mjs', {
    Element: class {},
    DocumentFragment: class {},
    Symbol: { for: Symbol.for, toStringTag: Symbol.toStringTag },
    DisposableStack: undefined,
    ...overrides
  });
  return context;
}

test('浏览器缺少资源管理接口时，订阅和清理回调按注册逆序释放一次', async () => {
  const page = await browser();
  const dispose = page.Symbol.dispose;
  assert.equal(typeof dispose, 'symbol');
  assert.equal(typeof page.Symbol.asyncDispose, 'symbol');
  assert.notEqual(dispose, page.Symbol.asyncDispose);
  const calls = [];
  const subscription = { [dispose]() { calls.push(this); } };
  const stack = new page.DisposableStack();
  assert.equal(stack.use(subscription), subscription);
  assert.equal(stack.use(null), null);
  assert.equal(stack.adopt('listener', value => calls.push(value)), 'listener');
  stack.defer(() => {
    assert.equal(stack.disposed, true);
    calls.push('last');
  });
  stack[dispose]();
  stack.dispose();
  assert.deepEqual(calls, ['last', 'listener', subscription]);
});

test('释放方法的 call 属性被覆盖时，仍以原资源为接收者执行清理', async () => {
  const page = await browser();
  const stack = new page.DisposableStack();
  const calls = [];
  function cleanup() {
    calls.push(this);
  }
  cleanup.call = () => {};
  const resource = { [page.Symbol.dispose]: cleanup };
  stack.use(resource);
  stack.dispose();
  assert.equal(calls.length, 1);
  assert.equal(calls[0], resource);
});

test('子类覆盖 disposed 后仍只释放一次，并拒绝继续注册或转移', async () => {
  const page = await browser();
  class Stack extends page.DisposableStack {
    get disposed() { return false; }
  }
  const stack = new Stack();
  let count = 0;
  stack.defer(() => count++);
  stack.dispose();
  stack.dispose();
  assert.equal(count, 1);
  assert.throws(() => stack.defer(() => {}), { name: 'ReferenceError' });
  assert.throws(() => stack.move(), { name: 'ReferenceError' });
});

test('move 转移清理责任，已释放的栈不能继续注册', async () => {
  const page = await browser();
  const stack = new page.DisposableStack();
  assert.throws(() => stack.use({}), { name: 'TypeError' });
  assert.throws(() => stack.defer(null), { name: 'TypeError' });
  assert.throws(() => stack.adopt(1, null), { name: 'TypeError' });
  let count = 0;
  stack.defer(() => count++);
  const moved = stack.move();
  stack.dispose();
  assert.equal(count, 0);
  assert.equal(stack.disposed, true);
  assert.throws(() => stack.defer(() => {}), { name: 'ReferenceError' });
  assert.throws(() => stack.move(), { name: 'ReferenceError' });
  moved.dispose();
  assert.equal(count, 1);
});

test('清理失败时继续释放其余资源，并保留先后抛出的异常', async () => {
  const page = await browser({ SuppressedError: undefined });
  const stack = new page.DisposableStack();
  const first = Error('first');
  const last = Error('last');
  stack.defer(() => { throw last; });
  stack.defer(() => { throw first; });
  assert.throws(() => stack.dispose(), { name: 'SuppressedError', error: last, suppressed: first });
  assert.equal(stack.disposed, true);
});

test('独立检测各接口，不替换现有实现', async () => {
  const dispose = Symbol('native');
  const native = class {};
  const page = await browser({ DisposableStack: native, Symbol: { dispose, for: Symbol.for } });
  assert.equal(page.DisposableStack, native);
  assert.equal(page.Symbol.dispose, dispose);
  assert.equal(typeof page.Symbol.asyncDispose, 'symbol');
});
