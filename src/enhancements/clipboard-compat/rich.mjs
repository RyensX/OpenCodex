import { createCopyOperations } from './operations.mjs';

const cancelled = () => new DOMException('Copy cancelled', 'AbortError');

// 富文本保留原生格式优先级；图片和混合二进制项目绝不静默降级成文本。
function plainTextItem(items) {
  if (!Array.isArray(items) || items.length !== 1) return;
  const item = items[0];
  if (!Array.isArray(item?.types) || !item.types.includes('text/plain') ||
      !item.types.every(type => typeof type === 'string' && type.startsWith('text/')) ||
      typeof item.getType !== 'function') return;
  return item;
}

export function installRichClipboard(clipboard, writeText, active = () => true, operations = createCopyOperations(active)) {
  if (typeof clipboard?.write !== 'function') return () => {};
  const original = Object.getOwnPropertyDescriptor(clipboard, 'write');
  const nativeWrite = clipboard.write.bind(clipboard);
  const ensureActive = operation => { if (!active() || !operation.current()) throw cancelled(); };
  const recover = async (items, error, operation) => {
    ensureActive(operation);
    const item = plainTextItem(items);
    if (!item) throw error;
    const blob = await item.getType('text/plain');
    ensureActive(operation);
    const text = await blob.text();
    ensureActive(operation);
    return writeText(text, operation);
  };
  function write(items) {
    let operation;
    try {
      operation = operations.begin();
      ensureActive(operation);
      return Promise.resolve(nativeWrite(items)).then(() => { ensureActive(operation); }, error => recover(items, error, operation));
    } catch (error) { return operation ? recover(items, error, operation) : Promise.reject(error); }
  }
  Object.defineProperty(clipboard, 'write', { configurable: true, value: write });
  return () => {
    operations.dispose();
    if (original) Object.defineProperty(clipboard, 'write', original);
    else delete clipboard.write;
  };
}
