import test from 'node:test';
import assert from 'node:assert/strict';
import { installRichClipboard } from '../src/enhancements/clipboard-compat/rich.mjs';
import { createCopyRecovery } from '../src/enhancements/clipboard-compat/recovery.mjs';
import { installClipboard } from '../src/enhancements/clipboard-compat/clipboard.mjs';
import { installClipboardService } from '../src/enhancements/clipboard-compat/adapter.mjs';
import { settle } from './fixtures/module.mjs';

const denied = () => new DOMException('Denied', 'NotAllowedError');
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const textItem = (text, types = ['text/plain', 'text/html']) => ({ types, getType: async () => new Blob([text], { type: 'text/plain' }) });

test('富文本原生写入成功时保留原payload、this和格式，不读取或重复复制文本', async () => {
  const items = [textItem('hello')];
  let copied = 0, read = 0;
  items[0].getType = () => { read++; throw Error('Should not extract text'); };
  const original = function(value) { assert.equal(this, clipboard); assert.equal(value, items); return Promise.resolve(); };
  const clipboard = { write: original };
  const restore = installRichClipboard(clipboard, () => copied++);
  await clipboard.write(items);
  assert.equal(copied, 0);
  assert.equal(read, 0);
  restore();
  assert.equal(clipboard.write, original);
});

test('仅文本富文本失败时提取纯文本并调用本机文本写入一次', async () => {
  const copied = [], clipboard = { write: async () => { throw denied(); } };
  const restore = installRichClipboard(clipboard, text => copied.push(text));
  await clipboard.write([textItem('中文\nplain text')]);
  assert.deepEqual(copied, ['中文\nplain text']);
  restore();
});

test('图片、无纯文本、多项目和混合二进制失败不降级成空文本', async () => {
  let copied = 0;
  const error = denied(), clipboard = { write: async () => { throw error; } };
  const restore = installRichClipboard(clipboard, () => copied++);
  for (const items of [[textItem('image', ['image/png'])], [textItem('html', ['text/html'])],
    [textItem('mixed', ['text/plain', 'image/png'])], [textItem('one'), textItem('two')]])
    await assert.rejects(clipboard.write(items), failure => failure === error);
  assert.equal(copied, 0);
  restore();
});

test('读取ClipboardItem期间关闭增强后不再读Blob、不复制或打开恢复弹窗', async () => {
  const read = deferred();
  let active = true, textRead = 0, copied = 0;
  const clipboard = { write: async () => { throw denied(); } };
  const restore = installRichClipboard(clipboard, () => copied++, () => active);
  const result = clipboard.write([{ types: ['text/plain'], getType: () => read.promise }]);
  await settle();
  active = false;
  restore();
  read.resolve({ text() { textRead++; return 'private'; } });
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(textRead, 0);
  assert.equal(copied, 0);
});

test('Blob转文本期间卸载后不继续写入', async () => {
  const read = deferred();
  let active = true, copied = 0;
  const clipboard = { write: () => { throw denied(); } };
  const restore = installRichClipboard(clipboard, () => copied++, () => active);
  const result = clipboard.write([{ types: ['text/plain'], getType: async () => ({ text: () => read.promise }) }]);
  await settle();
  active = false;
  restore();
  read.resolve('private');
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(copied, 0);
});

test('慢getType旧操作不会覆盖后发先完成的新富文本复制', async () => {
  const slow = deferred(), copied = [];
  const clipboard = { write: async () => { throw denied(); } };
  const restore = installRichClipboard(clipboard, text => copied.push(text));
  const old = clipboard.write([{ types: ['text/plain'], getType: () => slow.promise }]);
  old.catch(() => {});
  await settle();
  await clipboard.write([textItem('new selection')]);
  slow.resolve(new Blob(['old selection']));
  await assert.rejects(old, { name: 'AbortError' });
  assert.deepEqual(copied, ['new selection']);
  restore();
});

// 只模拟恢复弹窗所需的DOM；测试着重检查请求、取消与监听器的完整生命周期。
function recoveryPage() {
  const nodes = [];
  const document = { activeElement: { isConnected: true, focus() {} } };
  class Element {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.style = {}; this.attributes = new Map(); this.listeners = new Map(); this.children = []; this.value = ''; this.open = false; this.isConnected = false; nodes.push(this); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    append(...children) { for (const child of children) { this.children.push(child); child.parent = this; child.isConnected = true; } }
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this); }
    focus() { document.activeElement = this; }
    select() { this.selected = true; }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatch('close'); }
    addEventListener(name, listener) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(listener); }
    removeEventListener(name, listener) { this.listeners.get(name)?.delete(listener); }
    dispatch(name) { for (const listener of [...(this.listeners.get(name) ?? [])]) listener({ preventDefault() {} }); }
  }
  document.createElement = tag => new Element(tag);
  document.body = new Element('body');
  return { document, nodes,
    current: () => document.body.children.at(-1),
    button: marker => nodes.filter(node => node.getAttribute(marker) !== null).at(-1),
    field: () => nodes.filter(node => node.tagName === 'TEXTAREA').at(-1),
    listeners: () => nodes.reduce((count, node) => count + [...node.listeners.values()].reduce((sum, set) => sum + set.size, 0), 0) };
}

test('恢复弹窗的新点击同步复制，成功后清空正文、移除DOM和监听', async () => {
  const fixture = recoveryPage();
  let clicking = false, attempts = 0, languageRemoved = 0;
  const recovery = createCopyRecovery(fixture.document, { subscribeLocale: () => () => languageRemoved++ });
  const result = recovery.request('private text', text => { assert.equal(clicking, true); assert.equal(text, 'private text'); attempts++; return Promise.resolve(); });
  const field = fixture.field();
  assert.equal(field.value, 'private text');
  clicking = true;
  fixture.button('data-oc-clipboard-copy').dispatch('click');
  clicking = false;
  assert.equal(attempts, 1);
  await result;
  assert.equal(field.value, '');
  assert.equal(fixture.document.body.children.length, 0);
  assert.equal(fixture.listeners(), 0);
  assert.equal(languageRemoved, 1);
  recovery.dispose();
});

test('恢复点击仍被拒绝则保留手动复制文本，取消返回AbortError而非成功', async () => {
  const fixture = recoveryPage();
  const recovery = createCopyRecovery(fixture.document);
  let resolved = false;
  const result = recovery.request('manual text', () => Promise.reject(denied()));
  result.then(() => { resolved = true; }, () => {});
  fixture.button('data-oc-clipboard-copy').dispatch('click');
  await settle();
  assert.equal(resolved, false);
  assert.equal(fixture.field().value, 'manual text');
  assert.equal(fixture.field().selected, true);
  assert.equal(fixture.button('data-oc-clipboard-copy').disabled, false);
  assert.match(fixture.current().children[1].textContent, /系统菜单|system copy/);
  fixture.button('data-oc-clipboard-cancel').dispatch('click');
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(fixture.field().value, '');
  assert.equal(fixture.listeners(), 0);
});

test('取消正在进行的重试后不触发晚到的文本选区fallback、不报告成功', async () => {
  const fixture = recoveryPage(), retryNative = deferred();
  let calls = 0, fallbackCalls = 0;
  const navigator = { clipboard: { writeText() { return ++calls === 1 ? Promise.reject(denied()) : retryNative.promise; } } };
  // 首次和重试的原生拒绝都会到选区分支；取消后第二次不应再建立选区。
  fixture.document.getSelection = () => { fallbackCalls++; throw denied(); };
  const recovery = createCopyRecovery(fixture.document);
  const restore = installClipboard(navigator, fixture.document, { recover: recovery.request });
  const result = navigator.clipboard.writeText('pending private text');
  result.catch(() => {});
  await settle();
  assert.equal(fallbackCalls, 1);
  fixture.button('data-oc-clipboard-copy').dispatch('click');
  fixture.button('data-oc-clipboard-cancel').dispatch('click');
  retryNative.reject(denied());
  await assert.rejects(result, { name: 'AbortError' });
  await settle();
  assert.equal(fallbackCalls, 1);
  assert.equal(fixture.field().value, '');
  restore();
  recovery.dispose();
});

test('重复恢复请求、Esc和卸载清理旧请求正文与语言监听', async () => {
  const fixture = recoveryPage();
  let languageListener, listeners = 0, language = 'zh';
  const recovery = createCopyRecovery(fixture.document, { translate: key => language + ':' + key,
    subscribeLocale(listener) { languageListener = listener; listeners++; return () => listeners--; } });
  const first = recovery.request('first', () => {});
  first.catch(() => {});
  const firstField = fixture.field();
  const second = recovery.request('second', () => {});
  second.catch(() => {});
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(firstField.value, '');
  assert.equal(listeners, 1);
  language = 'en';
  languageListener();
  assert.equal(fixture.button('data-oc-clipboard-copy').textContent, 'en:enhancements.clipboardCompat.recovery.copy');
  fixture.current().dispatch('cancel');
  await assert.rejects(second, { name: 'AbortError' });
  const third = recovery.request('third', () => {});
  third.catch(() => {});
  recovery.dispose();
  recovery.dispose();
  await assert.rejects(third, { name: 'AbortError' });
  await assert.rejects(recovery.request('after disposal', () => {}), { name: 'AbortError' });
  assert.equal(fixture.document.body.children.length, 0);
  assert.equal(listeners, 0);
  assert.equal(fixture.listeners(), 0);
  assert.ok(fixture.nodes.filter(node => node.tagName === 'TEXTAREA').every(node => node.value === ''));
});

test('关闭完整剪贴板服务取消恢复弹窗并还原全局入口及两个原生方法', async () => {
  const fixture = recoveryPage();
  fixture.document.getSelection = () => { throw denied(); };
  const nativeText = () => Promise.reject(denied());
  const nativeRich = () => Promise.reject(denied());
  const navigator = { clipboard: { writeText: nativeText, write: nativeRich } }, scope = {};
  const restore = installClipboardService(scope, navigator, fixture.document);
  const result = navigator.clipboard.write([textItem('private rich text')]);
  result.catch(() => {});
  await settle();
  assert.equal(fixture.field().value, 'private rich text');
  assert.equal(scope.__ocClipboard, navigator.clipboard);
  restore();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(fixture.field().value, '');
  assert.equal(fixture.document.body.children.length, 0);
  assert.equal(fixture.listeners(), 0);
  assert.equal(navigator.clipboard.write, nativeRich);
  assert.equal(navigator.clipboard.writeText, nativeText);
  assert.equal('__ocClipboard' in scope, false);
});

test('服务共享令牌：普通文本新复制使仍在读取Blob的旧富文本操作失效', async () => {
  const fixture = recoveryPage(), slow = deferred(), copied = [];
  const navigator = { clipboard: { writeText: async text => { copied.push(text); }, write: async () => { throw denied(); } } };
  const restore = installClipboardService({}, navigator, fixture.document);
  const old = navigator.clipboard.write([{ types: ['text/plain'], getType: async () => ({ text: () => slow.promise }) }]);
  old.catch(() => {});
  await settle();
  await navigator.clipboard.writeText('new plain text');
  slow.resolve('old rich text');
  await assert.rejects(old, { name: 'AbortError' });
  assert.deepEqual(copied, ['new plain text']);
  assert.equal(fixture.document.body.children.length, 0);
  restore();
});

test('新操作恢复弹窗被取消后，慢旧rich结果不能再次复制或复活弹窗', async () => {
  const fixture = recoveryPage(), slow = deferred(), attempted = [];
  fixture.document.getSelection = () => { throw denied(); };
  const navigator = { clipboard: { writeText: async text => { attempted.push(text); throw denied(); }, write: async () => { throw denied(); } } };
  const restore = installClipboardService({}, navigator, fixture.document);
  const old = navigator.clipboard.write([{ types: ['text/plain'], getType: () => slow.promise }]);
  old.catch(() => {});
  await settle();
  const latest = navigator.clipboard.write([textItem('latest selection')]);
  latest.catch(() => {});
  await settle();
  assert.equal(fixture.field().value, 'latest selection');
  fixture.button('data-oc-clipboard-cancel').dispatch('click');
  await assert.rejects(latest, { name: 'AbortError' });
  slow.resolve(new Blob(['stale selection']));
  await assert.rejects(old, { name: 'AbortError' });
  assert.deepEqual(attempted, ['latest selection']);
  assert.equal(fixture.document.body.children.length, 0);
  assert.equal(fixture.listeners(), 0);
  restore();
});

test('新的普通复制立即关闭旧恢复弹窗，保留新内容且旧重试不得再运行', async () => {
  const fixture = recoveryPage(), copied = [];
  fixture.document.getSelection = () => { throw denied(); };
  const navigator = { clipboard: { writeText: async text => { if (text === 'old') throw denied(); copied.push(text); } } };
  const restore = installClipboardService({}, navigator, fixture.document);
  const old = navigator.clipboard.writeText('old');
  old.catch(() => {});
  await settle();
  const oldField = fixture.field(), oldButton = fixture.button('data-oc-clipboard-copy');
  await navigator.clipboard.writeText('new');
  await assert.rejects(old, { name: 'AbortError' });
  oldButton.dispatch('click');
  assert.equal(oldField.value, '');
  assert.deepEqual(copied, ['new']);
  assert.equal(fixture.document.body.children.length, 0);
  assert.equal(fixture.listeners(), 0);
  restore();
});
