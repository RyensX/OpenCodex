import test from 'node:test';
import assert from 'node:assert/strict';
import { installClipboard } from '../src/enhancements/clipboard-compat/clipboard.mjs';
import { createBindings } from '../src/browser/app-host/bindings.mjs';
import { loadModule } from './fixtures/module.mjs';
import { webPatches } from '../src/enhancements/clipboard-compat/manifest.mjs';
import vm from 'node:vm';

// 替身要求先建立真实输入选区，模拟 WebKit 对旧复制命令的前置条件。
function page({ denied = false, modal = false } = {}) {
  const listeners = new Map(), fields = [], writes = [], restored = [], appended = [];
  let focused, selected = false;
  const oldRange = { cloneRange: () => oldRange };
  const oldNode = { isConnected: true };
  const selection = { rangeCount: 1, anchorNode: oldNode, anchorOffset: 4, focusNode: oldNode, focusOffset: 1,
    getRangeAt: () => oldRange, removeAllRanges: () => restored.push('clear'),
    addRange: range => restored.push(range), setBaseAndExtent: (...args) => restored.push(args) };
  const container = { appendChild(field) { appended.push(field); } };
  const active = { isConnected: true, value: '尚未发送的草稿', selectionStart: 2, selectionEnd: 5, selectionDirection: 'backward',
    closest: () => modal ? container : null, focus() { focused = active; },
    setSelectionRange(...args) { restored.push(args); } };
  const document = { activeElement: active, body: { appendChild: field => { assert.equal(modal, false); appended.push(field); } },
    querySelector: () => null, getSelection: () => selection,
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
    createElement(name) {
      assert.equal(name, 'textarea');
      const field = { style: {}, attributes: {}, setAttribute(key, value) { this.attributes[key] = value; },
        focus() { focused = field; }, select() { selected = true; },
        setSelectionRange(start, end) { assert.equal(start, 0); assert.equal(end, field.value.length); },
        remove() { fields.splice(fields.indexOf(field), 1); } };
      fields.push(field);
      return field;
    },
    execCommand(command) {
      assert.equal(command, 'copy');
      assert.equal(selected, true);
      assert.equal(focused, fields[0]);
      assert.equal(fields[0].attributes.readonly, '');
      if (denied) return false;
      listeners.get('copy')({ clipboardData: { setData: (type, text) => writes.push({ type, text }) },
        preventDefault() {}, stopImmediatePropagation() {} });
      return true;
    } };
  return { document, active, fields, writes, restored, appended, listeners, get focused() { return focused; } };
}

test('HTTP 复制先选中文本并同步写入，清理临时节点和还原焦点及双向选区', async () => {
  const fixture = page(), navigator = {};
  const restore = installClipboard(navigator, fixture.document);
  const result = navigator.clipboard.writeText('中文内容\nnext');
  assert.deepEqual(fixture.writes, [{ type: 'text/plain', text: '中文内容\nnext' }]);
  assert.equal(fixture.focused, fixture.active);
  assert.equal(fixture.active.value, '尚未发送的草稿');
  assert.deepEqual(fixture.restored.at(-1), [2, 5, 'backward']);
  assert.equal(fixture.restored.at(-2)[1], 4);
  assert.equal(fixture.restored.at(-2)[3], 1);
  await result;
  assert.equal(fixture.fields.length, 0);
  assert.equal(fixture.listeners.size, 0);
  restore();
  assert.equal('clipboard' in navigator, false);
});

test('模态框内复制使用当前活动层', async () => {
  const fixture = page({ modal: true }), navigator = {};
  const restore = installClipboard(navigator, fixture.document);
  await navigator.clipboard.writeText('modal');
  assert.equal(fixture.appended.length, 1);
  restore();
});

test('HTTPS 首选当前设备原生剪贴板并保留图片能力，卸载还原原方法', async () => {
  const nativeCalls = [], nativeWrite = text => { nativeCalls.push(text); return Promise.resolve(); };
  const imageWrite = () => {}, clipboard = { writeText: nativeWrite, write: imageWrite };
  const navigator = { clipboard }, fixture = page();
  const restore = installClipboard(navigator, fixture.document);
  const result = navigator.clipboard.writeText('secure');
  assert.deepEqual(nativeCalls, ['secure']);
  await result;
  assert.equal(fixture.appended.length, 0);
  assert.equal(navigator.clipboard.write, imageWrite);
  restore();
  assert.equal(navigator.clipboard.writeText, nativeWrite);
});

test('原生剪贴板拒绝后回退，浏览器拒绝时真实返回失败并完整清理', async () => {
  const fixture = page({ denied: true });
  const nativeWrite = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
  const navigator = { clipboard: { writeText: nativeWrite } };
  const restore = installClipboard(navigator, fixture.document);
  await assert.rejects(navigator.clipboard.writeText('denied'), { name: 'NotAllowedError' });
  assert.equal(fixture.fields.length, 0);
  assert.equal(fixture.listeners.size, 0);
  assert.equal(fixture.focused, fixture.active);
  assert.deepEqual(fixture.writes, []);
  restore();
});

test('原生方法同步拒绝时仍可用本机选区复制', async () => {
  const fixture = page();
  const navigator = { clipboard: { writeText() { throw new DOMException('Denied', 'NotAllowedError'); } } };
  const restore = installClipboard(navigator, fixture.document);
  await navigator.clipboard.writeText('fallback');
  assert.equal(fixture.writes[0].text, 'fallback');
  restore();
});

test('原生 appServices.clipboard.writeText 在等待远程连接前同步执行且不转发桌面', async () => {
  const calls = [];
  const runtime = { Stub: class {}, Target: class {} };
  const bindings = createBindings(runtime, () => { calls.push('remote'); return new Promise(() => {}); }, () => {},
    (path, args) => {
      if (path.join('.') === 'clipboard.writeText') { calls.push(args[0]); return { result: Promise.resolve() }; }
    });
  const result = bindings.invoke(['clipboard', 'writeText'], ['on this phone']);
  assert.deepEqual(calls, ['on this phone']);
  await result;
  bindings.dispose();
});

test('本机复制被拒绝时不会把隐私文本回退写入桌面剪贴板', async () => {
  let remote = 0;
  const bindings = createBindings({ Stub: class {}, Target: class {} }, () => { remote++; }, () => {},
    () => ({ result: Promise.reject(new DOMException('Denied', 'NotAllowedError')) }));
  await assert.rejects(bindings.invoke(['clipboard', 'writeText'], ['private']), { name: 'NotAllowedError' });
  assert.equal(remote, 0);
  bindings.dispose();
});

test('复制增强重复启停、非复制调用和卸载均保留原生能力', async () => {
  const fixture = page(), navigator = {};
  const { module } = await loadModule('../../src/enhancements/clipboard-compat/web.mjs',
    { navigator, document: fixture.document, DOMException, Promise });
  const on = { enhancements: { clipboardCompat: true } }, off = { enhancements: { clipboardCompat: false } };
  const feature = module.default({ id: 'clipboardCompat', settings: on });
  const write = navigator.clipboard.writeText;
  assert.equal(typeof feature.localHostCall, 'function');
  feature.update(on);
  assert.equal(navigator.clipboard.writeText, write);
  await feature.localHostCall(['clipboard', 'writeText'], ['local']).result;
  assert.equal(feature.localHostCall(['clipboard', 'readText'], []), undefined);
  assert.equal(feature.localHostCall(['workspaceFiles', 'readText'], []), undefined);
  feature.update(off);
  assert.equal(feature.localHostCall(['clipboard', 'writeText'], ['off']), undefined);
  assert.equal('clipboard' in navigator, false);
  feature.update(on);
  await feature.localHostCall(['clipboard', 'writeText'], ['again']).result;
  feature.dispose();
  feature.dispose();
  assert.equal(feature.localHostCall(['clipboard', 'writeText'], ['disposed']), undefined);
  assert.equal('clipboard' in navigator, false);
  assert.deepEqual(fixture.writes.map(value => value.text), ['local', 'again']);
});

test('网页补丁在原生 RPC 之前同步复制到本机，关闭时保留原接收者和 this', () => {
  let code = 'moduleHost.appServices.clipboard.writeText(value)';
  for (const patch of webPatches) code = code.replace(new RegExp(patch.pattern, 'g'),
    (_, prefix, receiver) => patch.replacement.replace('${1}', prefix).replace('${2}', receiver));
  assert.notEqual(code, 'moduleHost.appServices.clipboard.writeText(value)');
  const local = [], original = [];
  const originalClipboard = { label: 'desktop', writeText(text) { original.push([this.label, text]); } };
  const scope = { moduleHost: { appServices: { clipboard: originalClipboard } }, value: 'text',
    __ocClipboard: { writeText: text => local.push(text) } };
  vm.runInNewContext(code, scope);
  assert.deepEqual(local, ['text']);
  assert.deepEqual(original, []);
  delete scope.__ocClipboard;
  vm.runInNewContext(code, scope);
  assert.deepEqual(original, [['desktop', 'text']]);
});

test('网页补丁保留完整成员链且不破坏可选链或计算成员', () => {
  const patch = webPatches[0];
  const adapt = source => source.replace(new RegExp(patch.pattern, 'g'),
    (_, prefix, receiver) => patch.replacement.replace('${1}', prefix).replace('${2}', receiver));
  for (const receiver of ['root.current.appServices.clipboard', '$root.current.appServices.clipboard', 'appServices.clipboard']) {
    const source = receiver + '.writeText(value)';
    const output = adapt(source);
    assert.equal(output, '(globalThis.__ocClipboard||' + receiver + ').writeText(value)');
    assert.doesNotThrow(() => new vm.Script(output));
  }
  for (const source of ['root?.current.appServices.clipboard.writeText(value)',
    'root?.appServices.clipboard.writeText(value)', 'root.current.appServices?.clipboard.writeText(value)',
    'root.current.appServices.clipboard?.writeText(value)', 'root[0].appServices.clipboard.writeText(value)']) {
    assert.equal(adapt(source), source);
    assert.doesNotThrow(() => new vm.Script(adapt(source)));
  }
});
