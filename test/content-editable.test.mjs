import assert from 'node:assert/strict';
import test from 'node:test';
import { installContentEditableFallback } from '../src/browser/content-editable.mjs';

// 用独立原型模拟 WebKit 的 inert 查询差异，不修改 Node 的宿主环境。
function browser({ configurable = true } = {}) {
  class Element {
    constructor(value = null, parentElement = null, options = {}) {
      Object.assign(this, {
        value, parentElement, isConnected: true, inert: false, nativeEditable: false,
        ownerDocument: { designMode: 'off' }
      }, options);
    }
    getAttribute(name) {
      assert.equal(name, 'contenteditable');
      return this.value;
    }
    closest(selector) {
      assert.equal(selector, '[inert]');
      for (let element = this; element; element = element.parentElement) {
        if (element.inert) return element;
      }
      return null;
    }
  }
  const get = function () { return this.nativeEditable; };
  Object.defineProperty(Element.prototype, 'isContentEditable', { get, configurable, enumerable: true });
  installContentEditableFallback(Element.prototype);
  return { Element, get };
}

test('连接中的 inert 编辑器支持 true、空值、大小写和 plaintext-only', () => {
  const { Element } = browser();
  const root = new Element(null, null, { inert: true });
  for (const value of ['true', '', 'TRUE', 'plaintext-only', 'Plaintext-Only']) {
    assert.equal(new Element(value, root).isContentEditable, true, value);
  }
  assert.equal(new Element('true', null, { inert: true }).isContentEditable, true);
});

test('缺失和无效属性继承祖先编辑状态，false 阻止继承', () => {
  const { Element } = browser();
  const root = new Element('true', null, { inert: true });
  const inherited = new Element('invalid', new Element(null, root));
  assert.equal(inherited.isContentEditable, true);
  const boundary = new Element('FALSE', root);
  assert.equal(boundary.isContentEditable, false);
  assert.equal(new Element(null, boundary).isContentEditable, false);
  assert.equal(new Element('true', boundary).isContentEditable, true);
  assert.equal(new Element(' true ', null, { inert: true }).isContentEditable, false);
});

test('非 inert、移除 inert 和未连接的元素保留原生结果', () => {
  const { Element } = browser();
  const root = new Element(null, null, { inert: true });
  const editor = new Element('true', root);
  assert.equal(editor.isContentEditable, true);
  root.inert = false;
  assert.equal(editor.isContentEditable, false);
  root.inert = true;
  editor.isConnected = false;
  assert.equal(editor.isContentEditable, false);
  assert.equal(new Element('true').isContentEditable, false);
});

test('原生 true 直接返回，不额外访问 DOM 或修改 inert 状态', () => {
  const { Element } = browser();
  const editor = new Element('false', null, { nativeEditable: true, inert: true });
  editor.closest = () => { throw Error('unnecessary DOM query'); };
  assert.equal(editor.isContentEditable, true);
  assert.equal(editor.inert, true);
});

test('无编辑属性时遵循 designMode，同时保留 false 边界', () => {
  const { Element } = browser();
  const editor = new Element(null, null, { inert: true, ownerDocument: { designMode: 'On' } });
  assert.equal(editor.isContentEditable, true);
  editor.value = 'false';
  assert.equal(editor.isContentEditable, false);
  editor.value = null;
  editor.ownerDocument.designMode = 'off';
  assert.equal(editor.isContentEditable, false);
});

test('保留 getter 描述符，缺失或不可配置时跳过安装', () => {
  const { Element } = browser();
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'isContentEditable');
  assert.equal(descriptor.configurable, true);
  assert.equal(descriptor.enumerable, true);
  assert.equal(descriptor.set, undefined);
  const fixed = browser({ configurable: false });
  assert.equal(Object.getOwnPropertyDescriptor(fixed.Element.prototype, 'isContentEditable').get, fixed.get);
  const empty = {};
  installContentEditableFallback(empty);
  installContentEditableFallback(null);
  assert.equal(Object.hasOwn(empty, 'isContentEditable'), false);
});
