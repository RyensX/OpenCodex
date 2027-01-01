// WebKit 会把 inert 子树的可编辑状态返回为 false，导致等待编辑器就绪的启动流程互相等待。
// 保留原生查询，只在连接中的 inert 子树内按 HTML 属性继承补齐判断；交互仍由 inert 禁用。
export function installContentEditableFallback(prototype = globalThis.HTMLElement?.prototype) {
  if (!prototype) return;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'isContentEditable');
  if (!descriptor?.get || !descriptor.configurable) return;
  Object.defineProperty(prototype, 'isContentEditable', {
    ...descriptor,
    get() {
      const editable = Reflect.apply(descriptor.get, this, []);
      if (editable || !this.isConnected || !this.closest('[inert]')) return editable;
      for (let element = this; element; element = element.parentElement) {
        const value = element.getAttribute('contenteditable')?.toLowerCase();
        if (value === '' || value === 'true' || value === 'plaintext-only') return true;
        if (value === 'false') return false;
      }
      return this.ownerDocument.designMode.toLowerCase() === 'on';
    }
  });
}
