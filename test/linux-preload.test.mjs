import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { loadModule } from './fixtures/module.mjs';

test('Linux 桌面预加载脚本能读取会话类型，且网页不继承宿主环境变量', async () => {
  const { context } = await loadModule('../../src/browser/compatibility.mjs', {
    Element: class {},
    DocumentFragment: class {},
    __ocProcess: { platform: 'linux', argv: [] }
  });
  // 复现网关将进程元数据作为参数传给 Electron preload 的调用方式。
  const wayland = vm.runInContext(
    '((process) => process.platform === "linux" && process.env.XDG_SESSION_TYPE === "wayland")(__ocProcess)',
    context
  );
  assert.equal(wayland, false);
  assert.deepEqual(Object.keys(context.__ocProcess.env), []);
});

test('其他平台保留原有进程元数据', async () => {
  const { context } = await loadModule('../../src/browser/compatibility.mjs', {
    Element: class {},
    DocumentFragment: class {},
    __ocProcess: { platform: 'win32', argv: [] }
  });
  assert.equal('env' in context.__ocProcess, false);
});
