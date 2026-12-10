import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadTarget, fileReference } from '../src/enhancements/local-file-download/paths.mjs';
import { loadModule, settle } from './fixtures/module.mjs';

function reference(props, text = props.path) {
  const hostProps = {};
  const element = {
    isConnected: true,
    closest(selector) {
      return selector === '[data-file-reference]' ? this : {};
    },
    getAttribute(name) {
      return name === 'data-markdown-copy-text' ? text : null;
    },
    hasAttribute() {
      return false;
    },
    getBoundingClientRect() {
      return { left: 10, bottom: 25 };
    },
    __reactProps$fixture: hostProps,
    __reactFiber$fixture: {
      memoizedProps: hostProps,
      return: { memoizedProps: props, return: null }
    }
  };
  return element;
}

test('文件下载解析保留真实文件名，支持两平台路径、项目相对路径和文件 URL', () => {
  for (const [input, expected] of [
    [{ path: '/Users/a/report #1:12%.txt', line: 8 }, '/Users/a/report #1:12%.txt'],
    [{ path: 'src/main.rs', cwd: '/Users/a/project' }, '/Users/a/project/src/main.rs'],
    [{ path: '..\\报告.txt', cwd: 'C:\\项目\\src' }, 'C:\\项目\\src\\..\\报告.txt'],
    [{ path: 'D:\\资料\\a.txt' }, 'D:\\资料\\a.txt'],
    [{ path: 'file:///C:/My%20Files/%E6%8A%A5%E5%91%8A.txt#L12' }, 'C:/My Files/报告.txt'],
    [{ path: 'file:///Users/me/report%23one.txt' }, '/Users/me/report#one.txt'],
    [{ path: '\\\\server\\share\\a.txt' }, '\\\\server\\share\\a.txt']
  ])
    assert.deepEqual(downloadTarget(input), { path: expected, hostId: 'local' });
  for (const input of [
    { path: '/tmp/a', hostId: 'ssh:host' },
    { path: '/tmp', isDirectory: true },
    { path: '/tmp/a', disabled: true },
    { path: '/tmp/a', enableWorkspaceFileActions: false },
    { path: 'relative.txt' },
    { path: 'https://example.com/a' },
    { path: 'sandbox:/mnt/a' },
    { path: '~/a', cwd: '/tmp' },
    { path: 'C:a', cwd: 'C:\\folder' }
  ])
    assert.equal(downloadTarget(input), null);
});

test('文件引用按组件数据分离行号，并与当前 DOM 引用匹配', () => {
  const element = reference(
    { path: 'src/main.rs', cwd: '/repo', hostId: 'local', line: 12, column: 3, endLine: 15 },
    'src/main.rs:12:3-15'
  );
  assert.deepEqual(fileReference(element)?.file, { path: '/repo/src/main.rs', hostId: 'local' });
  element.getAttribute = () => 'another.rs:12';
  assert.equal(fileReference(element), null);
  const outside = reference({ path: '/tmp/a' });
  outside.closest = (selector) => (selector === '[data-file-reference]' ? outside : null);
  assert.equal(fileReference(outside), null);
  // 同路径切换到远程主机时不能沿用旧 Fiber 的本机上下文。
  const reused = reference({ path: '/same.txt', hostId: 'local' });
  const nextProps = {};
  reused.__reactFiber$fixture.alternate = {
    memoizedProps: nextProps,
    return: { memoizedProps: { path: '/same.txt', hostId: 'ssh:remote' }, return: null }
  };
  reused.__reactProps$fixture = nextProps;
  assert.equal(fileReference(reused), null);
});

test('右键菜单保留原选项结果，下载绑定当前文件，关闭开关和卸载恢复入口', async () => {
  const handlers = new Map(),
    timers = [],
    downloads = [],
    calls = [],
    menus = [];
  const target = {
    addEventListener(name, fn) {
      handlers.set(name, fn);
    },
    removeEventListener(name, fn) {
      if (handlers.get(name) === fn) handlers.delete(name);
    }
  };
  const { module, context } = await loadModule(
    '../../src/enhancements/local-file-download/index.mjs',
    {
      document: target,
      window: target,
      URL,
      setTimeout: (fn) => timers.push(fn)
    }
  );
  let active;
  const menu = {
    close() {
      active?.resolve(null);
      active = null;
    },
    open(items, position) {
      this.close();
      return new Promise((resolve) => {
        active = { items, position, resolve };
        menus.push(active);
      });
    }
  };
  const settings = (value) => ({ enhancements: { localFileDownload: value } });
  const feature = module.localFileDownload(
    settings(true),
    { downloadFile: (value) => downloads.push(value) },
    menu
  );
  const original = Object.freeze({
    showContextMenu(items, position) {
      calls.push({ items, position });
      return Promise.resolve({ id: 'original' });
    }
  });
  const bridge = feature.expose('electronBridge', original);
  context.electronBridge = bridge;
  const items = [
    { id: 'workspace-file-copy-path', label: '复制路径' },
    { id: 'open', label: '打开', submenu: [{ id: 'editor', label: '编辑器', enabled: false }] }
  ];
  const event = (path) => ({
    type: 'contextmenu',
    target: reference({ path, hostId: 'local' }),
    clientX: 40,
    clientY: 60
  });
  handlers.get('contextmenu')(event('/tmp/first.txt'));
  const first = bridge.showContextMenu(items, { x: 40, y: 60 });
  assert.equal(active.items[0], items[0]);
  assert.equal(active.items[1], items[1]);
  active.resolve({ id: 'workspace-file-copy-path' });
  assert.equal((await first).id, 'workspace-file-copy-path');
  assert.equal(downloads.length, 0);
  assert.equal(calls.length, 0);
  handlers.get('contextmenu')(event('/tmp/second.txt'));
  const second = bridge.showContextMenu(items, { x: 40, y: 60 });
  active.resolve({ id: 'opencodex-download-local-file' });
  assert.equal(await second, null);
  timers.shift()();
  assert.deepEqual(structuredClone(downloads), [{ path: '/tmp/second.txt', hostId: 'local' }]);
  handlers.get('contextmenu')(event('/tmp/stale.txt'));
  handlers.get('pointerdown')();
  assert.equal((await bridge.showContextMenu(items, { x: 40, y: 60 })).id, 'original');
  handlers.get('contextmenu')(event('/tmp/third.txt'));
  const third = bridge.showContextMenu(items, { x: 40, y: 60 });
  feature.update(settings(false));
  assert.equal(await third, null);
  handlers.get('contextmenu')(event('/tmp/fourth.txt'));
  await bridge.showContextMenu(items, { x: 40, y: 60 });
  assert.equal(calls.length, 2);
  feature.update(settings(true));
  handlers.get('contextmenu')(event('/tmp/fifth.txt'));
  const fifth = bridge.showContextMenu(items, { x: 40, y: 60 });
  active.resolve({ id: 'opencodex-download-local-file' });
  await fifth;
  feature.dispose();
  timers.shift()();
  await settle();
  assert.equal(downloads.length, 1);
  assert.equal(context.electronBridge, original);
  assert.equal(handlers.size, 0);
  assert.equal(feature.expose('electronBridge', original), original);
  assert.equal((await bridge.showContextMenu(items, { x: 40, y: 60 })).id, 'original');
});
