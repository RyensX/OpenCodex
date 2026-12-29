export function installClipboard(navigator, document) {
  if (navigator.clipboard?.writeText) return;

  // 在用户点击的同步调用中触发复制，保留输入焦点和原有选区。
  async function writeText(text) {
    let copied = false;
    function copy(event) {
      event.clipboardData.setData('text/plain', text);
      event.preventDefault();
      event.stopImmediatePropagation();
      copied = true;
    }
    document.addEventListener('copy', copy, true);
    try {
      if (!document.execCommand('copy') || !copied) {
        throw new DOMException('Copy failed', 'NotAllowedError');
      }
    } finally {
      document.removeEventListener('copy', copy, true);
    }
  }

  // 已有剪贴板对象时只补齐写入方法，卸载时还原原始属性。
  const clipboard = navigator.clipboard;
  const target = clipboard ?? navigator;
  const key = clipboard ? 'writeText' : 'clipboard';
  const original = Object.getOwnPropertyDescriptor(target, key);
  const value = clipboard ? writeText : { writeText };
  Object.defineProperty(target, key, { configurable: true, value });
  return () => {
    if (original) Object.defineProperty(target, key, original);
    else delete target[key];
  };
}
