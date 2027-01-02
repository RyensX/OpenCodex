import { createCopyOperations } from './operations.mjs';

// Safari 的旧复制命令需要实际可复制的选区；仅监听 copy 事件并不足够。
export function copyTextWithSelection(document, text) {
  const active = document.activeElement;
  const selection = document.getSelection?.();
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index).cloneRange()) : [];
  const direction = selection && { anchorNode: selection.anchorNode, anchorOffset: selection.anchorOffset,
    focusNode: selection.focusNode, focusOffset: selection.focusOffset };
  const inputSelection = active && typeof active.selectionStart === 'number'
    ? { start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection } : null;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;pointer-events:none';
  // 原生模态框会使 body 其他区域失活，临时选区必须处于同一个活动层。
  const container = active?.closest?.('dialog[open]') ?? document.querySelector('dialog[open]') ?? document.body;
  if (!container) throw new DOMException('Clipboard is unavailable', 'NotAllowedError');
  const copy = event => {
    if (event.clipboardData?.setData) {
      event.clipboardData.setData('text/plain', text);
      event.preventDefault();
    }
    event.stopImmediatePropagation();
  };
  document.addEventListener('copy', copy, true);
  try {
    container.appendChild(field);
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, text.length);
    if (!document.execCommand('copy')) throw new DOMException('Copy failed', 'NotAllowedError');
  } finally {
    document.removeEventListener('copy', copy, true);
    field.remove();
    // 恢复编辑器焦点、输入框选区和普通正文的选择方向，不改动草稿。
    if (active?.isConnected) active.focus({ preventScroll: true });
    if (selection) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
      if (ranges.length && direction?.anchorNode?.isConnected && direction.focusNode?.isConnected)
        selection.setBaseAndExtent?.(direction.anchorNode, direction.anchorOffset, direction.focusNode, direction.focusOffset);
    }
    // WebKit 中恢复文档选区会再次折叠 textarea 选区，所以输入框的范围最后恢复。
    if (inputSelection && active?.isConnected)
      active.setSelectionRange(inputSelection.start, inputSelection.end, inputSelection.direction);
  }
}

export function installClipboard(navigator, document, { recover, active = () => true, operations = createCopyOperations(active) } = {}) {
  const clipboard = navigator.clipboard;
  const nativeWrite = typeof clipboard?.writeText === 'function' ? clipboard.writeText.bind(clipboard) : null;
  // 不先 await：原生 API 和 HTTP 回退都必须在本次点击的用户激活期间调用。
  const ensureActive = current => { if (!active() || current && !current()) throw new DOMException('Copy cancelled', 'AbortError'); };
  function tryWriteText(value, current) {
    const text = String(value);
    const fallback = () => { ensureActive(current); return copyTextWithSelection(document, text); };
    try {
      ensureActive(current);
      if (nativeWrite) return Promise.resolve(nativeWrite(text)).then(() => { ensureActive(current); }, fallback);
      fallback();
      return Promise.resolve();
    } catch (error) {
      if (!nativeWrite) return Promise.reject(error);
      try { fallback(); return Promise.resolve(); } catch (failure) { return Promise.reject(failure); }
    }
  }
  function writeForOperation(value, operation) {
    const text = String(value);
    return tryWriteText(text, operation.current).catch(error => {
      ensureActive(operation.current);
      if (!recover) throw error;
      return recover(text, (value, current) => tryWriteText(value, () => operation.current() && current()), operation);
    });
  }
  function writeText(value) {
    try { return writeForOperation(value, operations.begin()); }
    catch (error) { return Promise.reject(error); }
  }
  // 已有剪贴板对象时只包装写入方法，保留图片等原生能力并在卸载时完整还原。
  const target = clipboard ?? navigator;
  const key = clipboard ? 'writeText' : 'clipboard';
  const original = Object.getOwnPropertyDescriptor(target, key);
  const value = clipboard ? writeText : { writeText };
  Object.defineProperty(target, key, { configurable: true, value });
  const restore = () => {
    operations.dispose();
    if (original) Object.defineProperty(target, key, original);
    else delete target[key];
  };
  // 富文本回退必须续用原操作，避免新建令牌使自己或更新的复制请求失效。
  return Object.assign(restore, { writeForOperation });
}
